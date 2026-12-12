import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "cannvas-kiosk-watchdog");

async function createWatchdogHarness(context, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "cannvas-watchdog-"));
  context.after(() => rm(root, { recursive: true, force: true }));

  const bin = join(root, "bin");
  const proc = join(root, "proc");
  const runtime = join(root, "runtime");
  await mkdir(bin, { recursive: true });
  await mkdir(join(proc, String(options.pid ?? 2508)), { recursive: true });
  await mkdir(runtime, { recursive: true });

  const uptimePath = join(root, "uptime");
  const heartbeatPath = join(root, "heartbeat");
  const statePath = join(runtime, "cannvas-kiosk-watchdog");
  const launchedPath = join(runtime, "cannvas-kiosk-launched");
  const restartLog = join(root, "restarts.log");

  await writeFile(uptimePath, `${options.now ?? 100}.00 0.00\n`);
  await writeFile(join(proc, String(options.pid ?? 2508), "comm"), `${options.comm ?? "chromium"}\n`);
  if (options.heartbeat !== undefined) await writeFile(heartbeatPath, `${options.heartbeat}\n`);
  if (options.launched !== undefined) await writeFile(launchedPath, `${options.launched}\n`);
  if (options.state !== undefined) await writeFile(statePath, `${options.state}\n`);

  const curlPath = join(bin, "curl");
  const curlHook = options.onCurlHeartbeat !== undefined
    ? `echo "${options.onCurlHeartbeat}" > "${heartbeatPath}"\n`
    : "";
  await writeFile(curlPath, `#!/bin/sh\n${curlHook}exit ${options.webHealthy === false ? 1 : 0}\n`);
  await chmod(curlPath, 0o755);

  const systemctlPath = join(bin, "systemctl");
  const serviceState = options.serviceState ?? "active";
  const startedUs = (options.serviceStartedSec ?? 0) * 1_000_000;
  const pid = options.pid ?? 2508;
  await writeFile(
    systemctlPath,
    `#!/bin/sh
case "$*" in
  *"is-active cannvas-kiosk.service"*) echo "${serviceState}" ;;
  *"ActiveEnterTimestampMonotonic"*) echo "${startedUs}" ;;
  *"MainPID"*) echo "${pid}" ;;
  *"restart cannvas-kiosk.service"*) echo "$*" >> "${restartLog}" ;;
  *) exit 1 ;;
esac
`,
  );
  await chmod(systemctlPath, 0o755);

  const run = (overrides = {}) =>
    spawnSync("/bin/sh", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        CANNVAS_HEARTBEAT_STALE: "180",
        CANNVAS_HEARTBEAT_STARTUP_GRACE: "45",
        CANNVAS_WATCHDOG_MAX_RESTARTS: "2",
        CANNVAS_HEARTBEAT_PATH: heartbeatPath,
        CANNVAS_UPTIME_PATH: uptimePath,
        CANNVAS_PROC_ROOT: proc,
        CANNVAS_SYSTEMCTL: systemctlPath,
        CANNVAS_CURL: curlPath,
        CANNVAS_WATCHDOG_STATE: statePath,
        CANNVAS_KIOSK_LAUNCHED: launchedPath,
        CANNVAS_MONOTONIC_NOW: String(overrides.monotonic ?? options.now ?? 100),
        ...overrides.env,
      },
    });

  const restarts = () =>
    readFile(restartLog, "utf8").then((text) => text.trim().split("\n").filter(Boolean), () => []);
  const savedState = () => readFile(statePath, "utf8").then((text) => text.trim(), () => null);

  return { run, restarts, savedState, uptimePath, heartbeatPath, launchedPath };
}

test("waits out the 45s startup grace after boot before restarting a never-pinged kiosk", async (context) => {
  const { run, restarts } = await createWatchdogHarness(context, {
    now: 105,
    launched: 60,
    serviceStartedSec: 55,
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await restarts(), []);
});

test("retries a blank cold-boot kiosk up to twice after 45s and then stops", async (context) => {
  const { run, restarts, savedState, uptimePath, launchedPath } = await createWatchdogHarness(context, {
    now: 106,
    launched: 60,
    serviceStartedSec: 55,
  });

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /has never pinged since boot; restarting the kiosk/);
  assert.equal((await restarts()).length, 1);
  assert.equal(await savedState(), "never:1");

  await writeFile(launchedPath, "107\n");
  await writeFile(uptimePath, "153.00 0.00\n");
  const second = run({ monotonic: 153 });
  assert.equal(second.status, 0, second.stderr);
  assert.equal((await restarts()).length, 2);
  assert.equal(await savedState(), "never:2");

  // Third failure stops instead of looping forever.
  await writeFile(launchedPath, "154\n");
  await writeFile(uptimePath, "210.00 0.00\n");
  const third = run({ monotonic: 210 });
  assert.equal(third.status, 0, third.stderr);
  assert.equal((await restarts()).length, 2);
});

test("does not restart while cannvas-kiosk is still waiting for the TV before execing Chromium", async (context) => {
  const { run, restarts } = await createWatchdogHarness(context, {
    now: 200,
    launched: 60,
    serviceStartedSec: 50,
    comm: "cannvas-kiosk",
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await restarts(), []);
});

test("uses the 45s startup grace when a restarted kiosk has not pinged since launch, including same-second rounding", async (context) => {
  const { run, restarts, savedState } = await createWatchdogHarness(context, {
    now: 451,
    heartbeat: 405,
    launched: 405,
    serviceStartedSec: 405,
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /has not pinged since launch; restarting the kiosk/);
  assert.equal((await restarts()).length, 1);
  assert.equal(await savedState(), "405:1");
});

test("cancels the restart if a fresh heartbeat arrives while probing the web server", async (context) => {
  const { run, restarts, savedState } = await createWatchdogHarness(context, {
    now: 110,
    launched: 60,
    serviceStartedSec: 55,
    state: "never:1",
    onCurlHeartbeat: 109,
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await restarts(), []);
  assert.equal(await savedState(), null);
});

test("treats a corrupt heartbeat file as missing rather than disabling recovery", async (context) => {
  const { run, restarts } = await createWatchdogHarness(context, {
    now: 110,
    heartbeat: "bad",
    launched: 60,
    serviceStartedSec: 55,
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /has never pinged since boot; restarting the kiosk/);
  assert.equal((await restarts()).length, 1);
});

test("clears recorded silence once a fresh heartbeat arrives", async (context) => {
  const { run, restarts, savedState } = await createWatchdogHarness(context, {
    now: 500,
    heartbeat: 495,
    launched: 405,
    serviceStartedSec: 405,
    state: "never:1",
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await restarts(), []);
  assert.equal(await savedState(), null);
});

test("keeps the 180s stale window for a page that already pinged since launch", async (context) => {
  const { run, restarts, uptimePath } = await createWatchdogHarness(context, {
    now: 680,
    heartbeat: 500,
    launched: 400,
    serviceStartedSec: 400,
  });

  const before = run();
  assert.equal(before.status, 0, before.stderr);
  assert.deepEqual(await restarts(), []);

  await writeFile(uptimePath, "681.00 0.00\n");
  const after = run({ monotonic: 681 });
  assert.equal(after.status, 0, after.stderr);
  assert.match(after.stdout, /has not pinged for 181s; restarting the kiosk/);
  assert.equal((await restarts()).length, 1);
});

test("skips restart when the local web server is unreachable", async (context) => {
  const { run, restarts } = await createWatchdogHarness(context, {
    now: 120,
    launched: 60,
    serviceStartedSec: 55,
    webHealthy: false,
  });

  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await restarts(), []);
});

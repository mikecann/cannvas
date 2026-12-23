// What the wall's Pi is running against main, and the branches with work main doesn't have, as
// JSON, for the "On the Pi" panel of this repo's Threadbear plugin. It only reads, but for a fetch
// of main.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = async (program, ...args) => (await promisify(execFile)(program, args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();

const [link, merged] = await Promise.all([
  // Releases are named <date>-<time>-<sha>; the Pi's `current` link points at the live one.
  run("ssh", "-o", "ConnectTimeout=4", "-o", "BatchMode=yes", "cannvas", "readlink", "/opt/cannvas/current"),
  // A squash merge leaves its branch looking unmerged to git, so GitHub says which ones landed.
  run("gh", "pr", "list", "--state", "merged", "--limit", "200", "--json", "headRefName").then((out) => new Set(JSON.parse(out).map((pr) => pr.headRefName))),
  run("git", "fetch", "-q", "origin", "main"),
]);
const sha = link.split("-").pop();
if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new Error(`The Pi's release has no commit in its name: ${link}`);
const onMain = await run("git", "merge-base", "--is-ancestor", sha, "origin/main").then(
  () => true,
  () => false,
);
const behind = onMain ? Number(await run("git", "rev-list", "--count", `${sha}..origin/main`)) : 0;
const branches = (await run("git", "branch", "-a", "--no-merged", "origin/main", "--sort=-committerdate", "--format=%(refname:short)%09%(committerdate:relative)%09%(subject)"))
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [name, when, subject] = line.split("\t");
    return { name: name.replace(/^origin\//, ""), when, subject };
  })
  .filter((b, i, all) => !merged.has(b.name) && all.findIndex((x) => x.name === b.name) === i);
console.log(JSON.stringify({ sha, onMain, behind, branches }));

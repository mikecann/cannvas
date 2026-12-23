// A guard against the trap that lost Retic: the Pi deploys from main, so a feature that's only on a
// branch vanishes on the next deploy. What the wall is running, against main, comes from
// .threadbear/bin/pi-state.mjs.
export async function read({ run }) {
  let p;
  try {
    p = JSON.parse(await run("pi"));
  } catch (error) {
    return { items: [{ title: "Couldn't read the Pi", detail: String(error).slice(0, 200), icon: "wifi.slash", tone: "failed" }] };
  }
  const head = !p.onMain
    ? { title: `The Pi is running ${p.sha}, which isn't on main`, detail: "The next deploy from main takes that work off the wall", icon: "exclamationmark.triangle", tone: "failed" }
    : p.behind
      ? { title: `The Pi is ${p.behind} ${p.behind === 1 ? "commit" : "commits"} behind main`, detail: `Running ${p.sha}`, icon: "arrow.down.circle", tone: "attention" }
      : { title: "The Pi is on the latest main", detail: `Running ${p.sha}`, icon: "checkmark.circle", tone: "done" };
  return {
    // Lights up only for the dangerous case: a next deploy would take something off the wall.
    badge: p.onMain ? 0 : 1,
    items: [head, ...p.branches.slice(0, 8).map((b) => ({ title: b.name, detail: `Not on main · ${b.when} · ${b.subject}`, icon: "arrow.triangle.branch" }))],
  };
}

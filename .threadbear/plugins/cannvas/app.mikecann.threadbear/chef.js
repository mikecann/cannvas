// What people have asked for in Chef: the panel, and the button for building the next one.
const isOpen = (r) => r.state !== "completed" && r.state !== "rejected";

export async function read({ panel, run }) {
  const all = (await run("requests"))
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  const open = all.filter(isOpen);
  if (panel === "build-next") return { show: open.length > 0, badge: open.length };

  const shipped = all
    .filter((r) => r.state === "completed" && r.changelog)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    .slice(0, 5);
  return {
    badge: open.length,
    items: [
      ...(open.length
        ? open.map((r) => ({ title: `#${r.number} ${r.title ?? r.description ?? ""}`.trim(), detail: r.state, icon: "text.bubble", tone: "attention" }))
        : [{ title: "Nothing waiting", tone: "done" }]),
      ...shipped.map((r) => ({ title: `#${r.number} ${r.title ?? ""}`.trim(), detail: r.changelog, icon: "checkmark.circle" })),
    ],
  };
}

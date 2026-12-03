// How the app names its own version, everywhere it does (Settings › About, Updates, bug reports):
// "2.0.1 (build 13 · 3f2a9c1e)", or for a build made outside a release
// "2.0.1 (development build · 3f2a9c1e + local changes · 2 Dec 2026)". `cur` is the updater's
// status().current: { version, build, commit, dirty, date } (updater.js).
export function versionLabel(cur, fallbackVersion = "") {
  const version = cur?.version || fallbackVersion || "?";
  const parts = [];
  parts.push(cur?.build ? `build ${cur.build}` : "development build");
  if (cur?.commit) parts.push(cur.commit.slice(0, 8) + (cur.dirty ? " + local changes" : ""));
  if (!cur?.build && cur?.date) {
    const d = new Date(cur.date);
    if (!isNaN(d)) parts.push(d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }));
  }
  return cur ? `${version} (${parts.join(" · ")})` : version;
}

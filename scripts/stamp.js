// Stamps every build with the code it was made from: writes build-stamp.json (git commit, whether
// there were uncommitted changes, when). Runs before each renderer build (npm start, npm run dist:*),
// so development builds say which code they run too. Release builds also get build-info.json from
// build/release.py (the release's build number); the app shows both (updater.js, src/version.js).
// build-stamp.json is not tracked by git.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const git = (...args) => { try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
const commit = git("rev-parse", "--short=8", "HEAD");
const stamp = {
  commit,
  // Changes not committed yet (generated files aside): the build isn't exactly that commit.
  dirty: !!commit && git("status", "--porcelain", "--untracked-files=no", "--", ".", ":!build-info.json").length > 0,
  date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
};
fs.writeFileSync(path.join(root, "build-stamp.json"), JSON.stringify(stamp) + "\n");
console.log(`build-stamp.json: ${stamp.commit || "no git"}${stamp.dirty ? " + local changes" : ""}`);

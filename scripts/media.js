// Copies the terminal drawing library into dist, where the chat panel loads it from.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "dist", "media");
fs.mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ["@xterm/xterm/lib/xterm.js", "xterm.js"],
  ["@xterm/xterm/css/xterm.css", "xterm.css"],
  ["@xterm/xterm/LICENSE", "xterm.LICENSE.txt"],
  ["@xterm/addon-fit/lib/addon-fit.js", "addon-fit.js"]
]) {
  // The source maps are not shipped, so the lines that point at them go too.
  const text = fs
    .readFileSync(path.join(root, "node_modules", from), "utf8")
    .replace(/\n\/\/# sourceMappingURL=.*/g, "");
  fs.writeFileSync(path.join(out, to), text.replace(/\r\n/g, "\n"));
}

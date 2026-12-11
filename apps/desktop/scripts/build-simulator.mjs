import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = join(root, "src", "simulator");
const read = file => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const source = read(join(dir, "source.html"));
const runtime = read(join(dir, "runtime.js"));
const chart = read(join(root, "node_modules", "chart.js", "dist", "chart.umd.js"))
  .replace(/^\s*\/\/\# sourceMappingURL=.*$/gm, "");
if (/<(?:script|iframe|form|base|object|embed|link|img|audio|video)\b|\s(?:on\w+|href|src)\s*=/i.test(source)
  || /https?:\/\/|(?:\bfetch|\bpostMessage|XMLHttpRequest|WebSocket)\s*\(|navigator\.|window\.location|localStorage|sessionStorage|__TAURI/i.test(runtime)) {
  throw new Error("The simulator uses a forbidden resource or executable HTML handler.");
}
if ([runtime, chart].some(script => /<\/script\b/i.test(script))) {
  throw new Error("Unsafe script closing tag.");
}
const tailwind = spawnSync(process.execPath, [
  join(root, "node_modules", "tailwindcss", "lib", "cli.js"),
  "--input", join(dir, "theme.css"),
  "--content", "./src/simulator/source.html,./src/simulator/runtime.js",
  "--minify",
], { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
if (tailwind.status !== 0 || !tailwind.stdout || /<\/style\b|@import|url\(/i.test(tailwind.stdout)) {
  throw new Error("Could not compile safe offline styles: " + (tailwind.stderr || tailwind.error?.message || ""));
}
const hash = str => "'sha256-" + createHash("sha256").update(str, "utf8").digest("base64") + "'";
const csp = [
  "default-src 'none'", "script-src " + hash(chart) + " " + hash(runtime),
  "style-src 'unsafe-inline'", "connect-src 'none'", "img-src 'none'", "font-src 'none'",
  "frame-src 'none'", "child-src 'none'", "worker-src 'none'", "object-src 'none'",
  "media-src 'none'", "base-uri 'none'", "form-action 'none'", "navigate-to 'none'",
].join("; ");
const document = source
  .replace(/<meta charset="UTF-8"\s*\/?>/i, m => m + '\n  <meta http-equiv="Content-Security-Policy" content="' + csp + '">')
  .replace("<!--__ATLAS_STYLE__-->", () => "<style>" + tailwind.stdout + "</style>")
  .replace("<!--__ATLAS_SCRIPTS__-->", () => "<script>" + chart + "</script><script>" + runtime + "</script>");
if (document.includes("<!--__ATLAS_") || !document.includes('Content-Security-Policy')) {
  throw new Error("Simulator document is incomplete.");
}
writeFileSync(join(dir, "generated.html"), document);

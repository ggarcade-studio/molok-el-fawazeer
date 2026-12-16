// Writes previews/compare.html: every screen side by side across folders of dev/previews.mjs screenshots.
// Usage: node dev/compare.mjs before after-classic after-molok   (any folders under previews/; default: before after)
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "previews");
const folders = process.argv.slice(2).length ? process.argv.slice(2) : ["before", "after"];
const shots = Object.fromEntries(folders.map((dir) => [dir, existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter((f) => f.endsWith(".jpg")) : []]));
const names = [...new Set(Object.values(shots).flat())].sort();

const cell = (dir, name) => (shots[dir].includes(name) ? `<a href="${dir}/${name}"><img src="${dir}/${name}" alt="${dir} ${name}" loading="lazy"></a>` : "<p>—</p>");
const rows = names.map((name) => `<section><h2>${name.replace(".jpg", "")}</h2><div class="row">${folders.map((dir) => cell(dir, name)).join("")}</div></section>`).join("\n");

writeFileSync(
  join(root, "compare.html"),
  `<!doctype html><meta charset="utf-8"><title>${folders.join(" · ")}</title>
<style>
body{margin:0;padding:16px;background:#222;color:#eee;font:14px system-ui,sans-serif}
section{margin:0 0 32px}h2{font-size:15px;margin:0 0 8px}
.row,header{display:grid;grid-template-columns:repeat(${folders.length},1fr);gap:12px;align-items:start}
header{position:sticky;top:0;background:#222;padding:6px 0;font-weight:700;z-index:1}
img{display:block;width:100%;max-width:640px;border:1px solid #555}
</style>
<header>${folders.map((dir) => `<span>${dir}</span>`).join("")}</header>
${rows}
`,
);
console.log(`${names.length} screens in previews/compare.html (${folders.join(", ")})`);

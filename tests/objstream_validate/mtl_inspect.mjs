// Validator: extracts parseMtl / joinPath from index.html (no browser) and checks map_Kd option parsing and path joining.
import { readFileSync } from "node:fs";
const html = readFileSync(process.argv[2], "utf8");
const grab = (start, endMark) => { const a = html.indexOf(start); const b = html.indexOf(endMark, a); return html.slice(a, b); };
const parseMtl = new Function(grab("function parseMtl(", "function srgbToLinear") + "; return parseMtl;")();
const joinPath = new Function(grab("function joinPath(", "function fileTexture") + "; return joinPath;")();
let fail = 0;
const t = (line, want) => { const m = parseMtl("newmtl a\n" + line + "\n").get("a").map; const ok = m === want; if (!ok) fail++; console.log(ok ? "ok  " : "FAIL", JSON.stringify(line), "->", JSON.stringify(m), ok ? "" : "want " + JSON.stringify(want)); };
t("map_Kd tex.png", "tex.png");
t("map_Kd -s 1 1 1 tex.png", "tex.png");
t("map_Kd -s 2 2 -o 0.5 0.5 tex.png", "tex.png");
t("map_Kd -o 0.1 tex.png", "tex.png");
t("map_Kd -mm 0 1 tex.png", "tex.png");
t("map_Kd -clamp on -bm 1.0 sub/tex.png", "sub/tex.png");
t("map_Kd -type sphere tex.png", "tex.png");
t("map_Kd my tex file.png", "my tex file.png");
t("map_Kd C:\\Users\\x\\tex.png", "C:/Users/x/tex.png");
t("MAP_KD ..\\tex.png", "../tex.png");
t("map_Kd -t 0 0 0 tex.png", "tex.png");
t("map_Kd", null);
t("map_Kd -s 1 1", "1");   // degenerate: last token always kept
t("map_Kd tex.png  # c", "tex.png # c");   // inline comment (not stripped by MTL parser; informational)
console.log("joinPath", joinPath("meshes/", "../tex/a.png"), joinPath("", "a.png"), joinPath("a/b/", "./c.png"), joinPath("a/", "../../x.png"));
if (joinPath("meshes/", "../tex/a.png") !== "tex/a.png") fail++;
const m = parseMtl("newmtl a\nKd 0.2 0.4 0.6\nd 0.5\nnewmtl b\nTr 0.25\nmap_Kd x.png\n");
console.log([...m.entries()].map(([k, v]) => k + ":" + JSON.stringify(v)).join(" "));
console.log(fail ? "RESULT FAIL" : "RESULT PASS");

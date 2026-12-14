// Genera src/prompts.js a partir de las instrucciones que viven en ../index.html (única fuente).
import fs from "node:fs";
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const END = '].join("\\n");';
function grab(name) {
  const start = html.indexOf("const " + name + " = [");
  if (start < 0) throw new Error("No encontré " + name);
  const end = html.indexOf(END, start);
  if (end < 0) throw new Error("No encontré el final de " + name);
  const code = html.slice(start, end + END.length).replace("const " + name + " =", "return");
  return new Function(code)();
}
const out = ["RULES", "SUMMARY_RULES", "MEMORY_RULES"]
  .map((n) => "export const " + n + " = " + JSON.stringify(grab(n)) + ";\n")
  .join("");
fs.writeFileSync(new URL("./src/prompts.js", import.meta.url), "// Archivo generado por gen-prompts.mjs. No editar a mano.\n" + out);
console.log("prompts.js generado");

// Compila i moduli di logica (senza React) per poterli provare con Node.
const ts = require("typescript");
const fs = require("fs");
const path = require("path");

const src = path.join(__dirname, "..", "src");
const out = path.join(__dirname, ".build", "src");
const mocks = path.join(__dirname, "mocks");
const files = ["mastrolab-data", "utils/lab-automation", "utils/sync", "utils/export-data", "utils/lab-settings", "utils/haccp-status", "utils/stock", "utils/recipe-math", "utils/submit-guard", "utils/todo", "utils/starter-schedule", "utils/daily-sheet", "utils/pending-ref", "utils/recall"];
const q = (value) => JSON.stringify(value);

for (const file of files) {
  let code = ts.transpileModule(fs.readFileSync(path.join(src, `${file}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  code = code
    .replace(/require\("@\/src\/utils\/storage"\)/g, `require(${q(path.join(mocks, "storage.js"))})`)
    .replace(/require\("@\/src\/utils\/supabase"\)/g, `require(${q(path.join(mocks, "supabase.js"))})`)
    .replace(/require\("react-native"\)/g, `require(${q(path.join(mocks, "rn.js"))})`)
    .replace(/require\("@\/src\/([^"]+)"\)/g, (_, rest) => `require(${q(path.join(out, `${rest}.js`))})`);
  const target = path.join(out, `${file}.js`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, code);
}

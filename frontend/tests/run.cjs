// Uso, dalla cartella frontend:  node tests/run.cjs
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

require("./build.cjs");
const tests = fs.readdirSync(__dirname).filter((name) => name.endsWith(".test.cjs")).sort();
let failed = 0;
for (const name of tests) {
  console.log(`\n=== ${name}`);
  const result = spawnSync(process.execPath, [path.join(__dirname, name)], { stdio: "inherit" });
  if (result.status !== 0) failed += 1;
}
console.log(failed ? `\n${failed} gruppo/i di test con errori` : `\nTutti i test superati (${tests.length} gruppi)`);
process.exit(failed ? 1 : 0);

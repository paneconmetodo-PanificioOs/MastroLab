// Toglie da package.json la riga "preinstall" lasciata da Emergent.
// Su Windows blocca yarn ("'.' non è riconosciuto come comando"), su GitHub fallisce.
// Uso, dalla cartella frontend:  node fix-preinstall.cjs
const fs = require("fs");
const file = "package.json";
const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
if (pkg.scripts && pkg.scripts.preinstall) {
  delete pkg.scripts.preinstall;
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
  console.log("Fatto: riga preinstall rimossa da package.json");
} else {
  console.log("Niente da fare: la riga preinstall non c'è già più.");
}

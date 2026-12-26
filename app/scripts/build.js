const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
fs.mkdirSync(path.join(root, "dist"), { recursive: true });
for (const f of ["index.html", "style.css"]) fs.copyFileSync(path.join(root, "src", f), path.join(root, "dist", f));
for (const f of ["icon.ico", "icon-small.svg"]) fs.copyFileSync(path.join(root, "assets", f), path.join(root, "dist", f));
fs.cpSync(path.join(root, "data/pictures"), path.join(root, "dist/pictures"), { recursive: true });
require("./notices.js");
require("esbuild").buildSync({ entryPoints: [path.join(root, "src/app.js")], bundle: true, format: "iife", target: "chrome130", loader: { ".json": "json", ".txt": "text" }, outfile: path.join(root, "dist/app.js"), logLevel: "warning" });

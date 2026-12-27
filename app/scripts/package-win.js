// Builds release/Hadley Ecliptic/, a folder that runs on Windows without installing anything.
// Works on any system. Set ELECTRON_ZIP to reuse an already downloaded electron-*-win32-x64.zip.
const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
(async () => {
  const version = require("../package.json").devDependencies.electron, out = path.join(root, "release", "Hadley Ecliptic"), app = path.join(out, "resources", "app");
  const zip = process.env.ELECTRON_ZIP || (await (await import("@electron/get")).downloadArtifact({ version, platform: "win32", arch: "x64", artifactName: "electron" }));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const [tool, args] = process.platform === "win32" ? ["tar", ["-xf", zip, "-C", out]] : ["unzip", ["-q", zip, "-d", out]];
  require("child_process").execFileSync(tool, args, { stdio: "inherit" });
  fs.renameSync(path.join(out, "electron.exe"), path.join(out, "Hadley Ecliptic.exe"));
  await require("./brand-exe.js")(path.join(out, "Hadley Ecliptic.exe"), path.join(root, "assets", "icon.ico"), require("../package.json").version);
  fs.renameSync(path.join(out, "LICENSE"), path.join(out, "LICENSE.electron.txt"));
  fs.copyFileSync(path.join(root, "../LICENSE"), path.join(out, "LICENSE.txt")); fs.copyFileSync(path.join(root, "../THIRD_PARTY_NOTICES.txt"), path.join(out, "THIRD_PARTY_NOTICES.txt"));
  fs.rmSync(path.join(out, "resources", "default_app.asar"), { force: true });
  for (const f of ["main.js", "online.js", "preload.js", "locate.ps1", "dist", "firmware", "sim", "camera"]) fs.cpSync(path.join(root, f), path.join(app, f), { recursive: true });
  const { name, productName, version: v, main } = require("../package.json");
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name, productName, version: v, main }));
  console.log("ready:", out);
})().catch((e) => { console.error(e.message); process.exit(1); });

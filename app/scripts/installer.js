// Builds release/Hadley-Ecliptic-setup.exe from release/Hadley Ecliptic/. Needs NSIS (apt install nsis, or nsis.sourceforge.io on Windows).
const { execFileSync } = require("child_process"), path = require("path"), root = path.join(__dirname, "..");
const out = path.join(root, "release", "Hadley-Ecliptic-setup.exe"), set = { VERSION: require("../package.json").version, SOURCE: path.join(root, "release", "Hadley Ecliptic"), ICON: path.join(root, "assets", "icon.ico"), OUT: out };
execFileSync(process.env.MAKENSIS || "makensis", ["-V2", ...Object.entries(set).map(([k, v]) => `-D${k}=${v}`), path.join(__dirname, "installer.nsi")], { stdio: "inherit" });
console.log("ready:", out);

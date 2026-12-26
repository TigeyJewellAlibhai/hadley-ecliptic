// Gives the Windows program its own icon and name. Usage: node scripts/brand-exe.js <exe> <ico> <version>
const fs = require("fs");
async function brand(exe, ico, version) {
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import("resedit");
  const program = NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true }), res = NtExecutableResource.from(program), group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, Data.IconFile.from(fs.readFileSync(ico)).icons.map((i) => i.data));
  const info = Resource.VersionInfo.fromEntries(res.entries)[0], [a, b, c] = version.split(".").map(Number), lang = info.getAllLanguagesForStringValues()[0];
  info.setFileVersion(a, b, c, 0); info.setProductVersion(a, b, c, 0);
  info.setStringValues(lang, { ProductName: "Hadley Ecliptic", FileDescription: "Hadley Ecliptic", InternalName: "Hadley Ecliptic", OriginalFilename: "Hadley Ecliptic.exe", CompanyName: "", LegalCopyright: "" });
  info.outputToResourceEntries(res.entries); res.outputResource(program);
  fs.writeFileSync(`${exe}.new`, Buffer.from(program.generate())); fs.renameSync(`${exe}.new`, exe);
}
module.exports = brand;
if (require.main === module) brand(...process.argv.slice(2)).then(() => console.log("branded"), (e) => { console.error(e); process.exit(1); });

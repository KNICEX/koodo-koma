const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const asar = require("@electron/asar");
const { version, build } = require("../package.json");

const output = process.argv[2] || "dist";
const resources = path.join(output, "win-unpacked", "resources");
const readYaml = (file) => yaml.load(fs.readFileSync(file, "utf8"));
const feed = readYaml(path.join(resources, "app-update.yml"));
assert.equal(feed.provider, "github");
assert.equal(feed.owner, "KNICEX");
assert.equal(feed.repo, "koodo-koma");
assert.equal(feed.updaterCacheDirName, "koodo-koma-reader-updater");

const archive = path.join(resources, "app.asar");
const packaged = JSON.parse(asar.extractFile(archive, "package.json").toString());
assert.equal(packaged.version, version);
asar.statFile(archive, path.normalize("node_modules/electron-updater/package.json"));
for (const file of ["main.js", "preload.js", "src/utils/main/app-update.js", "src/utils/main/comic-segment-util.js", "build/index.html"]) {
  assert(asar.extractFile(archive, path.normalize(file)).equals(fs.readFileSync(file)), file);
}

const runtime = build.win.extraResources.find(({ to }) => to === "koma-core");
for (const file of runtime.filter) {
  const source = fs.readFileSync(path.join(runtime.from, file));
  assert(source.equals(fs.readFileSync(path.join(resources, runtime.to, file))), file);
}

const channel = version.includes("-beta.") ? "beta" : "latest";
const metadata = readYaml(path.join(output, channel + ".yml"));
const filename = `Koodo-koma-Reader-${version}-x64.exe`;
const installer = path.join(output, filename);
assert.equal(metadata.version, version);
assert.equal(metadata.files.length, 1);
assert.equal(metadata.files[0].url, filename);
assert.equal(metadata.files[0].size, fs.statSync(installer).size);
assert(fs.statSync(installer + ".blockmap").size > 0);
const sha512 = createHash("sha512").update(fs.readFileSync(installer)).digest("base64");
assert.equal(metadata.files[0].sha512, sha512);
assert.equal(metadata.sha512, sha512);
console.log(`Verified ${filename}, SHA-512, blockmap, GitHub feed and bundled resources`);

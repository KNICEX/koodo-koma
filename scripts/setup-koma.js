const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { unzipSync } = require("fflate");
const { build } = require("../package.json");

const version = "v0.1.4";
const sha256 =
  "9e2870b69d4dce74aa3fdcc70135750146428aa239736dd99b6333c3a17eb576";
const url = `https://github.com/KNICEX/koma-core/releases/download/${version}/koma-core-windows-x86_64-${version}.zip`;
const resource = build.win.extraResources.find(({ to }) => to === "koma-core");
const directory = path.resolve(__dirname, "..", resource.from);
const stamp = path.join(directory, ".sha256");

// Use the same explicit file list for extraction, cache verification and packaging.
function fingerprint(readFile) {
  const hash = createHash("sha256").update(sha256);
  for (const file of resource.filter) {
    hash.update(file).update(readFile(file));
  }
  return hash.digest("hex");
}

async function setupKoma() {
  if (
    fs.existsSync(stamp) &&
    resource.filter.every((file) =>
      fs.existsSync(path.join(directory, file))
    ) &&
    fs.readFileSync(stamp, "utf8") ===
      fingerprint((file) => fs.readFileSync(path.join(directory, file)))
  ) {
    return;
  }

  console.info(`Downloading koma-core ${version} for Windows x64`);
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) {
    throw new Error(
      `Failed to download koma-core ${version}: HTTP ${response.status}`
    );
  }
  const zip = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(zip).digest("hex") !== sha256) {
    throw new Error(`SHA-256 mismatch for koma-core ${version}`);
  }

  const archive = unzipSync(zip);
  const prefix = `koma-core-${version.replaceAll(".", "")}/`;
  const digest = fingerprint((file) => {
    const bytes = archive[prefix + file];
    if (!bytes)
      throw new Error(`Missing file in koma-core ${version}: ${file}`);
    return bytes;
  });

  for (const file of resource.filter) {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, archive[prefix + file]);
  }
  fs.writeFileSync(stamp, digest);
}

exports.beforePack = async ({ electronPlatformName }) => {
  if (electronPlatformName === "win32") await setupKoma();
};

if (require.main === module) {
  setupKoma().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

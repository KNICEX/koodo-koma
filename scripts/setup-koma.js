const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { unzipSync } = require("fflate");
const { build } = require("../package.json");

const releases = {
  win32: {
    version: "v0.1.4",
    target: "windows-x86_64",
    sha256: "9e2870b69d4dce74aa3fdcc70135750146428aa239736dd99b6333c3a17eb576",
    prefix: "koma-core-v014/",
    resources: build.win.extraResources,
  },
  darwin: {
    version: "v0.1.5",
    target: "macos-arm64",
    sha256: "fefa43e8e5a36b30573f09f1c4a28cbbd194dc6c0a455288b23fc69ea4a9477a",
    prefix: "koma-core/",
    resources: build.mac.extraResources,
  },
};

async function setupKoma(platform, arch) {
  const release = releases[platform];
  if (!release || (platform === "darwin" && arch !== "arm64")) {
    console.info(`Skipping koma-core for ${platform}-${arch}`);
    return;
  }
  const { version, target, sha256, prefix, resources } = release;
  const { from, filter: files } = resources.find(
    ({ to }) => to === "koma-core"
  );
  const directory = path.resolve(
    __dirname,
    "..",
    from.replace("${arch}", arch)
  );
  const stamp = path.join(directory, ".sha256");

  // Use the same explicit file list for extraction, cache verification and packaging.
  function fingerprint(readFile) {
    const hash = createHash("sha256").update(sha256);
    for (const file of files) {
      hash.update(file).update(readFile(file));
    }
    return hash.digest("hex");
  }

  const cached =
    fs.existsSync(stamp) &&
    files.every((file) => fs.existsSync(path.join(directory, file))) &&
    fs.readFileSync(stamp, "utf8") ===
      fingerprint((file) => fs.readFileSync(path.join(directory, file)));

  if (!cached) {
    console.info(`Downloading koma-core ${version} for ${target}`);
    const url = `https://github.com/KNICEX/koma-core/releases/download/${version}/koma-core-${target}-${version}.zip`;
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
    const digest = fingerprint((file) => {
      const bytes = archive[prefix + file];
      if (!bytes)
        throw new Error(`Missing file in koma-core ${version}: ${file}`);
      return bytes;
    });

    for (const file of files) {
      const dest = path.join(directory, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, archive[prefix + file]);
    }
    fs.writeFileSync(stamp, digest);
  }

  // fflate extracts bytes without restoring the Unix executable bit.
  if (platform === "darwin") {
    fs.chmodSync(path.join(directory, "koma-layout-worker"), 0o755);
  }
}

exports.beforePack = ({ electronPlatformName, arch }) => {
  const { Arch } = require("electron-builder");
  return setupKoma(electronPlatformName, Arch[arch]);
};

if (require.main === module) {
  setupKoma(process.platform, process.arch).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

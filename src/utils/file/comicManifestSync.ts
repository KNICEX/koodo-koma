import { isElectron } from "react-device-detect";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import { getCloudConfig } from "./common";
import { getStorageLocation } from "../common";
import DatabaseService from "../storage/databaseService";
import { useComicTaskStore } from "../../store/useComicTaskStore";

declare var window: any;

const COMIC_MANIFEST_TYPE = "comic";
const COMIC_MANIFEST_PATTERN = /^([a-zA-Z0-9._-]+)\.json$/;

interface ComicManifestRecord {
  bookKey?: string;
  status?: string;
  updated_at?: number;
  pages?: unknown[];
}

interface LocalComicManifest {
  manifest: ComicManifestRecord;
  updatedAt: number;
}

const getManifestPaths = (bookKey: string) => {
  const dataPath = getStorageLocation() || "";
  const path = window.electronAPI.path;
  return {
    local: path.join(dataPath, "comic-segmentation", bookKey, "manifest.json"),
    cloud: path.join(dataPath, COMIC_MANIFEST_TYPE, `${bookKey}.json`),
  };
};

const readLocalManifests = (): Map<string, LocalComicManifest> => {
  const fs = window.electronAPI.fs;
  const path = window.electronAPI.path;
  const dataPath = getStorageLocation() || "";
  const root = path.join(dataPath, "comic-segmentation");
  const records = new Map<string, LocalComicManifest>();
  if (!fs.existsSync(root)) return records;

  for (const bookKey of fs.readdirSync(root)) {
    if (!COMIC_MANIFEST_PATTERN.test(`${bookKey}.json`)) continue;
    const manifestPath = path.join(root, bookKey, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
      if (manifest && typeof manifest === "object") {
        const updatedAt = Number(manifest.updated_at);
        records.set(bookKey, {
          manifest: manifest as ComicManifestRecord,
          updatedAt: Number.isFinite(updatedAt) && updatedAt > 0
            ? updatedAt
            : fs.statSync(manifestPath).mtimeMs,
        });
      }
    } catch (error) {
      console.warn("Failed to read comic manifest", bookKey, error);
    }
  }
  return records;
};

const getCloudManifestKeys = async (
  service: string,
  tokenConfig: Record<string, unknown>,
  storagePath: string
) => {
  const result = await window.electronAPI.invoke("cloud-list", {
    ...tokenConfig,
    service,
    type: COMIC_MANIFEST_TYPE,
    storagePath,
  });
  if (!Array.isArray(result)) return new Set<string>();
  return new Set(
    result
      .map((name) => String(name).match(COMIC_MANIFEST_PATTERN)?.[1])
      .filter((bookKey): bookKey is string => Boolean(bookKey))
  );
};

const uploadComicManifest = async (
  bookKey: string,
  manifest: ComicManifestRecord,
  tokenConfig: Record<string, unknown>,
  service: string,
  storagePath: string
) => {
  const fs = window.electronAPI.fs;
  const paths = getManifestPaths(bookKey);
  fs.mkdirSync(window.electronAPI.path.dirname(paths.cloud), { recursive: true });
  if (!Number.isFinite(Number(manifest.updated_at))) {
    manifest = { ...manifest, updated_at: Date.now() };
    fs.writeFileSync(paths.local, JSON.stringify(manifest), "utf-8");
  }
  fs.copyFileSync(paths.local, paths.cloud);
  return await window.electronAPI.invoke("cloud-upload", {
    ...tokenConfig,
    fileName: `${bookKey}.json`,
    service,
    type: COMIC_MANIFEST_TYPE,
    storagePath,
  });
};

const downloadComicManifest = async (
  bookKey: string,
  tokenConfig: Record<string, unknown>,
  service: string,
  storagePath: string
) => {
  const fs = window.electronAPI.fs;
  const path = window.electronAPI.path;
  const result = await window.electronAPI.invoke("cloud-download", {
    ...tokenConfig,
    fileName: `${bookKey}.json`,
    service,
    type: COMIC_MANIFEST_TYPE,
    isTemp: true,
    storagePath,
  });
  if (!result) return null;

  const tempPath = path.join(
    storagePath,
    COMIC_MANIFEST_TYPE,
    `temp-${bookKey}.json`
  );
  if (!fs.existsSync(tempPath)) return null;
  let manifest: ComicManifestRecord;
  try {
    manifest = JSON.parse(fs.readFileSync(tempPath, "utf-8"));
  } catch {
    fs.unlinkSync(tempPath);
    return null;
  }
  fs.unlinkSync(tempPath);
  if (
    !manifest ||
    manifest.bookKey !== bookKey ||
    !Array.isArray(manifest.pages)
  ) {
    return null;
  }
  return manifest;
};

const getManifestTimestamp = (
  manifest: ComicManifestRecord,
  fallback = 0
) => {
  const timestamp = Number(manifest.updated_at);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallback;
};

const writeLocalManifest = (bookKey: string, manifest: ComicManifestRecord) => {
  const fs = window.electronAPI.fs;
  const path = window.electronAPI.path;
  const paths = getManifestPaths(bookKey);
  fs.mkdirSync(path.dirname(paths.local), { recursive: true });
  fs.writeFileSync(paths.local, JSON.stringify(manifest), "utf-8");
};

const hydrateCompletedComicTask = async (
  bookKey: string,
  manifest: ComicManifestRecord
) => {
  const pageCount = Array.isArray(manifest.pages) ? manifest.pages.length : 0;
  const currentTask = useComicTaskStore.getState().tasks[bookKey];
  if (
    currentTask?.status === "completed" &&
    currentTask.completedPages === pageCount
  ) {
    return;
  }
  const book = await DatabaseService.getRecord(bookKey, "books");
  const bookName =
    book && typeof book.name === "string" && book.name ? book.name : bookKey;
  useComicTaskStore.getState().hydrateCompletedTask({
    key: bookKey,
    name: bookName,
    page: pageCount,
  });
};

export const syncComicManifests = async () => {
  if (!isElectron || !window.electronAPI) return;
  const service = ConfigService.getItem("defaultSyncOption");
  const storagePath = getStorageLocation();
  if (!service || !storagePath) return;

  const tokenConfig = await getCloudConfig(service);
  if (!tokenConfig || typeof tokenConfig !== "object") return;

  const localManifests = readLocalManifests();
  const cloudKeys = await getCloudManifestKeys(
    service,
    tokenConfig,
    storagePath
  );

  const allBookKeys = new Set([...localManifests.keys(), ...cloudKeys]);
  for (const bookKey of allBookKeys) {
    const localEntry = localManifests.get(bookKey);
    const remoteManifest = cloudKeys.has(bookKey)
      ? await downloadComicManifest(bookKey, tokenConfig, service, storagePath)
      : null;

    if (!localEntry && remoteManifest?.status === "completed") {
      writeLocalManifest(bookKey, remoteManifest);
      await hydrateCompletedComicTask(bookKey, remoteManifest);
      continue;
    }
    if (!localEntry) {
      continue;
    }
    if (!remoteManifest) {
      if (localEntry.manifest.status !== "completed") continue;
      await uploadComicManifest(
        bookKey,
        localEntry.manifest,
        tokenConfig,
        service,
        storagePath
      );
      await hydrateCompletedComicTask(bookKey, localEntry.manifest);
      continue;
    }

    const localTimestamp = getManifestTimestamp(
      localEntry.manifest,
      localEntry.updatedAt
    );
    const remoteTimestamp = getManifestTimestamp(remoteManifest);
    if (
      remoteManifest.status === "completed" &&
      remoteTimestamp > localTimestamp
    ) {
      writeLocalManifest(bookKey, remoteManifest);
      await hydrateCompletedComicTask(bookKey, remoteManifest);
    } else if (
      localEntry.manifest.status === "completed" &&
      localTimestamp > remoteTimestamp
    ) {
      await uploadComicManifest(
        bookKey,
        localEntry.manifest,
        tokenConfig,
        service,
        storagePath
      );
    }
  }
};

const fs = require("fs");
const fsPromises = require("fs/promises");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const readline = require("readline");

const safeBookKey = (bookKey) => {
  if (typeof bookKey !== "string" || !/^[a-zA-Z0-9._-]+$/.test(bookKey)) {
    throw new TypeError("Invalid comic book key");
  }
  return bookKey;
};

const safeRunId = (runId) => {
  if (typeof runId !== "string" || !/^[a-zA-Z0-9._-]+$/.test(runId)) {
    throw new TypeError("Invalid comic task run id");
  }
  return runId;
};

const imageExtension = (fileName) => {
  const extension = path.extname(String(fileName || "")).toLowerCase();
  return /^\.(jpe?g|png|webp|gif|bmp|avif)$/.test(extension)
    ? extension
    : ".bin";
};

const findFirstExisting = (paths) =>
  paths.find((item) => fs.existsSync(item)) || "";

const clampConcurrency = (value) =>
  Math.max(1, Math.min(8, Math.floor(Number(value) || 0)));

const detectComicConcurrency = () => {
  const override = Number(process.env.KOODO_COMIC_CONCURRENCY);
  if (Number.isFinite(override) && override > 0) {
    return clampConcurrency(override);
  }
  if (process.platform === "darwin") return 2;
  try {
    const result = spawnSync(
      "nvidia-smi",
      ["--query-gpu=memory.total", "--format=csv,noheader,nounits"],
      { encoding: "utf8", windowsHide: true, timeout: 2000 }
    );
    const totalText = String(result.stdout || "")
      .trim()
      .split(/\r?\n/)[0]
      .trim();
    const totalMb = Number(totalText);
    if (Number.isFinite(totalMb) && totalMb > 0) {
      return clampConcurrency(Math.round(totalMb / 2048));
    }
  } catch {
    // Fall back to the conservative default on machines without nvidia-smi.
  }
  return 2;
};

const normalizeImageBytes = (image) => {
  if (image instanceof Uint8Array) return image;
  if (image instanceof ArrayBuffer) return new Uint8Array(image);
  if (ArrayBuffer.isView(image)) {
    return new Uint8Array(image.buffer, image.byteOffset, image.byteLength);
  }
  if (image && image.type === "Buffer" && Array.isArray(image.data)) {
    return Uint8Array.from(image.data);
  }
  throw new TypeError("Invalid comic page image");
};

const resolveRuntime = ({ appPath, resourcesPath }) => {
  const isMac = process.platform === "darwin";
  const workerName = isMac ? "koma-layout-worker" : "koma-layout-worker.exe";
  const cache = path.join(appPath, "assets", "koma-core");
  const platformCache = path.join(cache, isMac ? "darwin-arm64" : "win32-x64");
  const roots = [
    path.join(resourcesPath, "koma-core"),
    ...(!isMac ? [cache] : []),
    platformCache,
    path.resolve(appPath, "..", "koma-core", "artifacts", "bin"),
    path.resolve(appPath, "..", "koma", "runs", "layout", "bin"),
  ];
  const modelRoots = [
    path.join(resourcesPath, "koma-core", "models", "segment"),
    path.join(isMac ? platformCache : cache, "models", "segment"),
    path.resolve(appPath, "..", "koma-core", "models", "segment"),
  ];
  const workerPath = findFirstExisting(
    roots.map((root) => path.join(root, workerName))
  );
  const modelRoot = modelRoots.find(
    (root) =>
      fs.existsSync(path.join(root, "layout-unet.onnx")) &&
      fs.existsSync(path.join(root, "PP-OCRv5_server_det.onnx"))
  );
  if (!workerPath || !modelRoot) {
    throw new Error("KOMA_RUNTIME_MISSING");
  }
  return {
    workerPath,
    workerDir: path.dirname(workerPath),
    layoutModel: path.join(modelRoot, "layout-unet.onnx"),
    ocrModel: path.join(modelRoot, "PP-OCRv5_server_det.onnx"),
  };
};

const createComicSegmentService = ({ appPath, resourcesPath, dataRoot }) => {
  const resultRoot = path.join(dataRoot, "comic-segmentation");
  const workers = new Map();
  const manifestCache = new Map();
  const manifestWriteChains = new Map();
  const manifestFlushTimers = new Map();
  const manifestFlushChains = new Map();
  const activeRunIds = new Map();
  const workerConcurrency = detectComicConcurrency();

  const getBookRoot = (bookKey) =>
    path.join(resultRoot, safeBookKey(bookKey));
  const getManifestPath = (bookKey) =>
    path.join(getBookRoot(bookKey), "manifest.json");

  const assertActiveRun = (bookKey, runId) => {
    const normalizedKey = safeBookKey(bookKey);
    const normalizedRunId = safeRunId(runId);
    if (activeRunIds.get(normalizedKey) !== normalizedRunId) {
      throw new Error("Comic segmentation task is stale");
    }
    return normalizedKey;
  };

  const readManifest = (bookKey) => {
    const normalizedKey = safeBookKey(bookKey);
    const cached = manifestCache.get(normalizedKey);
    if (cached) return cached;
    const manifestPath = getManifestPath(normalizedKey);
    let manifest = { bookKey: normalizedKey, status: "idle", pages: [] };
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          manifest = {
            ...manifest,
            ...parsed,
            bookKey: normalizedKey,
            pages: Array.isArray(parsed.pages) ? parsed.pages : [],
          };
        }
      } catch (error) {
        console.warn("Ignoring invalid comic manifest", normalizedKey, error);
      }
    }
    manifestCache.set(normalizedKey, manifest);
    return manifest;
  };

  const readManifestForClient = (bookKey) => ({
    ...readManifest(bookKey),
    workerConcurrency,
  });

  const scheduleManifestFlush = (bookKey) => {
    const existing = manifestFlushTimers.get(bookKey);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      manifestFlushTimers.delete(bookKey);
      void flushManifest(bookKey).catch((error) => {
        console.error("Failed to flush comic manifest:", error);
      });
    }, 250);
    manifestFlushTimers.set(bookKey, timer);
  };

  const flushManifest = async (bookKey) => {
    const normalizedKey = safeBookKey(bookKey);
    const timer = manifestFlushTimers.get(normalizedKey);
    if (timer) {
      clearTimeout(timer);
      manifestFlushTimers.delete(normalizedKey);
    }
    const pendingUpdate = manifestWriteChains.get(normalizedKey);
    if (pendingUpdate) await pendingUpdate.catch(() => undefined);
    const manifest = manifestCache.get(normalizedKey);
    if (!manifest) return;
    const previous =
      manifestFlushChains.get(normalizedKey) || Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => writeManifest(normalizedKey, manifest));
    manifestFlushChains.set(normalizedKey, current);
    try {
      await current;
    } finally {
      if (manifestFlushChains.get(normalizedKey) === current) {
        manifestFlushChains.delete(normalizedKey);
      }
    }
  };

  const writeManifest = async (bookKey, manifest) => {
    const bookRoot = getBookRoot(bookKey);
    await fsPromises.mkdir(bookRoot, { recursive: true });
    const target = getManifestPath(bookKey);
    const temporary = `${target}.tmp`;
    await fsPromises.writeFile(temporary, JSON.stringify(manifest), "utf8");
    await fsPromises.rename(temporary, target);
  };

  const enqueueManifestUpdate = (bookKey, operation) => {
    const previous = manifestWriteChains.get(bookKey) || Promise.resolve();
    const current = previous.catch(() => undefined).then(async () => {
      const result = await operation();
      scheduleManifestFlush(bookKey);
      return result;
    });
    manifestWriteChains.set(bookKey, current);
    return current.finally(() => {
      if (manifestWriteChains.get(bookKey) === current) {
        manifestWriteChains.delete(bookKey);
      }
    });
  };

  const resetManifest = async (bookKey) => {
    const normalizedKey = safeBookKey(bookKey);
    const pendingUpdate = manifestWriteChains.get(normalizedKey);
    if (pendingUpdate) await pendingUpdate.catch(() => undefined);
    const timer = manifestFlushTimers.get(normalizedKey);
    if (timer) {
      clearTimeout(timer);
      manifestFlushTimers.delete(normalizedKey);
    }
    const pendingFlush = manifestFlushChains.get(normalizedKey);
    if (pendingFlush) await pendingFlush.catch(() => undefined);
    manifestCache.delete(normalizedKey);
    await fsPromises.rm(getBookRoot(normalizedKey), {
      recursive: true,
      force: true,
    });
  };

  const stopWorker = (bookKey) => {
    const context = workers.get(bookKey);
    if (!context) return;
    workers.delete(bookKey);
    context.closed = true;
    context.pending.forEach(({ reject }) =>
      reject(new Error("Comic segmentation worker stopped"))
    );
    context.pending.clear();
    try {
      context.child.kill();
    } catch {
      // The process may already have exited.
    }
  };

  const getWorker = (bookKey) => {
    const existing = workers.get(bookKey);
    if (existing && !existing.closed) return existing;
    const runtime = resolveRuntime({ appPath, resourcesPath });
    const child = spawn(
      runtime.workerPath,
      [
        runtime.layoutModel,
        runtime.ocrModel,
        "--inference-threads",
        String(workerConcurrency),
      ],
      {
        cwd: runtime.workerDir,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    const context = {
      child,
      nextId: 1,
      pending: new Map(),
      closed: false,
    };
    const output = readline.createInterface({ input: child.stdout });
    output.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      const request = context.pending.get(message.id);
      if (!request) return;
      context.pending.delete(message.id);
      if (!message.ok) {
        request.reject(new Error(message.error || "Comic segmentation failed"));
      } else {
        request.resolve(message.body || {});
      }
    });
    child.stderr.on("data", (chunk) => {
      console.error("koma-core worker:", String(chunk).trim());
    });
    child.once("error", (error) => {
      context.closed = true;
      context.pending.forEach(({ reject }) => reject(error));
      context.pending.clear();
    });
    child.once("exit", () => {
      context.closed = true;
      context.pending.forEach(({ reject }) =>
        reject(new Error("koma-core worker exited"))
      );
      context.pending.clear();
      if (workers.get(bookKey) === context) workers.delete(bookKey);
    });
    workers.set(bookKey, context);
    return context;
  };

  const requestWorker = (bookKey, imagePath) => {
    const context = getWorker(bookKey);
    const id = context.nextId++;
    return new Promise((resolve, reject) => {
      context.pending.set(id, { resolve, reject });
      context.child.stdin.write(
        `${JSON.stringify({
          protocol_version: 1,
          id,
          image: imagePath,
          threshold: 0.02,
        })}\n`
      );
    });
  };

  const start = async ({ bookKey, runId, reset }) => {
    const normalizedKey = safeBookKey(bookKey);
    const normalizedRunId = safeRunId(runId);
    if (process.platform === "darwin") {
      const [major, minor] =
        process.getSystemVersion?.().split(".").map(Number) ?? [];
      if (
        process.arch !== "arm64" ||
        major < 13 ||
        (major === 13 && minor < 4)
      ) {
        throw new Error("KOMA_MAC_UNSUPPORTED");
      }
    }
    const activeRunId = activeRunIds.get(normalizedKey);
    if (activeRunId && activeRunId !== normalizedRunId) {
      throw new Error("Comic segmentation task is stale");
    }
    activeRunIds.set(normalizedKey, normalizedRunId);
    if (reset) {
      stopWorker(normalizedKey);
      await resetManifest(normalizedKey);
    }
    return readManifestForClient(normalizedKey);
  };

  const segmentPage = async ({
    bookKey,
    runId,
    pageIndex,
    fileName,
    image,
    width,
    height,
  }) => {
    const normalizedKey = assertActiveRun(bookKey, runId);
    if (!Number.isInteger(pageIndex) || pageIndex < 0) {
      throw new TypeError("Invalid comic page index");
    }
    const imageBytes = normalizeImageBytes(image);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new TypeError("Invalid comic page dimensions");
    }
    const bookRoot = getBookRoot(normalizedKey);
    const workRoot = path.join(bookRoot, "work");
    await fsPromises.mkdir(workRoot, { recursive: true });
    const pagePath = path.join(
      workRoot,
      `${String(pageIndex + 1).padStart(5, "0")}${imageExtension(fileName)}`
    );
    await fsPromises.writeFile(pagePath, Buffer.from(imageBytes));
    try {
      const body = await requestWorker(normalizedKey, pagePath);
      return enqueueManifestUpdate(normalizedKey, async () => {
        assertActiveRun(normalizedKey, runId);
        const manifest = readManifest(normalizedKey);
        manifest.bookKey = normalizedKey;
        manifest.status = "running";
        manifest.updated_at = Date.now();
        manifest.pages = Array.isArray(manifest.pages) ? manifest.pages : [];
        manifest.pages[pageIndex] = {
          page_number: pageIndex + 1,
          source_page_index: pageIndex,
          width,
          height,
          panels: Array.isArray(body.panels) ? body.panels : [],
          reading_order: body.reading_order,
        };
        return manifest.pages[pageIndex];
      });
    } finally {
      await fsPromises.rm(pagePath, { force: true });
    }
  };

  const finish = async ({ bookKey, runId }) => {
    const normalizedKey = assertActiveRun(bookKey, runId);
    const manifest = await enqueueManifestUpdate(normalizedKey, async () => {
      const current = readManifest(normalizedKey);
      current.status = "completed";
      current.updated_at = Date.now();
      return current;
    });
    await flushManifest(normalizedKey);
    stopWorker(normalizedKey);
    await fsPromises.rm(path.join(getBookRoot(normalizedKey), "work"), {
      recursive: true,
      force: true,
    });
    manifestCache.delete(normalizedKey);
    activeRunIds.delete(normalizedKey);
    return manifest;
  };

  const cancel = async ({ bookKey, runId }) => {
    const normalizedKey = safeBookKey(bookKey);
    const normalizedRunId = safeRunId(runId);
    if (activeRunIds.get(normalizedKey) !== normalizedRunId) return false;
    stopWorker(normalizedKey);
    await flushManifest(normalizedKey);
    await fsPromises.rm(path.join(getBookRoot(normalizedKey), "work"), {
      recursive: true,
      force: true,
    });
    manifestCache.delete(normalizedKey);
    activeRunIds.delete(normalizedKey);
    return true;
  };

  return {
    start,
    segmentPage,
    finish,
    cancel,
    readManifest,
    readManifestForClient,
    stopAll: () => [...workers.keys()].forEach(stopWorker),
  };
};

module.exports = { createComicSegmentService };

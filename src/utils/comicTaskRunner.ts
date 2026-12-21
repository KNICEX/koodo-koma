import BookModel from "../models/Book";
import BookUtil from "./file/bookUtil";
import DatabaseService from "./storage/databaseService";
import {
  ComicTask,
  useComicTaskStore,
} from "../store/useComicTaskStore";
import { BookHelper } from "../assets/lib/kookit.min";
import * as Kookit from "../assets/lib/kookit.min";
import {
  getTarBuffer,
  getTarEntries,
  getZipBuffer,
  getZipEntries,
} from "./common";

declare const window: Window & {
  electronAPI: {
    invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T>;
  };
};

const getElectronAPI = () => {
  if (!window.electronAPI) {
    throw new Error("Comic segmentation is only available in the desktop app");
  }
  return window.electronAPI;
};

const getImageSize = async (url: string) => {
  const image = new Image();
  image.src = url;
  await image.decode();
  return { width: image.naturalWidth, height: image.naturalHeight };
};

const getImageBuffer = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to read comic page image: ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

const getComicRendition = async (book: BookModel) => {
  const format = book.format.toUpperCase();
  const bookFile = await BookUtil.fetchBook(
    book.key,
    book.format.toLowerCase(),
    false,
    book.path
  );
  if (!(bookFile instanceof Blob)) {
    throw new Error("无法读取本地图书文件");
  }
  const archiveResult =
    format === "CBZ" || format === "CBT"
      ? new ArrayBuffer(0)
      : await bookFile.arrayBuffer();
  const rendition = BookHelper.getRendition(
    archiveResult,
    {
      format,
      readerMode: "single",
      isFixedLayout: "no",
      filePath: BookUtil.getBookPath({
        ...book,
        format: book.format.toLowerCase(),
      }),
      getTarBuffer,
      getZipBuffer,
      getTarEntries,
      getZipEntries,
    },
    Kookit
  );
  const host = document.createElement("div");
  host.id = `comic-segmentation-${book.key}`;
  host.style.display = "none";
  document.body.appendChild(host);
  const originalGetDocument = rendition.getDocument;
  const originalGetIframe = rendition.getIframe;
  const getHostIframe = () => host.getElementsByTagName("iframe")[0] || null;
  rendition.getDocument = () => getHostIframe()?.contentDocument || null;
  rendition.getIframe = () => getHostIframe();
  try {
    await rendition.renderTo(host);
  } catch (error) {
    try {
      rendition.removeContent?.();
    } catch {
      // Keep the original render error when cleanup also fails.
    }
    rendition.getDocument = originalGetDocument;
    rendition.getIframe = originalGetIframe;
    host.remove();
    throw error;
  }
  return {
    rendition,
    host,
    dispose: () => {
      try {
        rendition.removeContent?.();
      } catch (error) {
        console.warn("Failed to dispose comic segmentation rendition", error);
      } finally {
        rendition.getDocument = originalGetDocument;
        rendition.getIframe = originalGetIframe;
        host.remove();
      }
    },
  };
};

const isTaskCancelled = (bookKey: string) =>
  useComicTaskStore.getState().tasks[bookKey]?.status === "cancelled";

const isTaskStale = (task: ComicTask) =>
  useComicTaskStore.getState().tasks[task.bookKey]?.runId !== task.runId;

const shouldStopTask = (task: ComicTask) =>
  isTaskCancelled(task.bookKey) || isTaskStale(task);

const COMIC_PAGE_CONCURRENCY = 2;
const IMAGE_PAGE_VALIDATION_ERROR =
  "Comic segmentation is only supported for comic books";

let activeTaskKey: string | null = null;

export const runComicTask = async (task: ComicTask) => {
  if (activeTaskKey && activeTaskKey !== task.bookKey) return;
  if (activeTaskKey === task.bookKey) return;
  activeTaskKey = task.bookKey;
  const store = useComicTaskStore.getState();
  let comic: Awaited<ReturnType<typeof getComicRendition>> | null = null;
  let api: ReturnType<typeof getElectronAPI> | null = null;
  try {
    if (shouldStopTask(task)) return;
    const book = (await DatabaseService.getRecord(
      task.bookKey,
      "books"
    )) as BookModel | undefined;
    if (!book) throw new Error("找不到本地图书文件");

    comic = await getComicRendition(book);
    const chapterDocs = (await comic.rendition.getChapterDoc?.()) || [];
    if (chapterDocs.length === 0) {
      throw new Error("漫画中没有可切分的页面");
    }

    api = getElectronAPI();
    const comicApi = api;
    const pageImageUrls: string[] = [];
    for (let pageIndex = 0; pageIndex < chapterDocs.length; pageIndex += 1) {
      if (shouldStopTask(task)) return;
      const imageList = await comic.rendition.getImageList?.(pageIndex);
      if (
        !Array.isArray(imageList) ||
        imageList.length !== 1 ||
        typeof imageList[0] !== "string" ||
        !imageList[0]
      ) {
        throw new Error(IMAGE_PAGE_VALIDATION_ERROR);
      }
      pageImageUrls.push(imageList[0]);
    }
    const savedManifest = await comicApi.invoke<{
      pages?: unknown[];
      workerConcurrency?: number;
    }>("comic-segment-manifest", task.bookKey);
    await comicApi.invoke("comic-segment-start", {
      bookKey: task.bookKey,
      runId: task.runId,
      reset: task.status !== "running",
    });
    const savedPages = task.status === "running" && Array.isArray(savedManifest.pages)
      ? savedManifest.pages
      : [];
    const requestedConcurrency = Number(savedManifest.workerConcurrency);
    const pageConcurrency = Number.isInteger(requestedConcurrency)
      ? Math.max(1, Math.min(8, requestedConcurrency))
      : COMIC_PAGE_CONCURRENCY;
    let startIndex = 0;
    while (startIndex < chapterDocs.length && savedPages[startIndex]) {
      startIndex += 1;
    }
    if (shouldStopTask(task)) {
      await comicApi.invoke("comic-segment-cancel", {
        bookKey: task.bookKey,
        runId: task.runId,
      });
      return;
    }
    store.updateTask(task.bookKey, {
      status: "running",
      totalPages: chapterDocs.length,
      completedPages: startIndex,
      failedPages: 0,
      errorMessage: undefined,
    });

    const rendition = comic.rendition;
    let pageReadChain = Promise.resolve();
    const readPage = (pageIndex: number) => {
      const read = pageReadChain.then(async () => {
        const imageUrl = pageImageUrls[pageIndex];
        if (!imageUrl) {
          throw new Error(`无法读取第 ${pageIndex + 1} 页图片`);
        }
        const [image, size] = await Promise.all([
          getImageBuffer(imageUrl),
          getImageSize(imageUrl),
        ]);
        return { image, size };
      });
      pageReadChain = read.then(
        () => undefined,
        () => undefined
      );
      return read;
    };

    const processPage = async (pageIndex: number) => {
      const { image, size } = await readPage(pageIndex);
      await comicApi.invoke("comic-segment-page", {
        bookKey: task.bookKey,
        runId: task.runId,
        pageIndex,
        fileName: `page-${String(pageIndex + 1).padStart(5, "0")}.png`,
        image,
        width: size.width,
        height: size.height,
      });
    };

    let completedPages = startIndex;
    if (startIndex < chapterDocs.length) {
      if (shouldStopTask(task)) {
        await comicApi.invoke("comic-segment-cancel", {
          bookKey: task.bookKey,
          runId: task.runId,
        });
        return;
      }
      await processPage(startIndex);
      if (shouldStopTask(task)) {
        await comicApi.invoke("comic-segment-cancel", {
          bookKey: task.bookKey,
          runId: task.runId,
        });
        return;
      }
      completedPages += 1;
      store.updateTask(task.bookKey, {
        status: "running",
        totalPages: chapterDocs.length,
        completedPages,
      });
    }

    let nextPageIndex = startIndex + 1;
    let workerError: unknown;
    const runPageWorker = async () => {
      while (!workerError) {
        if (shouldStopTask(task)) return;
        const pageIndex = nextPageIndex;
        nextPageIndex += 1;
        if (pageIndex >= chapterDocs.length) return;
        try {
          await processPage(pageIndex);
          if (shouldStopTask(task)) return;
          completedPages += 1;
          store.updateTask(task.bookKey, {
            status: "running",
            totalPages: chapterDocs.length,
            completedPages,
          });
        } catch (error) {
          workerError = error;
          return;
        }
      }
    };

    const remainingPages = chapterDocs.length - nextPageIndex;
    await Promise.all(
      Array.from(
        { length: Math.min(pageConcurrency, remainingPages) },
        () => runPageWorker()
      )
    );
    if (workerError) throw workerError;
    if (shouldStopTask(task)) {
      await comicApi.invoke("comic-segment-cancel", {
        bookKey: task.bookKey,
        runId: task.runId,
      });
      return;
    }
    await comicApi.invoke("comic-segment-finish", {
      bookKey: task.bookKey,
      runId: task.runId,
    });
    store.updateTask(task.bookKey, {
      status: "completed",
      totalPages: chapterDocs.length,
      completedPages: chapterDocs.length,
      failedPages: 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "Comic segmentation task is stale") return;
    if (api) {
      try {
        await api.invoke("comic-segment-cancel", {
          bookKey: task.bookKey,
          runId: task.runId,
        });
      } catch (cancelError) {
        console.warn("Failed to clean up comic segmentation worker", cancelError);
      }
    }
    if (shouldStopTask(task)) return;
    useComicTaskStore.getState().updateTask(task.bookKey, {
      status: "failed",
      // Electron prefixes errors thrown by IPC handlers with the channel name.
      errorMessage:
        message.match(/(KOMA_MAC_UNSUPPORTED|KOMA_RUNTIME_MISSING)$/)?.[1] ??
        message,
    });
  } finally {
    comic?.dispose();
    activeTaskKey = null;
    const nextTask = Object.values(useComicTaskStore.getState().tasks).find(
      (queuedTask) =>
        queuedTask.status === "queued" || queuedTask.status === "running"
    );
    if (nextTask) {
      void runComicTask(nextTask);
    }
  }
};

export const resumeComicTasks = (tasks: Record<string, ComicTask>) => {
  if (activeTaskKey) return;
  const nextTask = Object.values(tasks).find(
    (task) => task.status === "queued" || task.status === "running"
  );
  if (nextTask) void runComicTask(nextTask);
};

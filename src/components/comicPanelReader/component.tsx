import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import { useAppStore } from "../../store/useAppStore";
import { panelsInReadingOrder } from "./readingOrder";
import "./comicPanelReader.css";

interface PanelPoint {
  x: number;
  y: number;
}

interface ComicPanel {
  points: PanelPoint[];
}

interface ComicPanelPage {
  page_number: number;
  source_page_index?: number;
  width: number;
  height: number;
  panels: ComicPanel[];
  reading_order?: Record<PanelReadingDirection, number[]>;
}

interface ComicPackageManifest {
  pages: ComicPanelPage[];
}

interface ComicPanelReaderProps {
  bookKey: string;
  rendition: any;
}

type PanelReadingDirection = "rtl" | "ltr";

const getPagePanels = (
  page: ComicPanelPage,
  direction: PanelReadingDirection
) => {
  if (page.panels.length) {
    return panelsInReadingOrder(page.panels, page.reading_order?.[direction]);
  }
  return [
    {
      points: [
        { x: 0, y: 0 },
        { x: page.width, y: 0 },
        { x: page.width, y: page.height },
        { x: 0, y: page.height },
      ],
    },
  ];
};

const getPanelClipPath = (
  points: PanelPoint[],
  width: number,
  height: number
) => {
  return `polygon(${points
    .map(
      (point) => `${(point.x / width) * 100}% ${(point.y / height) * 100}%`
    )
    .join(", ")})`;
};

const ComicPanelReader = (props: ComicPanelReaderProps) => {
  const currentBook = useAppStore((s) => s.book.currentBook);
  const backgroundColor = useAppStore((s) => s.reader.backgroundColor);
  const { t } = useTranslation();
  const panelBackgroundColor =
    backgroundColor ||
    (ConfigService.getReaderConfig("appSkin") === "night" ||
    (ConfigService.getReaderConfig("appSkin") === "system" &&
      ConfigService.getReaderConfig("isOSNight") === "yes")
      ? "rgba(44,47,49,1)"
      : "#fff");
  const [manifest, setManifest] = useState<ComicPackageManifest | null>(null);
  const [pageImageUrl, setPageImageUrl] = useState("");
  const [loadedPageIndex, setLoadedPageIndex] = useState<number | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [revealedCount, setRevealedCount] = useState(1);
  const revealedCountRef = useRef(1);
  const panelDirection: PanelReadingDirection = ConfigService.getAllListConfig(
    "comicPanelReadingLTRBooks"
  ).includes(props.bookKey)
    ? "ltr"
    : "rtl";
  const [viewport, setViewport] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const pageIndexRef = useRef(0);
  const moveRef = useRef<(direction: 1 | -1) => Promise<void>>(
    async () => undefined
  );

  useEffect(() => {
    let disposed = false;
    setManifest(null);
    if (!window.electronAPI) return () => undefined;
    window.electronAPI
      .invoke<ComicPackageManifest>("comic-segment-manifest", props.bookKey)
      .then((nextManifest) => {
        if (disposed) return;
        setManifest(nextManifest);
        const position = props.rendition.getPosition?.();
        const savedIndex = Number(position?.chapterDocIndex);
        const nextIndex = Number.isFinite(savedIndex) ? savedIndex : 0;
        const boundedIndex = Math.max(
          0,
          Math.min(nextIndex, Math.max(0, nextManifest.pages.length - 1))
        );
        setPageIndex(boundedIndex);
        pageIndexRef.current = boundedIndex;
        setRevealedCount(1);
        revealedCountRef.current = 1;
      })
      .catch(() => {
        if (!disposed) setManifest(null);
      });
    return () => {
      disposed = true;
    };
  }, [props.bookKey, props.rendition]);

  const page = manifest?.pages[pageIndex];
  const panels = useMemo(
    () => (page ? getPagePanels(page, panelDirection) : []),
    [page, panelDirection]
  );
  const pageRatio = page ? (page.width || 1) / (page.height || 1) : 1;
  const frameWidth = Math.max(
    1,
    Math.min(viewport.width - 40, (viewport.height - 80) * pageRatio)
  );
  const frameHeight = Math.max(1, frameWidth / pageRatio);

  const getPagePercentage = (nextPageIndex: number) => {
    const totalPageCount = manifest?.pages.length || 0;
    if (totalPageCount <= 1) return "1";
    return String(
      Math.min(
        1,
        Math.max(0, nextPageIndex / (totalPageCount - 1))
      )
    );
  };

  useEffect(() => {
    let disposed = false;
    setPageImageUrl("");
    setLoadedPageIndex(null);
    if (!page || !props.rendition?.getImageList) return;
    const sourcePageIndex = Number.isInteger(page.source_page_index)
      ? page.source_page_index
      : pageIndex;
    Promise.resolve(props.rendition.getImageList(sourcePageIndex))
      .then((imageList: string[]) => {
        if (disposed) return;
        const imageUrl = imageList?.[0];
        if (typeof imageUrl === "string" && imageUrl) {
          setPageImageUrl(imageUrl);
          setLoadedPageIndex(pageIndex);
        }
      })
      .catch(() => {
        if (!disposed) setPageImageUrl("");
      });
    return () => {
      disposed = true;
    };
  }, [page, pageIndex, props.bookKey, props.rendition]);

  useEffect(() => {
    const handleResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const savePosition = (nextPageIndex: number) => {
    const position = props.rendition.getPosition?.() || {};
    delete position.comicPanelIndex;
    ConfigService.setObjectConfig(
      currentBook.key,
      {
        ...position,
        chapterDocIndex: String(nextPageIndex),
        page: String(nextPageIndex + 1),
        percentage: getPagePercentage(nextPageIndex),
      },
      "recordLocation"
    );
    props.rendition.trigger?.("page-changed");
  };

  const move = async (direction: 1 | -1) => {
    if (!manifest || !page) return;
    if (direction > 0) {
      if (revealedCount < panels.length) {
        const nextPanelIndex = revealedCount + 1;
        setRevealedCount(nextPanelIndex);
        revealedCountRef.current = nextPanelIndex;
        savePosition(pageIndex);
        return;
      }
      if (pageIndex >= manifest.pages.length - 1) return;
      const nextPageIndex = pageIndex + 1;
      pageIndexRef.current = nextPageIndex;
      setPageIndex(nextPageIndex);
      setRevealedCount(1);
      revealedCountRef.current = 1;
      savePosition(nextPageIndex);
      return;
    }
    if (revealedCount > 1) {
      const nextPanelIndex = revealedCount - 1;
      setRevealedCount(nextPanelIndex);
      revealedCountRef.current = nextPanelIndex;
      savePosition(pageIndex);
      return;
    }
    if (pageIndex <= 0) return;
    const previousPageIndex = pageIndex - 1;
    const previousPanels = getPagePanels(
      manifest.pages[previousPageIndex],
      panelDirection
    );
    pageIndexRef.current = previousPageIndex;
    setPageIndex(previousPageIndex);
    setRevealedCount(previousPanels.length);
    revealedCountRef.current = previousPanels.length;
    savePosition(previousPageIndex);
  };

  moveRef.current = move;

  useEffect(() => {
    if (!props.rendition || !manifest) return;
    const rendition = props.rendition;
    const originalNext = rendition.next;
    const originalPrev = rendition.prev;
    const originalNextChapter = rendition.nextChapter;
    const originalPrevChapter = rendition.prevChapter;
    const originalGetPosition = rendition.getPosition;
    const originalGetProgress = rendition.getProgress;
    const originalGoToPercentage = rendition.goToPercentage;
    rendition.next = () => moveRef.current(1);
    rendition.prev = () => moveRef.current(-1);
    rendition.nextChapter = () => moveRef.current(1);
    rendition.prevChapter = () => moveRef.current(-1);
    rendition.getPosition = () => ({
      ...(originalGetPosition?.call(rendition) || {}),
      chapterDocIndex: String(pageIndexRef.current),
      page: String(pageIndexRef.current + 1),
      percentage: getPagePercentage(pageIndexRef.current),
    });
    rendition.getProgress = async () => {
      const originalProgress =
        (await originalGetProgress?.call(rendition)) || {};
      const totalPageCount = manifest.pages.length;
      return {
        ...originalProgress,
        currentPage: pageIndexRef.current + 1,
        totalPage: totalPageCount,
        percentage: getPagePercentage(pageIndexRef.current),
      };
    };
    rendition.goToPercentage = async (percentage: number) => {
      const totalPageCount = manifest.pages.length;
      const nextPageIndex =
        totalPageCount <= 1
          ? 0
          : Math.max(
              0,
              Math.min(
                totalPageCount - 1,
                Math.round(percentage * (totalPageCount - 1))
              )
            );
      pageIndexRef.current = nextPageIndex;
      setPageIndex(nextPageIndex);
      setRevealedCount(1);
      revealedCountRef.current = 1;
      savePosition(nextPageIndex);
    };
    return () => {
      if (rendition.next !== originalNext) rendition.next = originalNext;
      if (rendition.prev !== originalPrev) rendition.prev = originalPrev;
      if (rendition.nextChapter !== originalNextChapter) {
        rendition.nextChapter = originalNextChapter;
      }
      if (rendition.prevChapter !== originalPrevChapter) {
        rendition.prevChapter = originalPrevChapter;
      }
      if (rendition.getPosition !== originalGetPosition) {
        rendition.getPosition = originalGetPosition;
      }
      if (rendition.getProgress !== originalGetProgress) {
        rendition.getProgress = originalGetProgress;
      }
      if (rendition.goToPercentage !== originalGoToPercentage) {
        rendition.goToPercentage = originalGoToPercentage;
      }
    };
  }, [manifest, props.rendition, revealedCount, panelDirection]);

  if (!page || panels.length === 0) return null;

  const isPageImageReady =
    loadedPageIndex === pageIndex && Boolean(pageImageUrl);

  return (
    <div
      className="comic-panel-reader"
      style={{ backgroundColor: panelBackgroundColor }}
      onClick={() => {
        void moveRef.current(1);
      }}
      onWheel={(event) => {
        event.preventDefault();
        if (event.deltaY > 0 || event.deltaX > 0) {
          void moveRef.current(1);
        } else if (event.deltaY < 0 || event.deltaX < 0) {
          void moveRef.current(-1);
        }
      }}
    >
      <div
        className="comic-panel-reader-stage"
        style={{
          width: frameWidth,
          height: frameHeight,
        }}
      >
        {isPageImageReady &&
          panels.slice(0, revealedCount).map((panel, index) => (
            <img
              key={`${page.page_number}-${index}`}
              className="comic-panel-reader-image"
              src={pageImageUrl}
              alt=""
              draggable={false}
              style={{
                clipPath: getPanelClipPath(
                  panel.points,
                  page.width || 1,
                  page.height || 1
                ),
              }}
            />
          ))}
      </div>
      <div className="comic-panel-reader-status">
        {t("Page {{current}} of {{total}}", {
          current: page.page_number,
          total: manifest?.pages.length || 0,
        })}
        {" · "}
        {t("Panel {{current}} of {{total}}", {
          current: revealedCount,
          total: panels.length,
        })}
      </div>
    </div>
  );
};

export default ComicPanelReader;

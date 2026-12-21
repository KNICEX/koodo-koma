import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import toast from "react-hot-toast";
import { useAppStore } from "../../../store/useAppStore";
import packageInfo from "../../../../package.json";
import LazyLottie from "../../lazyLottie";
import { openInBrowser } from "../../../utils/common";
import { checkAppUpdate } from "../../../utils/request/common";
import { ConfigService } from "../../../assets/lib/kookit-extra-browser.min";
import "./updateInfo.css";

const UpdateInfo = () => {
  const update = useAppStore((s) => s.manager.availableUpdate);
  const handleNewDialog = useAppStore((s) => s.handleNewDialog);
  const { t } = useTranslation();
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    if (
      !window.electronAPI?.runtime.canUpdate ||
      ConfigService.getReaderConfig("isDisableUpdate") === "yes"
    ) {
      return;
    }
    let disposed = false;
    checkAppUpdate()
      .then((result) => {
        if (
          !disposed &&
          result &&
          result.version !== ConfigService.getReaderConfig("skipVersion")
        ) {
          handleNewDialog(true, result);
        }
      })
      .catch(() => {
        // Offline startup should not interrupt reading. Manual checks show errors.
      });
    return () => {
      disposed = true;
    };
  }, [handleNewDialog]);

  if (!update) return null;
  const { version, notes, downloaded } = update;
  const api = window.electronAPI;
  const prerelease = version.includes("-");
  const downloading = progress !== null;

  const handleUpdate = async () => {
    if (downloaded) {
      try {
        await api.invoke("install-app-update", version);
      } catch {
        toast.error(t("Update installation failed"));
      }
      return;
    }
    if (downloading) {
      await api.invoke("cancel-download-app");
      return;
    }
    setProgress(0);
    const unsubscribe = api.on("download-app-progress", (percent: number) => {
      setProgress(Math.round(percent));
    });
    try {
      const ready = await api.invoke<boolean>("update-win-app", version);
      if (ready) {
        handleNewDialog(true, { ...update, downloaded: true });
      } else {
        toast.success(t("Cancellation successful"));
      }
    } catch {
      toast.error(t("Download failed"));
    } finally {
      unsubscribe();
      setProgress(null);
    }
  };

  return (
    <div className="new-version">
      <div className="new-version-title">
        {t("Update to")} {version}
        <span
          className="new-version-badge"
          style={{ backgroundColor: prerelease ? "#4883c0" : "#39835a" }}
        >
          {t(prerelease ? "Developer version" : "Stable version")}
        </span>
      </div>
      {!downloading && (
        <div
          className="setting-close-container"
          onClick={() => handleNewDialog(false)}
        >
          <span className="icon-close setting-close"></span>
        </div>
      )}
      <div className="update-dialog-info" style={{ height: 420 }}>
        <LazyLottie animation="new" loop={false} style={{ height: 180, width: "100%" }} />
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 10 }}>
          <div className="new-version-open" onClick={handleUpdate}>
            {downloaded
              ? t("Restart and install")
              : downloading
                ? t("Cancel") + " (" + progress + "%)"
                : t("Download")}
          </div>
        </div>
        {!downloading && !downloaded && (
          <>
            <div
              className="new-version-skip"
              onClick={() => openInBrowser(packageInfo.repository + "/releases/tag/v" + version)}
            >
              {t("Download in Browser")}
            </div>
            <div
              className="new-version-skip"
              onClick={() => {
                ConfigService.setReaderConfig("skipVersion", version);
                handleNewDialog(false);
              }}
            >
              {t("Skip this version")}
            </div>
          </>
        )}
        {notes && (
          <>
            <p className="update-dialog-new-title">{t("What's new")}</p>
            <div
              className="update-dialog-new-container"
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(notes, {
                  ALLOWED_TAGS: ["p", "br", "ul", "ol", "li", "strong", "em", "code"],
                  ALLOWED_ATTR: [],
                }),
              }}
            />
          </>
        )}
      </div>
    </div>
  );
};

export default UpdateInfo;

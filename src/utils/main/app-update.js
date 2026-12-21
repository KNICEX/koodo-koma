const { CancellationToken } = require("electron-updater");

const createAppUpdater = (updater, onProgress) => {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  updater.logger = null;
  updater.on("error", (error) => {
    console.warn("App update failed", error.code || error.name);
  });
  updater.on("download-progress", ({ percent }) => onProgress(percent));

  let available = null;
  let downloadToken = null;
  const findUpdate = async (channel) => {
    available = null;
    updater.allowPrerelease = channel === "dev";
    const result = await updater.checkForUpdates();
    if (!result?.isUpdateAvailable) return null;
    const { version, releaseNotes, files } = result.updateInfo;
    if (!updater.allowPrerelease && version.includes("-")) return null;
    if (
      files?.length !== 1 ||
      files[0].url !== `Koodo-koma-Reader-${version}-x64.exe` ||
      !files[0].sha512
    ) {
      throw new Error("Missing Windows x64 update");
    }
    available = {
      version,
      notes: typeof releaseNotes === "string" ? releaseNotes : "",
      downloaded: false,
    };
    return available;
  };

  let checking = null;
  const check = async (channel) => {
    if (channel !== "dev" && channel !== "stable") {
      throw new TypeError("Invalid update channel");
    }
    if (downloadToken) return available;
    if (checking) {
      if (updater.allowPrerelease === (channel === "dev")) return checking;
      await checking.catch(() => {});
      return check(channel);
    }
    checking = findUpdate(channel).finally(() => {
      checking = null;
    });
    return checking;
  };

  const download = async (version) => {
    if (downloadToken || !available || version !== available.version) {
      throw new Error("Update not available");
    }
    if (available.downloaded) return true;
    const token = new CancellationToken();
    downloadToken = token;
    try {
      await updater.downloadUpdate(token);
      available.downloaded = !token.cancelled;
      return available.downloaded;
    } catch (error) {
      if (token.cancelled) return false;
      throw error;
    } finally {
      downloadToken = null;
    }
  };

  const install = (version) => {
    if (!available?.downloaded || version !== available.version) {
      throw new Error("Update not downloaded");
    }
    updater.quitAndInstall(false, true);
  };

  return { check, download, cancel: () => downloadToken?.cancel(), install };
};

module.exports = { createAppUpdater };

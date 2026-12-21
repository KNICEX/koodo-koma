import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { CancellationToken } from "electron-updater";
import { createAppUpdater } from "./app-update";

const fixture = (version = "0.2.0") => {
  const updateInfo = {
    version,
    releaseNotes: "Test release",
    files: [{ url: `Koodo-koma-Reader-${version}-x64.exe`, sha512: "digest" }],
  };
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: false,
    allowDowngrade: true,
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo })),
    downloadUpdate: vi.fn(async (_token: CancellationToken) => ["installer.exe"]),
    quitAndInstall: vi.fn(),
  });
  const progress = vi.fn();
  const service = createAppUpdater(updater, progress);
  return { service, updater, updateInfo, progress };
};

describe("Windows updates", () => {
  it("checks once and waits for both confirmations for the same version", async () => {
    const { service, updater, progress } = fixture();
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    const [info] = await Promise.all([service.check("stable"), service.check("stable")]);
    expect(info).toEqual({ version: "0.2.0", notes: "Test release", downloaded: false });
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(() => service.install("0.2.0")).toThrow();
    await expect(service.download("0.1.1")).rejects.toThrow();
    updater.emit("download-progress", { percent: 42 });
    expect(progress).toHaveBeenCalledWith(42);
    await expect(service.download("0.2.0")).resolves.toBe(true);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(() => service.install("0.1.1")).toThrow();
    service.install("0.2.0");
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it("restricts prereleases to the developer channel", async () => {
    const { service, updater } = fixture("0.2.0-beta.1");
    await expect(service.check("stable")).resolves.toBeNull();
    expect((await service.check("dev"))?.version).toBe("0.2.0-beta.1");
    expect(updater.allowPrerelease).toBe(true);
    await expect(service.check("other")).rejects.toThrow();
    await expect(service.check("stable")).resolves.toBeNull();
    expect(updater.allowPrerelease).toBe(false);
  });

  it("invalidates stale offers and rejects unexpected assets", async () => {
    const { service, updater, updateInfo } = fixture();
    await service.check("stable");
    updater.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: false, updateInfo });
    await expect(service.check("stable")).resolves.toBeNull();
    await expect(service.download("0.2.0")).rejects.toThrow();
    updateInfo.files[0].url = "another-x64.exe";
    await expect(service.check("stable")).rejects.toThrow();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it("blocks installation after cancellation or failure and allows retry", async () => {
    const { service, updater } = fixture();
    await service.check("stable");
    const pending = service.download("0.2.0");
    service.cancel();
    await expect(pending).resolves.toBe(false);
    expect(() => service.install("0.2.0")).toThrow();
    updater.downloadUpdate.mockRejectedValueOnce(new Error("checksum"));
    await expect(service.download("0.2.0")).rejects.toThrow("checksum");
    expect(() => service.install("0.2.0")).toThrow();
    await expect(service.download("0.2.0")).resolves.toBe(true);
  });
});

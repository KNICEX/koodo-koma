import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Trans } from "react-i18next";
import toast from "react-hot-toast";
import { ConfigService } from "../../../assets/lib/kookit-extra-browser.min";
import packageJson from "../../../../package.json";

import {
  getWebAppUrl,
  getWebsiteLang,
  getWebsiteUrl,
  openExternalUrl,
  openInBrowser,
} from "../../../utils/common";
import copyTextToClipboard from "copy-text-to-clipboard";
import { isElectron } from "react-device-detect";
import { checkAppUpdate } from "../../../utils/request/common";
import { useAppStore } from "../../../store/useAppStore";

const AboutSetting = () => {
  const { t } = useTranslation();
  const handleSetting = useAppStore((s) => s.handleSetting);
  const handleNewDialog = useAppStore((s) => s.handleNewDialog);
  const canUpdate = window.electronAPI?.runtime.canUpdate;
  const [updateChannel, setUpdateChannel] = useState(
    ConfigService.getReaderConfig("updateChannel") === "dev" ? "dev" : "stable"
  );

  const checkUpdate = async () => {
    if (!canUpdate) {
      openInBrowser(packageJson.repository + "/releases");
      return;
    }
    const id = "checking_update";
    toast.loading(t("Checking for update") + "...", { id });
    try {
      const update = await checkAppUpdate();
      if (!update) {
        toast.success(t("You are using the latest version"), { id });
        return;
      }
      toast.dismiss(id);
      handleSetting(false);
      handleNewDialog(true, update);
    } catch {
      toast.error(t("Update check failed"), { id });
    }
  };

  return (
    <>
      <div className="setting-dialog-new-title">
        <Trans>Current version</Trans>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span>{packageJson.version}</span>

          {isElectron && !window.electronAPI?.runtime?.windowsStore && (
            <span
              className="change-location-button"
              style={{ marginLeft: "10px", cursor: "pointer" }}
              onClick={checkUpdate}
            >
              <Trans>Check for update</Trans>
            </span>
          )}
        </div>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Changelog</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            openInBrowser(packageJson.repository + "/releases");
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      {canUpdate && (
        <div className="setting-dialog-new-title">
          <Trans>Select update channel</Trans>
          <select
            className="lang-setting-dropdown"
            value={updateChannel}
            onChange={(event) => {
              ConfigService.setReaderConfig("updateChannel", event.target.value);
              setUpdateChannel(event.target.value);
              toast.success(t("Change successful"));
            }}
          >
            <option value="stable">{t("Stable version")}</option>
            <option value="dev">{t("Developer version")}</option>
          </select>
        </div>
      )}
      {isElectron && (
        <div className="setting-dialog-new-title">
          <Trans>Get debug logs</Trans>
          <span
            className="change-location-button"
            onClick={async () => {
              const ipcRenderer = window.electronAPI;
              ipcRenderer.invoke("get-debug-logs", "ping");
            }}
          >
            <Trans>Locate</Trans>
          </span>
        </div>
      )}

      {isElectron && (
        <div className="setting-dialog-new-title">
          <Trans>Open console</Trans>
          <span
            className="change-location-button"
            onClick={async () => {
              window.electronAPI.invoke("open-console", "ping");
            }}
          >
            <Trans>View</Trans>
          </span>
        </div>
      )}
      <div className="setting-dialog-new-title">
        <Trans>Document</Trans>

        <span
          className="change-location-button"
          onClick={async () => {
            openExternalUrl(getWebsiteUrl() + getWebsiteLang() + "/document");
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>FAQ</Trans>

        <span
          className="change-location-button"
          onClick={async () => {
            openExternalUrl(getWebsiteUrl() + getWebsiteLang() + "/faq");
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Support</Trans>

        <span
          className="change-location-button"
          onClick={async () => {
            openExternalUrl(getWebsiteUrl() + getWebsiteLang() + "/support");
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Shortcuts</Trans>

        <span
          className="change-location-button"
          onClick={async () => {
            openExternalUrl(
              getWebsiteUrl() + getWebsiteLang() + "/use-shortcut"
            );
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Web version</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            openExternalUrl(getWebAppUrl());
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Our website</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            openExternalUrl(getWebsiteUrl());
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Send email</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            copyTextToClipboard("feedback@koodoreader.com");
            toast.success(t("Email copied to clipboard"));
          }}
        >
          <Trans>Copy</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>Translation</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            openExternalUrl(
              "https://github.com/koodo-reader/koodo-reader#translation"
            );
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
      <div className="setting-dialog-new-title">
        <Trans>GitHub repository</Trans>

        <span
          className="change-location-button"
          onClick={() => {
            openExternalUrl(packageJson.repository);
          }}
        >
          <Trans>Visit</Trans>
        </span>
      </div>
    </>
  );
};

export default AboutSetting;

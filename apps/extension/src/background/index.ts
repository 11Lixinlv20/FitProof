const FITPROOF_VERSION = "0.1.0";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.warn("FitProof: failed to configure side panel", error));
  console.info(`FitProof ${FITPROOF_VERSION} installed`);
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.windowId) return;
  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (error) {
    console.warn("FitProof: failed to open side panel", error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "fitproof:ping") {
    sendResponse({ ok: true, version: FITPROOF_VERSION });
    return true;
  }

  if (message?.type === "fitproof:inject-hook") {
    const tabId = sender.tab?.id ?? (message.tabId as number | undefined);
    if (!tabId) {
      sendResponse({ ok: false, error: "NO_TAB" });
      return true;
    }
    chrome.scripting
      .executeScript({ target: { tabId }, world: "MAIN", files: ["page-hook.js"] })
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        console.warn("FitProof: failed to inject page hook", error);
        sendResponse({ ok: false, error: String(error) });
      });
    return true;
  }

  return false;
});

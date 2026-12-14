import {
  adapterForHost,
  detectPageType,
  extractJobId,
  type PageInfo,
} from "./page-context";

export const isExtension =
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

export async function openWorkbench(): Promise<void> {
  if (isExtension) {
    await chrome.runtime.openOptionsPage();
    return;
  }
  window.open(window.location.href, "_blank", "noopener,noreferrer");
}

export async function openTab(url: string): Promise<void> {
  if (isExtension) {
    await chrome.tabs.create({ url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openSidePanel(): Promise<boolean> {
  if (!isExtension || !chrome.sidePanel) return false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.windowId) return false;
    await chrome.sidePanel.open({ windowId: tab.windowId });
    return true;
  } catch {
    return false;
  }
}

function fallbackPageInfo(tab: chrome.tabs.Tab | undefined): PageInfo | null {
  if (!tab?.url) return null;
  let host = "";
  try {
    host = new URL(tab.url).hostname;
  } catch {
    return null;
  }
  return {
    title: tab.title ?? "未获取到页面",
    url: tab.url,
    host,
    pageType: "unknown",
    adapter: adapterForHost(host),
    matched: false,
  };
}

function isExtensionPage(tab: chrome.tabs.Tab): boolean {
  return Boolean(tab.url?.startsWith("chrome-extension://"));
}

/**
 * 侧边栏/工作台作为普通标签打开时，active tab 可能是扩展页自身。
 * 此时回退到最近访问过的普通标签页，保证 E2E 与设计预览可用。
 */
export async function getActiveTab(): Promise<{ id: number; url: string | null } | null> {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) return null;
  try {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active?.id && !isExtensionPage(active)) {
      return { id: active.id, url: active.url ?? null };
    }

    const tabs = await chrome.tabs.query({ currentWindow: true });
    const normal = tabs
      .filter((tab) => tab.id && tab.url && !isExtensionPage(tab))
      .sort((left, right) => (right.lastAccessed ?? 0) - (left.lastAccessed ?? 0));
    const fallback = normal[0] ?? active;
    if (!fallback?.id) return null;
    return { id: fallback.id, url: fallback.url ?? null };
  } catch {
    return null;
  }
}

export async function getActivePageInfo(): Promise<PageInfo | null> {
  if (!isExtension) {
    return {
      title: "本地预览 · 职位详情",
      url: "https://jobs.bytedance.com/campus/position/7716808470288566533/detail",
      host: "jobs.bytedance.com",
      pageType: "job_detail",
      adapter: "bytedance_campus",
      matched: true,
      jobId: "7716808470288566533",
      company: "字节跳动",
    };
  }
  const active = await getActiveTab();
  if (!active?.id) return null;

  const tab = await chrome.tabs.get(active.id).catch(() => undefined);
  if (!tab) return null;

  return new Promise((resolve) => {
    chrome.tabs.sendMessage(active.id!, { type: "fitproof:page-info" }, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve(fallbackPageInfo(tab));
        return;
      }
      resolve(response as PageInfo);
    });
  });
}

export async function probeActivePage(): Promise<PageInfo | null> {
  if (!isExtension) return getActivePageInfo();
  const active = await getActiveTab();
  if (!active?.id) return null;
  const tab = await chrome.tabs.get(active.id).catch(() => undefined);

  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: active.id },
      func: () => {
        const url = new URL(window.location.href);
        const hasForm = Boolean(document.querySelector("form"));
        const scripts = Array.from(
          document.querySelectorAll('script[type="application/ld+json"]'),
        );
        const hasJobPosting = scripts.some((script) => {
          try {
            const value = JSON.parse(script.textContent ?? "");
            const items = Array.isArray(value?.["@graph"]) ? value["@graph"] : [value];
            return items.some((item) => item?.["@type"] === "JobPosting");
          } catch {
            return false;
          }
        });
        return {
          title: document.title || "未命名页面",
          url: url.href,
          host: url.hostname,
          hasForm,
          hasJobPosting,
        };
      },
    });

    const value = injection?.result;
    if (!value) return fallbackPageInfo(tab);

    const pageType = detectPageType({
      url: value.url,
      hasForm: value.hasForm,
      hasJobPosting: value.hasJobPosting,
    });

    return {
      title: value.title,
      url: value.url,
      host: value.host,
      pageType,
      adapter: adapterForHost(value.host),
      matched: pageType !== "unknown",
      jobId: extractJobId(new URL(value.url)),
    };
  } catch {
    return fallbackPageInfo(tab);
  }
}

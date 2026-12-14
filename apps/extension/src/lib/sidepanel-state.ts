import type { PageType } from "./page-context";

export { getActiveTab } from "./chrome";

export interface SidePanelTabState {
  tabId: number;
  url: string | null;
  pageType: PageType;
  activeStep: string;
  jdText: string;
  updated_at: string;
}

const PREFIX = "fitproof:sidepanel:tab:";

function sessionArea(): chrome.storage.StorageArea | null {
  try {
    return chrome.storage?.session ?? null;
  } catch {
    return null;
  }
}

export async function loadTabState(tabId: number): Promise<SidePanelTabState | null> {
  const key = `${PREFIX}${tabId}`;
  const area = sessionArea();
  if (area) {
    try {
      const result = await area.get(key);
      const value = result[key] as SidePanelTabState | undefined;
      return value ?? null;
    } catch {
      return null;
    }
  }
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as SidePanelTabState) : null;
  } catch {
    return null;
  }
}

export async function saveTabState(state: SidePanelTabState): Promise<void> {
  const key = `${PREFIX}${state.tabId}`;
  const area = sessionArea();
  if (area) {
    try {
      await area.set({ [key]: state });
      return;
    } catch {
      // 回退到 localStorage（非扩展预览或 session 不可用）。
    }
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // 存储不可用时静默失败；不影响主流程。
  }
}

export async function clearTabState(tabId: number): Promise<void> {
  const key = `${PREFIX}${tabId}`;
  const area = sessionArea();
  if (area) {
    try {
      await area.remove(key);
    } catch {
      // ignore
    }
  }
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

import type { JobPosting, RecommendationSet } from "@fitproof/contracts";
import { vault } from "./vault";

const JOBS_PREFIX = "fitproof:jobs:";
export const RECOMMENDATIONS_KEY = "match:recommendations";

export interface StoredJobs {
  adapter: string;
  jobs: JobPosting[];
  updated_at: string;
}

function localArea(): chrome.storage.StorageArea | null {
  try {
    return chrome.storage?.local ?? null;
  } catch {
    return null;
  }
}

export async function saveCollectedJobs(adapter: string, jobs: JobPosting[]): Promise<void> {
  const key = `${JOBS_PREFIX}${adapter}`;
  const value: StoredJobs = {
    adapter,
    jobs,
    updated_at: new Date().toISOString(),
  };

  const area = localArea();
  if (area) {
    await area.set({ [key]: value });
    return;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存储不可用时静默失败；采集结果仍在当前页面内存中。
  }
}

export async function loadCollectedJobs(adapter: string): Promise<StoredJobs | null> {
  const key = `${JOBS_PREFIX}${adapter}`;
  const area = localArea();
  if (area) {
    try {
      const result = await area.get(key);
      const value = result[key] as StoredJobs | undefined;
      return value && Array.isArray(value.jobs) ? value : null;
    } catch {
      return null;
    }
  }
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as StoredJobs) : null;
  } catch {
    return null;
  }
}

export async function clearCollectedJobs(adapter: string): Promise<void> {
  const key = `${JOBS_PREFIX}${adapter}`;
  const area = localArea();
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

/** 匹配结果属于敏感数据，写入加密资料库。 */
export async function saveRecommendations(set: RecommendationSet): Promise<void> {
  await vault.put(RECOMMENDATIONS_KEY, set);
}

export async function loadRecommendations(): Promise<RecommendationSet | null> {
  if (!vault.isUnlocked) return null;
  try {
    return await vault.get<RecommendationSet>(RECOMMENDATIONS_KEY);
  } catch {
    return null;
  }
}

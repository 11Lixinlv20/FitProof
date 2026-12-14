import type {
  JobDetail,
  MaterialGenerateResponse,
  TailoredResume,
} from "@fitproof/contracts";
import { vault } from "./vault";

const MATERIAL_PREFIX = "material:";
const PREVIEW_PREFIX = "fitproof:preview:";

export async function saveMaterial(
  jobId: string,
  material: MaterialGenerateResponse,
): Promise<void> {
  await vault.put(`${MATERIAL_PREFIX}${jobId}`, material);
}

export async function loadMaterial(jobId: string): Promise<MaterialGenerateResponse | null> {
  if (!vault.isUnlocked) return null;
  try {
    return await vault.get<MaterialGenerateResponse>(`${MATERIAL_PREFIX}${jobId}`);
  } catch {
    return null;
  }
}

export interface PreviewPayload {
  resume: TailoredResume;
  job: Pick<JobDetail, "title" | "company" | "location">;
  generated_at: string;
}

function sessionArea(): chrome.storage.StorageArea | null {
  try {
    return chrome.storage?.session ?? null;
  } catch {
    return null;
  }
}

export async function savePreview(payload: PreviewPayload): Promise<string> {
  const token = crypto.randomUUID();
  const key = `${PREVIEW_PREFIX}${token}`;
  const area = sessionArea();
  if (area) {
    await area.set({ [key]: payload });
    return token;
  }
  try {
    window.sessionStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // 存储不可用时预览页会提示失效。
  }
  return token;
}

export async function loadPreview(token: string): Promise<PreviewPayload | null> {
  const key = `${PREVIEW_PREFIX}${token}`;
  const area = sessionArea();
  if (area) {
    try {
      const result = await area.get(key);
      return (result[key] as PreviewPayload | undefined) ?? null;
    } catch {
      return null;
    }
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as PreviewPayload) : null;
  } catch {
    return null;
  }
}

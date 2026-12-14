import type { StructuredProfile } from "@fitproof/contracts";
import { vault } from "./vault";

const STRUCTURE_KEY = "profile:structure";

export async function saveStructuredProfile(profile: StructuredProfile): Promise<void> {
  await vault.put(STRUCTURE_KEY, profile);
}

export async function loadStructuredProfile(): Promise<StructuredProfile | null> {
  if (!vault.isUnlocked) return null;
  try {
    return await vault.get<StructuredProfile>(STRUCTURE_KEY);
  } catch {
    return null;
  }
}

export async function clearStructuredProfile(): Promise<void> {
  try {
    await vault.delete(STRUCTURE_KEY);
  } catch {
    // 锁定/不存在时忽略。
  }
}

import type { FactCandidate } from "@fitproof/contracts";
import type { ResumeDocumentMeta } from "./pdf";
import { buildProfileSummary, type ConfirmedFact, type ProfileSummary } from "./profile-summary";
import { vault } from "./vault";

export type { ConfirmedFact, ProfileContact, ProfileSummary } from "./profile-summary";
export { buildProfileSummary } from "./profile-summary";

export const PROFILE_DOCUMENT_KEY = "profile:resume-document";
export const PROFILE_CANDIDATES_KEY = "profile:candidates";
export const PROFILE_FACTS_KEY = "profile:facts";
export const PROFILE_SUMMARY_KEY = "profile:summary";

export interface ParsedCandidates {
  document_id: string;
  candidates: FactCandidate[];
  degraded: boolean;
  warnings: string[];
  parsed_at: string;
}

export async function saveDocument(document: ResumeDocumentMeta): Promise<void> {
  await vault.put(PROFILE_DOCUMENT_KEY, document);
}

export async function loadDocument(): Promise<ResumeDocumentMeta | null> {
  return vault.get<ResumeDocumentMeta>(PROFILE_DOCUMENT_KEY);
}

export async function saveCandidates(result: ParsedCandidates): Promise<void> {
  await vault.put(PROFILE_CANDIDATES_KEY, result);
}

export async function loadCandidates(): Promise<ParsedCandidates | null> {
  return vault.get<ParsedCandidates>(PROFILE_CANDIDATES_KEY);
}

export async function loadProfile(): Promise<ProfileSummary | null> {
  return vault.get<ProfileSummary>(PROFILE_SUMMARY_KEY);
}

export async function confirmCandidates(
  selectedIds: string[],
  edits: Record<string, string> = {},
): Promise<ProfileSummary> {
  const parsed = await loadCandidates();
  if (!parsed) {
    throw new Error("没有待确认的简历解析结果。");
  }

  const selected = new Set(selectedIds);
  const now = new Date().toISOString();
  const facts: ConfirmedFact[] = parsed.candidates
    .filter((candidate) => selected.has(candidate.candidate_id))
    .map((candidate) => {
      const edited = edits[candidate.candidate_id];
      const value = edited?.trim() || candidate.value;
      return {
        fact_id: candidate.candidate_id,
        category: candidate.category,
        label: candidate.label,
        value,
        quote: candidate.quote,
        block_id: candidate.block_id,
        start: candidate.start,
        end: candidate.end,
        source: edited?.trim() && edited.trim() !== candidate.value ? "user" : "resume",
        status: "confirmed" as const,
        updated_at: now,
      };
    });

  const summary = buildProfileSummary(facts, now);
  await Promise.all([
    vault.put(PROFILE_FACTS_KEY, facts),
    vault.put(PROFILE_SUMMARY_KEY, summary),
  ]);
  return summary;
}


export async function clearProfile(): Promise<void> {
  await Promise.all([
    vault.delete(PROFILE_DOCUMENT_KEY).catch(() => undefined),
    vault.delete(PROFILE_CANDIDATES_KEY).catch(() => undefined),
    vault.delete(PROFILE_FACTS_KEY).catch(() => undefined),
    vault.delete(PROFILE_SUMMARY_KEY).catch(() => undefined),
  ]);
}

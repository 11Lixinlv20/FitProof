import type { FollowUpAnswer, JdAnalyzeResponse } from "@fitproof/contracts";
import { vault } from "./vault";

const ANALYSIS_PREFIX = "match:analysis:";
const EVIDENCE_PREFIX = "match:evidence:";

export async function saveAnalysis(jobId: string, analysis: JdAnalyzeResponse): Promise<void> {
  await vault.put(`${ANALYSIS_PREFIX}${jobId}`, analysis);
}

export async function loadAnalysis(jobId: string): Promise<JdAnalyzeResponse | null> {
  if (!vault.isUnlocked) return null;
  try {
    return await vault.get<JdAnalyzeResponse>(`${ANALYSIS_PREFIX}${jobId}`);
  } catch {
    return null;
  }
}

export async function saveEvidenceAnswers(
  jobId: string,
  answers: FollowUpAnswer[],
): Promise<void> {
  await vault.put(`${EVIDENCE_PREFIX}${jobId}`, answers);
}

export async function loadEvidenceAnswers(jobId: string): Promise<FollowUpAnswer[]> {
  if (!vault.isUnlocked) return [];
  try {
    return (await vault.get<FollowUpAnswer[]>(`${EVIDENCE_PREFIX}${jobId}`)) ?? [];
  } catch {
    return [];
  }
}

import type { FourState, RequirementType } from "@fitproof/contracts";

export const APP_STAGES = [
  "draft",
  "profile_ready",
  "jobs_collected",
  "job_selected",
  "jd_parsed",
  "matched",
  "following_up",
  "evidence_confirmed",
  "material_ready",
  "form_scanned",
  "plan_approved",
  "filling",
  "review",
  "user_submitted",
] as const;

export type AppStage = (typeof APP_STAGES)[number];

export const STAGE_LABELS: Record<AppStage, string> = {
  draft: "草稿",
  profile_ready: "画像就绪",
  jobs_collected: "岗位已采集",
  job_selected: "已选岗位",
  jd_parsed: "JD 已解析",
  matched: "匹配完成",
  following_up: "追问补证",
  evidence_confirmed: "证据已确认",
  material_ready: "材料就绪",
  form_scanned: "表单已扫描",
  plan_approved: "计划已批准",
  filling: "填写中",
  review: "待复核",
  user_submitted: "本人已提交",
};

export const FOUR_STATE_LABELS: Record<FourState, string> = {
  matched: "已匹配",
  insufficient: "证据不足",
  pending: "待确认",
  not_matched: "不匹配",
};

export const FOUR_STATE_DESCRIPTIONS: Record<FourState, string> = {
  matched: "有已确认事实与原文证据，直接支撑要求。",
  insufficient: "有相关经历，但缺职责、方法、工具或结果，进入追问。",
  pending: "模型推断可能匹配，但事实尚未确认。",
  not_matched: "已确认事实与要求矛盾，或追问后仍无证据。",
};

export const REQUIREMENT_TYPE_LABELS: Record<RequirementType, string> = {
  hard: "硬性条件",
  core: "核心能力",
  preferred: "优先条件",
  inferred: "模型推断",
};

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function calculateCoverage(matched: number, total: number): number {
  if (total <= 0) return 0;
  return clampScore((matched / total) * 100);
}

export function stateTone(state: FourState): "success" | "warning" | "neutral" | "danger" {
  switch (state) {
    case "matched":
      return "success";
    case "insufficient":
      return "warning";
    case "pending":
      return "neutral";
    case "not_matched":
      return "danger";
  }
  return "neutral";
}

export function formatDate(value: number | string | Date | null | undefined): string {
  if (value == null || value === "") return "未标注";
  const date =
    typeof value === "object" && value instanceof Date
      ? value
      : new Date(value as string | number);
  if (Number.isNaN(date.getTime())) return "未标注";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatPublishTime(value: number | string | null | undefined): string {
  return formatDate(value);
}

export function formatDeadline(value: number | string | null | undefined): string {
  return value == null || value === "" ? "未标注" : formatDate(value);
}

export function isExpired(value: number | string | null | undefined, now = Date.now()): boolean {
  if (value == null || value === "") return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.getTime() < now;
}

export function scoreBand(score: number): "high" | "medium" | "low" {
  const value = clampScore(score);
  if (value >= 80) return "high";
  if (value >= 60) return "medium";
  return "low";
}

import type { FactCandidate, FactCategory, SourceBlock } from "@fitproof/contracts";

export interface QuoteRange {
  start: number;
  end: number;
}

export function locateQuote(text: string, quote: string): QuoteRange | null {
  if (!quote) return null;
  const start = text.indexOf(quote);
  if (start < 0) return null;
  return { start, end: start + quote.length };
}

export function normalizeFactValue(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function validateCandidateQuote(
  blocks: Map<string, SourceBlock>,
  candidate: FactCandidate,
): { ok: true } | { ok: false; reason: string } {
  const block = blocks.get(candidate.block_id);
  if (!block) return { ok: false, reason: `UNKNOWN_BLOCK:${candidate.block_id}` };
  if (candidate.start < 0 || candidate.end > block.text.length || candidate.start >= candidate.end) {
    return { ok: false, reason: `INVALID_RANGE:${candidate.candidate_id}` };
  }
  if (block.text.slice(candidate.start, candidate.end) !== candidate.quote) {
    return { ok: false, reason: `QUOTE_MISMATCH:${candidate.candidate_id}` };
  }
  return { ok: true };
}

export function groupCandidatesByCategory(
  candidates: FactCandidate[],
): Partial<Record<FactCategory, FactCandidate[]>> {
  const grouped: Partial<Record<FactCategory, FactCandidate[]>> = {};
  for (const candidate of candidates) {
    (grouped[candidate.category] ??= []).push(candidate);
  }
  return grouped;
}

export function countByStatus(
  candidates: FactCandidate[],
  status: FactCandidate["status"],
): number {
  return candidates.filter((candidate) => candidate.status === status).length;
}

export * from "./jobs.js";
export * from "./forms.js";

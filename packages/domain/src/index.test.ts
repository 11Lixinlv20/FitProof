import { describe, expect, it } from "vitest";
import {
  calculateCoverage,
  clampScore,
  formatDate,
  formatDeadline,
  isExpired,
  scoreBand,
  stateTone,
} from "../src/index";

describe("domain", () => {
  it("clamps scores", () => {
    expect(clampScore(-1)).toBe(0);
    expect(clampScore(101)).toBe(100);
    expect(clampScore(92.4)).toBe(92);
    expect(clampScore(Number.NaN)).toBe(0);
  });

  it("calculates coverage", () => {
    expect(calculateCoverage(2, 4)).toBe(50);
    expect(calculateCoverage(0, 0)).toBe(0);
    expect(calculateCoverage(5, 4)).toBe(100);
  });

  it("maps four states to tones", () => {
    expect(stateTone("matched")).toBe("success");
    expect(stateTone("insufficient")).toBe("warning");
    expect(stateTone("pending")).toBe("neutral");
    expect(stateTone("not_matched")).toBe("danger");
  });

  it("formats dates and missing deadlines", () => {
    expect(formatDate("2026-12-08T14:00:00+08:00")).toBe("2026-12-08");
    expect(formatDate(null)).toBe("未标注");
    expect(formatDeadline(null)).toBe("未标注");
    expect(formatDeadline(undefined)).toBe("未标注");
  });

  it("detects expired deadlines", () => {
    expect(isExpired(Date.now() - 1000)).toBe(true);
    expect(isExpired(Date.now() + 60_000)).toBe(false);
    expect(isExpired(null)).toBe(false);
  });

  it("bands scores", () => {
    expect(scoreBand(92)).toBe("high");
    expect(scoreBand(72)).toBe("medium");
    expect(scoreBand(41)).toBe("low");
  });
});

import { locateQuote, normalizeFactValue, validateCandidateQuote } from "../src/index";
import type { FactCandidate, SourceBlock } from "@fitproof/contracts";

describe("evidence quotes", () => {
  const block: SourceBlock = {
    block_id: "b1",
    page: 1,
    text: "教育背景：市场营销本科（2022–2026）",
  };
  const candidate: FactCandidate = {
    candidate_id: "c1",
    category: "education",
    label: "学历",
    value: "本科",
    quote: "市场营销本科",
    block_id: "b1",
    start: 5,
    end: 11,
    confidence: 0.9,
    source: "resume",
    status: "pending",
  };

  it("locates an exact quote", () => {
    expect(locateQuote(block.text, "市场营销本科")).toEqual({ start: 5, end: 11 });
    expect(locateQuote(block.text, "不存在")).toBeNull();
  });

  it("validates offsets and rejects mismatch", () => {
    const blocks = new Map([[block.block_id, block]]);
    expect(validateCandidateQuote(blocks, candidate)).toEqual({ ok: true });
    expect(
      validateCandidateQuote(blocks, { ...candidate, quote: "市场营销" }),
    ).toEqual({ ok: false, reason: "QUOTE_MISMATCH:c1" });
    expect(
      validateCandidateQuote(new Map(), candidate),
    ).toEqual({ ok: false, reason: "UNKNOWN_BLOCK:b1" });
  });

  it("normalizes fact values", () => {
    expect(normalizeFactValue("  产品   运营  ")).toBe("产品 运营");
  });
});

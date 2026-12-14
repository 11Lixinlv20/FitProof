import { describe, expect, it } from "vitest";
import {
  adapterForHost,
  detectByteDancePageType,
  detectPageType,
  extractJobId,
} from "./page-context";

describe("page-context", () => {
  it("detects ByteDance list and detail pages", () => {
    const list = new URL("https://jobs.bytedance.com/campus/position");
    expect(detectByteDancePageType(list)).toBe("job_list");

    const detail = new URL(
      "https://jobs.bytedance.com/campus/position/7716808470288566533/detail",
    );
    expect(detectByteDancePageType(detail)).toBe("job_detail");
    expect(extractJobId(detail)).toBe("7716808470288566533");
  });

  it("detects ByteDance application forms", () => {
    const apply = new URL(
      "https://jobs.bytedance.com/campus/position/7716808470288566533/apply",
    );
    expect(detectByteDancePageType(apply)).toBe("application_form");
  });

  it("falls back to generic detection", () => {
    expect(
      detectPageType({
        url: "https://example.com/jobs/1",
        hasForm: true,
        hasJobPosting: false,
      }),
    ).toBe("application_form");

    expect(
      detectPageType({
        url: "https://example.com/jobs/1",
        hasForm: false,
        hasJobPosting: true,
      }),
    ).toBe("job_detail");

    expect(
      detectPageType({
        url: "https://example.com/",
        hasForm: false,
        hasJobPosting: false,
      }),
    ).toBe("unknown");
  });

  it("maps adapters by host", () => {
    expect(adapterForHost("jobs.bytedance.com")).toBe("bytedance_campus");
    expect(adapterForHost("example.com")).toBe("generic");
  });
});

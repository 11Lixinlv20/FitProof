import { describe, expect, it } from "vitest";
import {
  extractJobRecords,
  isJobListApi,
  normalizeDateValue,
  parseCollectionPayload,
  parseJobCardText,
  stripHtml,
} from "./bytedance.js";

describe("job API detection", () => {
  it("matches job list APIs and ignores static assets", () => {
    expect(isJobListApi("https://jobs.bytedance.com/api/v1/search/job/posts")).toBe(true);
    expect(isJobListApi("https://jobs.bytedance.com/api/position/list")).toBe(true);
    expect(isJobListApi("https://jobs.bytedance.com/assets/app.js")).toBe(false);
    expect(isJobListApi("https://jobs.bytedance.com/static/logo.png")).toBe(false);
  });
});

describe("date normalization", () => {
  it("normalizes epoch seconds, milliseconds, ISO and short dates", () => {
    expect(normalizeDateValue(1_796_688_000)).toBe("2026-12-08");
    expect(normalizeDateValue(1_796_688_000_000)).toBe("2026-12-08");
    expect(normalizeDateValue("2026-12-08T14:00:00+08:00")).toBe("2026-12-08");
    expect(normalizeDateValue(null)).toBeNull();
    expect(normalizeDateValue("")).toBeNull();
  });

  it("strips HTML from descriptions", () => {
    expect(stripHtml("<p>负责用户增长</p><br/>与活动运营")).toBe("负责用户增长 与活动运营");
    expect(stripHtml(null)).toBeNull();
  });
});

describe("API payload normalization", () => {
  it("parses data.jobs with city_list", () => {
    const jobs = parseCollectionPayload({
      data: {
        jobs: [
          {
            job_id: "7310000000000000001",
            title: "产品运营实习生",
            city_list: [{ name: "上海" }, { name: "北京" }],
            publish_time: 1_796_688_000_000,
            deadline: "2027-01-15",
            description: "<p>负责用户增长与活动运营。</p>",
            requirements: "本科及以上学历",
          },
        ],
      },
    });

    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      job_id: "7310000000000000001",
      title: "产品运营实习生",
      company: "字节跳动",
      location: "上海 / 北京",
      publish_time: "2026-12-08",
      deadline: "2027-01-15",
      description: "负责用户增长与活动运营。",
      requirements: "本科及以上学历",
      source: "api",
    });
    expect(jobs[0]?.url).toContain("/campus/position/7310000000000000001/detail");
  });

  it("parses result.list with post fields", () => {
    const jobs = parseCollectionPayload({
      result: {
        list: [
          {
            post_id: "7310000000000000002",
            post_name: "用户运营实习生",
            city: "深圳",
            publish_time: "2026-12-04",
            end_time: "2027-01-20",
          },
        ],
      },
    });
    expect(jobs[0]).toMatchObject({
      job_id: "7310000000000000002",
      title: "用户运营实习生",
      location: "深圳",
      publish_time: "2026-12-04",
      deadline: "2027-01-20",
    });
  });

  it("parses nested job_post_list", () => {
    const records = extractJobRecords({
      data: {
        job_post_list: [
          {
            id: "7310000000000000003",
            name: "数据分析实习生",
            city_list: ["上海"],
          },
        ],
      },
    });
    expect(records).toHaveLength(1);
  });

  it("skips records without a usable id or title", () => {
    const jobs = parseCollectionPayload({
      data: {
        jobs: [
          { title: "没有 id 的岗位" },
          { job_id: "7310000000000000004" },
          { job_id: "7310000000000000005", title: "有效岗位" },
        ],
      },
    });
    expect(jobs.map((job) => job.job_id)).toEqual(["7310000000000000005"]);
  });
});

describe("DOM card fallback", () => {
  it("extracts title, city, publish and deadline from card text", () => {
    const job = parseJobCardText(
      "产品运营实习生 上海 · 12-08 发布 · 截止 2027-01-15",
      "https://jobs.bytedance.com/campus/position/7310000000000000001/detail",
      "7310000000000000001",
    );
    expect(job).toMatchObject({
      title: "产品运营实习生",
      location: "上海",
      source: "dom",
    });
    expect(job?.publish_time).toMatch(/-12-08$/);
    expect(job?.deadline).toBe("2027-01-15");
  });

  it("returns null for empty text", () => {
    expect(
      parseJobCardText("", "https://jobs.bytedance.com/campus/position/1/detail", "1"),
    ).toBeNull();
  });
});

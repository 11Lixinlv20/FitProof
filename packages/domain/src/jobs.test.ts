import { describe, expect, it } from "vitest";
import type { JobPosting } from "@fitproof/contracts";
import {
  comparePublishTimeDesc,
  dedupeJobs,
  degreeRank,
  extractDegreeRequirement,
  extractKeywords,
  passesHardFilter,
  rankRecommendations,
  scoreJob,
  type MatchProfile,
} from "./jobs.js";

const profile: MatchProfile = {
  degree: "本科",
  major: "市场营销",
  education: ["市场营销本科（2022–2026）"],
  experiences: ["校园活动运营实习，负责社群招募与渠道跟踪"],
  projects: ["校园招聘信息聚合工具，负责需求整理与数据分析"],
  skills: ["Excel 数据分析", "SQL（学习中）"],
  preferences: ["产品运营 / 用户运营，上海"],
  other: [],
};

function job(overrides: Partial<JobPosting>): JobPosting {
  return {
    job_id: "1000001",
    title: "产品运营实习生",
    company: "字节跳动",
    location: "上海",
    publish_time: "2026-12-08",
    deadline: "2027-01-15",
    url: "https://jobs.bytedance.com/campus/position/1000001/detail",
    description: "负责用户增长、活动运营与数据分析。",
    requirements: "本科及以上学历，熟练使用 Excel。",
    source: "api",
    ...overrides,
  };
}

describe("degree requirements", () => {
  it("ranks degrees", () => {
    expect(degreeRank("本科")).toBe(3);
    expect(degreeRank("硕士")).toBe(4);
    expect(degreeRank(null)).toBeNull();
  });

  it("treats 及以上 as a hard requirement", () => {
    expect(extractDegreeRequirement("本科及以上学历")?.hard).toBe(true);
    expect(extractDegreeRequirement("硕士及以上优先")?.hard).toBe(false);
    expect(extractDegreeRequirement("学历不限")).toBeNull();
  });

  it("filters jobs requiring a higher degree", () => {
    const bachelor = { ...profile, degree: "本科" };
    expect(passesHardFilter(job({ requirements: "硕士及以上学历" }), bachelor)).toBe(false);
    expect(passesHardFilter(job({ requirements: "本科及以上学历" }), bachelor)).toBe(true);
    expect(passesHardFilter(job({ requirements: "硕士优先" }), bachelor)).toBe(true);
  });

  it("does not filter when the profile has no degree evidence", () => {
    expect(passesHardFilter(job({ requirements: "硕士及以上" }), { ...profile, degree: null })).toBe(
      true,
    );
  });
});

describe("job keywords", () => {
  it("extracts Chinese and English keywords", () => {
    const keywords = extractKeywords("产品运营实习生，熟练使用 Excel 和 SQL");
    expect(keywords).toContain("产品运营");
    expect(keywords).toContain("运营");
    expect(keywords).toContain("Excel");
    expect(keywords).toContain("SQL");
  });
});

describe("job scoring", () => {
  it("scores a relevant job higher than an unrelated one", () => {
    const relevant = scoreJob(job({}), profile);
    const unrelated = scoreJob(
      job({
        title: "芯片验证工程师",
        description: "负责 SoC 验证与 FPGA 调试。",
        requirements: "微电子相关专业。",
        location: "西安",
      }),
      profile,
    );
    expect(relevant.score).toBeGreaterThan(unrelated.score);
    expect(relevant.score).toBeGreaterThanOrEqual(0);
    expect(relevant.score).toBeLessThanOrEqual(100);
  });

  it("keeps scores in 0–100 for an empty profile", () => {
    const score = scoreJob(job({}), {
      degree: null,
      major: null,
      education: [],
      experiences: [],
      projects: [],
      skills: [],
      preferences: [],
      other: [],
    });
    expect(score.score).toBeGreaterThanOrEqual(0);
    expect(score.score).toBeLessThanOrEqual(100);
    expect(score.matched_keywords).toEqual([]);
  });
});

describe("ranking", () => {
  it("sorts by score and breaks ties by publish time desc", () => {
    const jobs = [
      job({ job_id: "1", publish_time: "2026-12-01", title: "产品运营实习生" }),
      job({ job_id: "2", publish_time: "2026-12-09", title: "产品运营实习生" }),
      job({
        job_id: "3",
        publish_time: "2026-12-10",
        title: "芯片验证工程师",
        description: "SoC 验证",
        requirements: "微电子",
      }),
    ];
    const ranked = rankRecommendations(jobs, profile, 10);
    // 芯片验证属于工程职能，与画像的产品/运营职能不同，被阈值过滤。
    expect(ranked.map((item) => item.job_id)).toEqual(["2", "1"]);
  });

  it("penalizes a different role family even when the major matches", () => {
    const marketing = job({
      job_id: "marketing",
      title: "市场营销实习生",
      description: "负责品牌营销与市场推广。",
      requirements: "市场营销专业本科及以上。",
    });
    expect(scoreJob(marketing, profile).score).toBeLessThan(45);
    expect(rankRecommendations([marketing], profile)).toHaveLength(0);
  });

  it("returns no recommendations without profile evidence", () => {
    expect(
      rankRecommendations([job({})], {
        degree: null,
        major: null,
        education: [],
        experiences: [],
        projects: [],
        skills: [],
        preferences: [],
        other: [],
      }),
    ).toHaveLength(0);
  });

  it("applies the hard filter before ranking", () => {
    const jobs = [
      job({ job_id: "1", requirements: "硕士及以上学历" }),
      job({ job_id: "2", requirements: "本科及以上学历" }),
    ];
    const ranked = rankRecommendations(jobs, profile, 10);
    expect(ranked.map((item) => item.job_id)).toEqual(["2"]);
  });

  it("limits to Top 10", () => {
    const jobs = Array.from({ length: 30 }, (_, index) =>
      job({ job_id: String(1000 + index), title: "产品运营实习生" }),
    );
    expect(rankRecommendations(jobs, profile, 10)).toHaveLength(10);
  });

  it("compares missing publish times last", () => {
    expect(comparePublishTimeDesc("2026-12-01", null)).toBeLessThan(0);
    expect(comparePublishTimeDesc(null, null)).toBe(0);
  });
});

describe("dedupe", () => {
  it("merges API and DOM records by job id", () => {
    const api = job({ job_id: "42", source: "api", description: "完整 JD 描述" });
    const dom = job({ job_id: "42", source: "dom", description: null });
    const [merged] = dedupeJobs([api, dom]);
    expect(merged.description).toBe("完整 JD 描述");
    expect(merged.source).toBe("api");
  });

  it("keeps the last non-empty location and dates", () => {
    const first = job({ job_id: "7", location: null, source: "dom" });
    const second = job({ job_id: "7", location: "深圳", source: "api" });
    const [merged] = dedupeJobs([first, second]);
    expect(merged.location).toBe("深圳");
  });
});

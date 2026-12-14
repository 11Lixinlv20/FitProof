import { describe, expect, it } from "vitest";
import type { FormFillPlan, FormMatchResponse, StructuredProfile } from "@fitproof/contracts";
import type { ProfileSummary } from "./profile";
import { buildMatchSources } from "./form-sources";
import { applyFormMatches } from "./form-match";

const profile = {
  name: "林禾",
  degree: "本科",
  major: "市场营销",
  school: "示例大学",
  graduation_year: "2026",
  contact: {
    phone: "13800000000",
    email: "linhe@example.com",
    idNumber: "310000200001011234",
    address: "上海",
    politicalStatus: "中共党员",
  },
  education: ["市场营销本科（2022–2026）"],
  experiences: ["校园活动运营实习"],
  projects: [],
  skills: ["Excel"],
  preferences: ["产品运营，上海"],
  other: [],
  facts: [
    {
      fact_id: "f1",
      category: "education",
      label: "所在学院",
      value: "信息学院",
      quote: "信息学院",
      block_id: "b1",
      start: 0,
      end: 4,
      source: "resume",
      status: "confirmed",
      updated_at: new Date().toISOString(),
    },
    {
      fact_id: "f2",
      category: "education",
      label: "教育经历",
      value: "厦门大学 市场营销 本科 2022.09-2026.06",
      quote: "厦门大学 市场营销 本科 2022.09-2026.06",
      block_id: "b1",
      start: 0,
      end: 10,
      source: "resume",
      status: "confirmed",
      updated_at: new Date().toISOString(),
    },
  ],
  updated_at: new Date().toISOString(),
} as ProfileSummary;

const structure: StructuredProfile = {
  education: [
    {
      entry_id: "edu-1",
      school: "厦门大学",
      degree: "本科",
      major: "市场营销",
      college: "信息学院",
      lab: "智能实验室",
      field: "自然语言处理",
      mentor: "张老师",
      start: "2022-09",
      end: "2026-06",
      summary: "市场营销本科",
      evidence_ids: ["f1"],
    },
  ],
  experiences: [
    {
      entry_id: "exp-1",
      kind: "project",
      organization: "校园增长项目",
      title: "负责人",
      department: null,
      location: null,
      start: "2024-03",
      end: "2024-12",
      description: "设计裂变活动并分析转化",
      link: "https://example.com/project",
      evidence_ids: ["f1"],
    },
  ],
  degraded: false,
  mode: "ai",
  warnings: [],
  generated_at: new Date().toISOString(),
};

const plan: FormFillPlan = {
  job_id: null,
  fields: [
    {
      field_id: "f-college",
      label: "学院",
      value: null,
      source: "manual",
      confidence: 0,
      status: "manual",
      reason: "画像中没有该字段",
    },
    {
      field_id: "f-school",
      label: "学校名称",
      value: "厦门大学",
      source: "profile",
      confidence: 0.95,
      status: "fill",
    },
  ],
  generated_at: new Date().toISOString(),
};

describe("form match sources", () => {
  it("builds education/project sources without contact fields", () => {
    const sources = buildMatchSources(profile, structure, null);
    const education = sources.find((source) => source.source_id === "edu:edu-1");
    const project = sources.find((source) => source.source_id === "exp:exp-1");
    const fact = sources.find((source) => source.source_id === "fact:f2");

    expect(fact?.values).toMatchObject({
      date_range: "2022-09 ~ 2026-06",
      start: "2022-09",
      end: "2026-06",
    });

    expect(education?.values).toMatchObject({
      college: "信息学院",
      lab: "智能实验室",
      mentor: "张老师",
      date_range: "2022-09 ~ 2026-06",
    });
    expect(project?.values).toMatchObject({
      project_name: "校园增长项目",
      description: "设计裂变活动并分析转化",
      link: "https://example.com/project",
    });

    const serialized = JSON.stringify(sources);
    expect(serialized).not.toContain("13800000000");
    expect(serialized).not.toContain("linhe@example.com");
    expect(serialized).not.toContain("310000200001011234");
  });
});

describe("applyFormMatches", () => {
  it("fills manual fields and keeps deterministic values", () => {
    const sources = buildMatchSources(profile, structure, null);
    const result: FormMatchResponse = {
      matches: [
        {
          field_id: "f-college",
          value: "信息学院",
          source_id: "edu:edu-1",
          source_ids: ["edu:edu-1"],
          optimized: false,
          confidence: 0.96,
          status: "fill",
          reason: "教育经历 1 的学院",
        },
        {
          field_id: "f-school",
          value: "模型改的学校",
          source_id: "edu:edu-1",
          source_ids: ["edu:edu-1"],
          optimized: false,
          confidence: 0.99,
          status: "fill",
          reason: "不应覆盖",
        },
      ],
      degraded: false,
      mode: "ai",
      warnings: [],
      generated_at: new Date().toISOString(),
    };

    const merged = applyFormMatches(plan, result, sources);
    expect(merged.fields[0]).toMatchObject({
      value: "信息学院",
      status: "fill",
      source: "profile",
    });
    expect(merged.fields[0]!.reason).toContain("教育经历");
    expect(merged.fields[1]!.value).toBe("厦门大学");
  });

  it("lets optimized subjective descriptions override, but keeps user edits", () => {
    const optimizedPlan: FormFillPlan = {
      job_id: null,
      fields: [
        {
          field_id: "f-desc",
          label: "科研经历描述",
          value: "原文描述",
          source: "profile",
          confidence: 0.9,
          status: "fill",
        },
        {
          field_id: "f-desc2",
          label: "项目描述",
          value: "用户改过的内容",
          source: "user",
          confidence: 0.9,
          status: "review",
        },
      ],
      generated_at: new Date().toISOString(),
    };
    const sources = buildMatchSources(profile, structure, null);
    const result: FormMatchResponse = {
      matches: [
        {
          field_id: "f-desc",
          value: "优化后的科研描述",
          source_id: "exp:exp-1",
          source_ids: ["exp:exp-1"],
          optimized: true,
          confidence: 0.9,
          status: "review",
          reason: "按 JD 优化",
        },
        {
          field_id: "f-desc2",
          value: "模型改写",
          source_id: "exp:exp-1",
          source_ids: ["exp:exp-1"],
          optimized: true,
          confidence: 0.9,
          status: "review",
          reason: "按 JD 优化",
        },
      ],
      degraded: false,
      mode: "ai",
      warnings: [],
      generated_at: new Date().toISOString(),
    };

    const merged = applyFormMatches(optimizedPlan, result, sources);
    expect(merged.fields[0]).toMatchObject({
      value: "优化后的科研描述",
      status: "review",
      optimized: true,
    });
    expect(merged.fields[1]!.value).toBe("用户改过的内容");
    expect(merged.fields[1]!.optimized).not.toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { FormField } from "@fitproof/contracts";
import {
  buildFillItems,
  buildFormFillPlan,
  summarizePlan,
  type FormMaterial,
  type FormProfile,
} from "./forms.js";

const profile: FormProfile = {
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
  experiences: ["校园活动运营实习，负责社群招募"],
  projects: [],
  skills: ["Excel 数据分析"],
  preferences: ["产品运营 / 用户运营，上海"],
  other: [],
};

const material: FormMaterial = {
  open_questions: [
    { question: "请做一次自我介绍。", answer: "市场营销本科，有活动运营实习。", evidence_ids: [] },
  ],
};

function field(overrides: Partial<FormField>): FormField {
  return {
    field_id: "f1",
    label: "姓名",
    name: "name",
    type: "text",
    required: true,
    options: [],
    value: null,
    selector: "#name",
    control: "native",
    placeholder: null,
    ...overrides,
  };
}

describe("form field mapping", () => {
  it("maps basic profile fields", () => {
    const plan = buildFormFillPlan(
      [
        field({ field_id: "name", label: "姓名", selector: "#name" }),
        field({ field_id: "phone", label: "手机号", name: "phone", selector: "#phone" }),
        field({ field_id: "email", label: "邮箱", name: "email", selector: "#email" }),
      ],
      profile,
      material,
      "job-1",
    );

    expect(plan.job_id).toBe("job-1");
    expect(plan.fields.map((item) => item.value)).toEqual([
      "林禾",
      "13800000000",
      "linhe@example.com",
    ]);
    expect(plan.fields.every((item) => item.status === "fill")).toBe(true);
  });

  it("matches select options and flags mismatches for review", () => {
    const plan = buildFormFillPlan(
      [
        field({
          field_id: "degree",
          label: "最高学历",
          type: "select",
          options: ["本科", "硕士", "博士"],
          selector: "#degree",
        }),
        field({
          field_id: "degree2",
          label: "最高学历",
          type: "select",
          options: ["硕士", "博士"],
          selector: "#degree2",
        }),
      ],
      profile,
      material,
      null,
    );

    expect(plan.fields[0]).toMatchObject({ value: "本科", status: "fill" });
    expect(plan.fields[1].status).toBe("review");
    expect(plan.fields[1].reason).toContain("选项");
  });

  it("marks sensitive and unsupported controls as review/manual", () => {
    const plan = buildFormFillPlan(
      [
        field({ field_id: "political", label: "政治面貌", type: "select", options: ["中共党员", "群众"] }),
        field({ field_id: "file", label: "上传简历", type: "file" }),
        field({ field_id: "custom", label: "意向城市", control: "custom", type: "unknown" }),
        field({ field_id: "unknown", label: "验证码" }),
      ],
      profile,
      material,
      null,
    );

    expect(plan.fields[0].status).toBe("review");
    expect(plan.fields[1].status).toBe("manual");
    expect(plan.fields[2].status).toBe("manual");
    expect(plan.fields[3].status).toBe("manual");
  });

  it("maps open questions from material", () => {
    const plan = buildFormFillPlan(
      [field({ field_id: "intro", label: "自我介绍", type: "textarea" })],
      profile,
      material,
      null,
    );

    expect(plan.fields[0]).toMatchObject({
      value: "市场营销本科，有活动运营实习。",
      source: "material",
      status: "review",
    });
  });

  it("builds fill items only for approved native fields with values", () => {
    const fields = [
      field({ field_id: "name", label: "姓名", selector: "#name" }),
      field({ field_id: "intro", label: "自我介绍", type: "textarea", selector: "#intro" }),
      field({ field_id: "file", label: "上传简历", type: "file", selector: "#file" }),
    ];
    const plan = buildFormFillPlan(fields, profile, material, null);
    const items = buildFillItems(plan, fields, new Set(["name", "intro", "file"]));

    expect(items.map((item) => item.field_id)).toEqual(["name", "intro"]);
    expect(items[0].selector).toBe("#name");
  });

  it("maps Formily labels used by the ByteDance application form", () => {
    const plan = buildFormFillPlan(
      [
        field({ field_id: "id", label: "个人证件", name: "identification" }),
        field({ field_id: "city", label: "意向城市", control: "custom", type: "unknown" }),
        field({ field_id: "school", label: "学校名称", name: "school" }),
        field({ field_id: "major", label: "专业", name: "field_of_study" }),
      ],
      profile,
      material,
      null,
    );

    expect(plan.fields[0]).toMatchObject({
      value: profile.contact.idNumber,
      status: "review",
    });
    expect(plan.fields[1].value).toContain("产品运营");
    expect(plan.fields[2]).toMatchObject({ value: "示例大学", status: "fill" });
    expect(plan.fields[3]).toMatchObject({ value: "市场营销", status: "fill" });
  });

  it("maps custom selects from profile values and keeps dates manual", () => {
    const plan = buildFormFillPlan(
      [
        field({
          field_id: "degree",
          label: "学历",
          type: "select",
          control: "custom",
          options: [],
        }),
        field({
          field_id: "city",
          label: "意向城市",
          type: "select",
          control: "custom",
          options: [],
        }),
        field({
          field_id: "date",
          label: "起止时间",
          type: "date",
          control: "custom",
        }),
      ],
      profile,
      material,
      null,
    );

    expect(plan.fields[0]).toMatchObject({ value: "本科", status: "fill" });
    expect(plan.fields[0].reason).toContain("页面实际选项");
    expect(plan.fields[1].value).toContain("产品运营");
    expect(plan.fields[2]).toMatchObject({ status: "manual" });
    expect(plan.fields[2].reason).toContain("日期");
  });

  it("falls back to confirmed facts for labels without a rule", () => {
    const plan = buildFormFillPlan(
      [
        field({ field_id: "college", label: "学院" }),
        field({ field_id: "mentor", label: "导师" }),
        field({ field_id: "unknown", label: "期望薪资" }),
      ],
      {
        ...profile,
        facts: [
          { label: "所在学院", value: "信息学院", category: "education" },
          { label: "导师姓名", value: "张老师", category: "education" },
        ],
      },
      material,
      null,
    );

    expect(plan.fields[0]).toMatchObject({
      value: "信息学院",
      status: "review",
      source: "profile",
    });
    expect(plan.fields[0].reason).toContain("已确认事实");
    expect(plan.fields[1]).toMatchObject({ value: "张老师", status: "review" });
    expect(plan.fields[2].status).toBe("manual");
  });

  it("maps structured education and experience block profiles", () => {
    const education = buildFormFillPlan(
      [
        field({ field_id: "range", label: "起止时间", type: "date", control: "custom" }),
        field({ field_id: "college", label: "学院" }),
        field({ field_id: "lab", label: "实验室" }),
        field({ field_id: "field", label: "领域方向" }),
        field({ field_id: "mentor", label: "导师" }),
      ],
      {
        ...profile,
        block_kind: "education",
        college: "商学院",
        lab: "智能实验室",
        field: "自然语言处理",
        mentor: "张老师",
        start: "2022-09",
        end: "2026-06",
      },
      material,
      null,
    );

    expect(education.fields[0]).toMatchObject({
      value: "2022-09 ~ 2026-06",
      status: "review",
    });
    expect(education.fields.slice(1).map((item) => item.value)).toEqual([
      "商学院",
      "智能实验室",
      "自然语言处理",
      "张老师",
    ]);

    const experience = buildFormFillPlan(
      [
        field({ field_id: "company", label: "公司名称" }),
        field({ field_id: "title", label: "岗位名称" }),
        field({ field_id: "department", label: "部门" }),
        field({ field_id: "location", label: "工作地点" }),
        field({ field_id: "desc", label: "工作描述", type: "textarea" }),
      ],
      {
        ...profile,
        block_kind: "experience",
        organization: "示例科技",
        title: "产品运营实习生",
        department: "增长部",
        location: "上海",
        description: "负责社群招募与渠道跟踪",
        start: "2025-06",
        end: "2025-09",
      },
      material,
      null,
    );

    expect(experience.fields.map((item) => item.value)).toEqual([
      "示例科技",
      "产品运营实习生",
      "增长部",
      "上海",
      "负责社群招募与渠道跟踪",
    ]);
  });

  it("summarizes plan counts", () => {
    const plan = buildFormFillPlan(
      [
        field({ field_id: "name", label: "姓名" }),
        field({ field_id: "political", label: "政治面貌", type: "select", options: ["中共党员"] }),
        field({ field_id: "file", label: "上传简历", type: "file" }),
      ],
      profile,
      material,
      null,
    );
    expect(summarizePlan(plan)).toEqual({ total: 3, fill: 1, review: 1, manual: 1 });
  });
});

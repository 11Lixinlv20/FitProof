import { describe, expect, it } from "vitest";
import { buildProfileSummary, type ConfirmedFact } from "./profile-summary";

function fact(
  id: string,
  category: ConfirmedFact["category"],
  label: string,
  value: string,
  quote = value,
): ConfirmedFact {
  return {
    fact_id: id,
    category,
    label,
    value,
    quote,
    block_id: "b1",
    start: 0,
    end: quote.length,
    source: "resume",
    status: "confirmed",
    updated_at: "2026-12-11T00:00:00.000Z",
  };
}

describe("buildProfileSummary", () => {
  it("aggregates split education, skills and contact fields", () => {
    const summary = buildProfileSummary(
      [
        fact("1", "basic", "姓名", "林禾"),
        fact("2", "basic", "电话", "13800000000"),
        fact("3", "basic", "邮箱", "linhe@example.com"),
        fact("4", "basic", "身份证号", "310000000000000000"),
        fact("5", "basic", "住址", "上海市徐汇区"),
        fact("6", "basic", "政治面貌", "中共党员"),
        fact("7", "education", "专业学历", "市场营销本科"),
        fact("8", "education", "就读时间", "2022–2026"),
        fact("9", "education", "学校", "XX大学"),
        fact("10", "experience", "实习岗位", "校园活动运营实习"),
        fact("11", "project", "项目名称", "校园用户增长活动"),
        fact("12", "skill", "数据分析技能", "Excel 数据分析"),
        fact("13", "skill", "数据库技能", "SQL（学习中）"),
        fact("14", "preference", "求职城市", "上海"),
        fact("15", "other", "论文题目", "用户增长实验"),
      ],
      "2026-12-11T00:00:00.000Z",
    );

    expect(summary).toMatchObject({
      name: "林禾",
      degree: "本科",
      major: "市场营销",
      school: "XX大学",
      graduation_year: "2026",
      education: ["市场营销本科", "2022–2026", "XX大学"],
      skills: ["Excel 数据分析", "SQL（学习中）"],
      experiences: ["校园活动运营实习"],
      projects: ["校园用户增长活动"],
      preferences: ["上海"],
      other: ["用户增长实验"],
    });
    expect(summary.contact).toEqual({
      phone: "13800000000",
      email: "linhe@example.com",
      idNumber: "310000000000000000",
      address: "上海市徐汇区",
      politicalStatus: "中共党员",
    });
  });
});

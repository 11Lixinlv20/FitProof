import { loadEnvFile } from "node:process";

// 合成数据，不含真实简历 PII；只输出数量/字段名，便于验收。
loadEnvFile(new URL("../.env", import.meta.url));

const { structureProfile } = await import("../src/structure.js");

const facts = [
  {
    fact_id: "f1",
    category: "education" as const,
    label: "教育经历",
    value: "示例大学 市场营销 本科 2022.09-2026.06 商学院",
    quote: "示例大学 市场营销 本科 2022.09-2026.06 商学院",
  },
  {
    fact_id: "f2",
    category: "education" as const,
    label: "教育经历",
    value: "示例理工大学 计算机科学与技术 硕士 2026.09-2029.06 智能实验室 方向 自然语言处理 导师 张老师",
    quote: "示例理工大学 计算机科学与技术 硕士 2026.09-2029.06",
  },
  {
    fact_id: "f3",
    category: "experience" as const,
    label: "实习经历",
    value: "示例科技 产品运营实习生 2025.06-2025.09 负责社群招募与渠道跟踪",
    quote: "示例科技 产品运营实习生 2025.06-2025.09",
  },
  {
    fact_id: "f4",
    category: "project" as const,
    label: "项目经历",
    value: "校园增长项目 负责人 2024.03-2024.12 设计裂变活动",
    quote: "校园增长项目 负责人 2024.03-2024.12",
  },
];

const started = Date.now();
const result = await structureProfile({ facts });
console.log(
  JSON.stringify(
    {
      mode: result.mode,
      degraded: result.degraded,
      warnings: result.warnings,
      education: result.education.map((entry) => ({
        school: entry.school,
        degree: entry.degree,
        major: entry.major,
        college: entry.college,
        lab: entry.lab,
        field: entry.field,
        mentor: entry.mentor,
        start: entry.start,
        end: entry.end,
        evidence: entry.evidence_ids.length,
      })),
      experiences: result.experiences.map((entry) => ({
        kind: entry.kind,
        organization: entry.organization,
        title: entry.title,
        start: entry.start,
        end: entry.end,
        evidence: entry.evidence_ids.length,
      })),
      seconds: Math.round((Date.now() - started) / 1000),
    },
    null,
    2,
  ),
);

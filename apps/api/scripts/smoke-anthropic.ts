import { loadEnvFile } from "node:process";
import { parseResume } from "../src/profile.js";

try {
  loadEnvFile(new URL("../.env", import.meta.url));
} catch {
  console.warn("No .env found; mock provider will be used.");
}

const blocks = [
  {
    block_id: "smoke-resume",
    page: 1,
    text: [
      "姓名：林禾",
      "教育背景",
      "市场营销本科（2022–2026）· XX大学",
      "实习经历",
      "校园活动运营实习 · 2025.06–2025.09",
      "负责两个校园社群的活动招募，跟进报名名单；用 Excel 透视表按来源汇总报名人数，活动报名从 420 人提升到 610 人。",
      "项目经历",
      "校园用户增长活动：负责社群招募与渠道跟踪。",
      "技能",
      "Excel 数据分析、SQL（学习中）",
      "求职意向",
      "产品运营 / 用户运营 · 上海",
    ].join("\n"),
  },
];

const startedAt = Date.now();
const result = await parseResume("smoke-document", blocks);
console.log(
  JSON.stringify(
    {
      elapsed_ms: Date.now() - startedAt,
      degraded: result.degraded,
      warnings: result.warnings,
      candidate_count: result.candidates.length,
      candidates: result.candidates.map((candidate) => ({
        category: candidate.category,
        label: candidate.label,
        value: candidate.value,
        quote: candidate.quote,
      })),
    },
    null,
    2,
  ),
);

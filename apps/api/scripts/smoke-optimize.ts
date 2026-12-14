import { loadEnvFile } from "node:process";

loadEnvFile(new URL("../.env", import.meta.url));

const { matchFormFields } = await import("../src/match.js");

const request = {
  optimize: true,
  job: {
    title: "产品运营实习生",
    description: "负责用户增长、社群运营与数据分析。",
    requirements: "有社群运营经验；会数据分析者优先。",
  },
  fields: [
    {
      field_id: "f-desc",
      label: "实习经历描述",
      name: "desc",
      tag: "textarea",
      type: "textarea",
      control: "native" as const,
      required: false,
      placeholder: null,
      label_candidates: ["实习经历描述"],
      nearby_text: ["实习经历"],
      section_hint: "实习经历",
      options: [],
      needs_semantic: false,
    },
    {
      field_id: "f-company",
      label: "公司名称",
      name: "company",
      tag: "input",
      type: "text",
      control: "native" as const,
      required: true,
      placeholder: null,
      label_candidates: ["公司名称"],
      nearby_text: ["实习经历"],
      section_hint: "实习经历",
      options: [],
      needs_semantic: false,
    },
  ],
  sources: [
    {
      source_id: "exp:exp-1",
      kind: "experience" as const,
      label: "示例科技 · 产品运营实习生",
      values: {
        organization: "示例科技",
        company: "示例科技",
        title: "产品运营实习生",
        description: "负责社群招募，跟踪渠道数据，配合活动执行。",
        date_range: "2025-06 ~ 2025-09",
      },
      text: "负责社群招募，跟踪渠道数据，配合活动执行。",
    },
  ],
};

const started = Date.now();
const result = await matchFormFields(request);
console.log(
  JSON.stringify(
    {
      mode: result.mode,
      degraded: result.degraded,
      warnings: result.warnings,
      matches: result.matches,
      seconds: Math.round((Date.now() - started) / 1000),
    },
    null,
    2,
  ),
);

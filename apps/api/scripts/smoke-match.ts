import { loadEnvFile } from "node:process";

loadEnvFile(new URL("../.env", import.meta.url));

const { matchFormFields } = await import("../src/match.js");

const request = {
  fields: [
    {
      field_id: "f-college",
      label: "学院",
      name: "college",
      tag: "input",
      type: "text",
      control: "native" as const,
      required: true,
      placeholder: null,
      label_candidates: ["学院"],
      nearby_text: ["教育经历"],
      section_hint: "教育经历",
      options: [],
      needs_semantic: false,
    },
    {
      field_id: "f-date",
      label: "起止时间",
      name: "start_end_time",
      tag: "input",
      type: "date",
      control: "custom" as const,
      required: true,
      placeholder: null,
      label_candidates: ["起止时间"],
      nearby_text: ["教育经历"],
      section_hint: "教育经历",
      options: [],
      needs_semantic: false,
    },
    {
      field_id: "f-research",
      label: "科研经历描述",
      name: "desc",
      tag: "textarea",
      type: "textarea",
      control: "native" as const,
      required: false,
      placeholder: null,
      label_candidates: ["科研经历描述"],
      nearby_text: ["项目经历"],
      section_hint: "项目经历",
      options: [],
      needs_semantic: false,
    },
  ],
  sources: [
    {
      source_id: "edu:edu-1",
      kind: "education" as const,
      label: "厦门大学 · 本科",
      values: {
        school: "厦门大学",
        degree: "本科",
        college: "信息学院",
        mentor: "张老师",
        start: "2022-09",
        end: "2026-06",
        date_range: "2022-09 ~ 2026-06",
      },
      text: null,
    },
    {
      source_id: "fact:f3",
      kind: "fact" as const,
      label: "科研论文",
      values: {
        label: "科研论文",
        value: "提出了一种新的图神经网络推荐方法，发表于某会议。",
      },
      text: "提出了一种新的图神经网络推荐方法，发表于某会议。",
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

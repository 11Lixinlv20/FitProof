import { loadEnvFile } from "node:process";

// 合成字段描述，不含真实填写值；只输出识别结果。
loadEnvFile(new URL("../.env", import.meta.url));

const { understandForm } = await import("../src/understand.js");

const request = {
  url: "https://example.com/apply",
  title: "示例网申表单",
  fields: [
    {
      field_id: "f1",
      label: null,
      name: "input-1",
      tag: "input",
      type: "text",
      control: "native" as const,
      required: true,
      placeholder: "请输入姓名",
      label_candidates: ["姓名", "请输入姓名"],
      nearby_text: ["基本信息"],
      section_hint: "基本信息",
      options: [],
      needs_semantic: true,
    },
    {
      field_id: "f2",
      label: null,
      name: "input-2",
      tag: "input",
      type: "text",
      control: "native" as const,
      required: true,
      placeholder: "请输入手机号码",
      label_candidates: ["手机号码", "请输入手机号码"],
      nearby_text: ["基本信息"],
      section_hint: "基本信息",
      options: [],
      needs_semantic: true,
    },
    {
      field_id: "f3",
      label: null,
      name: "input-3",
      tag: "input",
      type: "text",
      control: "custom" as const,
      required: true,
      placeholder: null,
      label_candidates: ["学校名称"],
      nearby_text: ["教育经历", "起止时间", "学历类型"],
      section_hint: "教育经历",
      options: [],
      needs_semantic: true,
    },
  ],
};

const started = Date.now();
const result = await understandForm(request);
console.log(
  JSON.stringify(
    {
      mode: result.mode,
      degraded: result.degraded,
      warnings: result.warnings,
      sections: result.sections,
      fields: result.fields,
      seconds: Math.round((Date.now() - started) / 1000),
    },
    null,
    2,
  ),
);

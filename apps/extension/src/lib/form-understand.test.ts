import { describe, expect, it } from "vitest";
import type { FormField, FormScanResponse, FormUnderstandResponse } from "@fitproof/contracts";
import { applyFormUnderstanding } from "./form-understand.js";

function field(overrides: Partial<FormField>): FormField {
  return {
    field_id: "f1",
    label: "姓名",
    name: "name",
    type: "text",
    required: false,
    options: [],
    value: null,
    selector: "#name",
    control: "native",
    placeholder: null,
    ...overrides,
  };
}

function scan(fields: FormField[]): FormScanResponse {
  return {
    fields,
    sections: [
      {
        section_id: "s1",
        kind: "basic",
        title: "基本信息",
        blocks: [{ block_id: "b1", label: "全部字段", group: "", fields }],
        add_actions: [
          { action_id: "a1", label: "添加 · 教育经历", selector: "#add" },
        ],
      },
    ],
    add_actions: [],
    url: "https://example.com/form",
    title: "表单",
    warnings: [],
  };
}

function result(overrides: Partial<FormUnderstandResponse>): FormUnderstandResponse {
  return {
    sections: [],
    fields: [],
    degraded: false,
    mode: "ai",
    warnings: [],
    generated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("applyFormUnderstanding", () => {
  it("replaces weak labels and keeps strong local labels", () => {
    const merged = applyFormUnderstanding(
      scan([
        field({ field_id: "name", label: "姓名" }),
        field({ field_id: "college", label: "未命名字段（123）", name: "123" }),
      ]),
      result({
        fields: [
          {
            field_id: "name",
            label: "模型改的名字",
            kind: "name",
            fillable: true,
            confidence: 0.95,
          },
          {
            field_id: "college",
            label: "学院",
            kind: "college",
            fillable: true,
            confidence: 0.9,
          },
        ],
      }),
    );

    expect(merged.fields[0]!.label).toBe("姓名");
    expect(merged.fields[1]!.label).toBe("学院");
  });

  it("does not override a good local label with a low-confidence result", () => {
    const merged = applyFormUnderstanding(
      scan([field({ field_id: "name", label: "姓名" })]),
      result({
        fields: [
          {
            field_id: "name",
            label: "全名",
            kind: "name",
            fillable: true,
            confidence: 0.4,
          },
        ],
      }),
    );
    expect(merged.fields[0]!.label).toBe("姓名");
  });

  it("rebuilds sections from model output when local sections are weak", () => {
    const local = scan([field({ field_id: "name", label: "姓名" })]);
    const merged = applyFormUnderstanding(
      { ...local, sections: [] },
      result({
        sections: [
          { title: "基本信息", kind: "basic", field_ids: ["name"] },
        ],
      }),
    );

    expect(merged.sections[0]!.title).toBe("基本信息");
    expect(merged.sections[0]!.blocks[0]!.fields[0]!.field_id).toBe("name");
  });

  it("keeps strong local sections and only merges labels", () => {
    const local = scan([field({ field_id: "name", label: "姓名" })]);
    const merged = applyFormUnderstanding(
      local,
      result({
        sections: [
          { title: "教育经历", kind: "education", field_ids: ["name"] },
        ],
      }),
    );

    expect(merged.sections[0]!.title).toBe("基本信息");
    expect(merged.sections[0]!.add_actions[0]!.label).toBe("添加 · 教育经历");
  });
});

import type {
  FormField,
  FormScanResponse,
  FormSection,
  FormUnderstandResponse,
} from "@fitproof/contracts";

const PROMPT_LABEL = /^(请输入|请选择|请填写|请上传|搜索|输入)/;

function weakLabel(label: string): boolean {
  return (
    label.startsWith("未命名字段") ||
    /(?:^|\s)字段\s*\d+$/.test(label) ||
    label.startsWith("表单字段")
  );
}

function usableLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const text = label.replace(/\s+/g, " ").trim();
  if (!text || text.length > 200 || PROMPT_LABEL.test(text)) return null;
  if (/^(?:字段(?:\s*\d+)?|未命名字段|表单字段)$/.test(text)) return null;
  return text;
}

/**
 * 把模型识别结果合并回本地扫描结果：
 * - 本地已有明确标签（data-*、label[for]）时不覆盖；
 * - 只补「未命名字段 / 字段 N」或高置信度结果；
 * - 模型给出分区时按分区重建，同时保留本地的「添加」按钮。
 */
export function applyFormUnderstanding(
  scan: FormScanResponse,
  result: FormUnderstandResponse,
): FormScanResponse {
  const understood = new Map(result.fields.map((field) => [field.field_id, field]));

  const fields = scan.fields.map((field) => {
    const item = understood.get(field.field_id);
    const label = usableLabel(item?.label);
    if (!item || !label || !weakLabel(field.label)) return field;
    return { ...field, label };
  });

  let sections: FormSection[] = scan.sections;
  // 本地已经识别出明确分区（如字节的重复卡片）时，只借用模型标签，
  // 不重建分区，避免把两段教育合并。
  const strongLocalSections = scan.sections.some(
    (section) =>
      section.kind !== "other" &&
      section.blocks.some((block) => block.fields.length > 0),
  );
  if (result.sections.length > 0 && !strongLocalSections) {
    const byId = new Map(fields.map((field) => [field.field_id, field]));
    const used = new Set<string>();

    const rebuilt: FormSection[] = result.sections
      .map((section, index) => {
        const blockFields = section.field_ids
          .map((id) => byId.get(id))
          .filter((field): field is FormField => Boolean(field));
        blockFields.forEach((field) => used.add(field.field_id));
        const local =
          scan.sections.find((item) => item.title === section.title) ??
          scan.sections.find((item) => item.kind === section.kind);
        return {
          section_id: `ai-section-${index + 1}`,
          kind: section.kind,
          title: section.title,
          blocks:
            blockFields.length > 0
              ? [
                  {
                    block_id: `ai-block-${index + 1}`,
                    label: "识别字段",
                    group: "",
                    fields: blockFields,
                  },
                ]
              : [],
          add_actions: local?.add_actions ?? [],
        } satisfies FormSection;
      })
      .filter((section) => section.blocks.length > 0);

    const rest = fields.filter((field) => !used.has(field.field_id));
    if (rest.length > 0) {
      rebuilt.push({
        section_id: `ai-section-${rebuilt.length + 1}`,
        kind: "other",
        title: "其他字段",
        blocks: [
          {
            block_id: "ai-block-other",
            label: "未归入分区的字段",
            group: "",
            fields: rest,
          },
        ],
        add_actions: [],
      });
    }

    if (rebuilt.length > 0) sections = rebuilt;
  }

  return { ...scan, fields, sections };
}

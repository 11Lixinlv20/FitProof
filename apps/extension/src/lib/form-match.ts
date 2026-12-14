import type {
  FormFillPlan,
  FormMatchResponse,
  FormMatchSource,
  FieldMapping,
  FormFieldDescriptor,
} from "@fitproof/contracts";

const FACTUAL_PATTERN =
  /姓名|手机|电话|邮箱|证件|身份证|学校|学历|学位|专业|学院|公司|单位|职位|岗位|职务|部门|日期|时间|起止|开始|结束|地点|城市|导师|实验室/;

const SUBJECTIVE_PATTERN =
  /描述|职责|内容|经历|项目|科研|论文|成果|自我介绍|为什么|规划|开放题|自荐|工作内容|研究/;

/** 与服务端一致的主观字段判断；用于只把主观描述送去优化。 */
export function isSubjectiveFormField(field: FormFieldDescriptor): boolean {
  if (field.options.length > 0) return false;
  const primary = (field.label ?? field.label_candidates[0] ?? "").trim();
  if (FACTUAL_PATTERN.test(primary)) return false;
  if (field.type === "textarea") return true;
  const text = [primary, ...field.label_candidates].join(" ");
  return SUBJECTIVE_PATTERN.test(text);
}

/**
 * 把带来源的模型匹配结果合并进填写计划：
 * - 本地已有值（fill/review）不覆盖，避免模型改掉确定性结果；
 * - 只补人工/空值字段；
 * - 下拉字段的值已由服务端按页面选项校验。
 */
export function applyFormMatches(
  plan: FormFillPlan,
  result: FormMatchResponse,
  sources: FormMatchSource[],
): FormFillPlan {
  const sourceLabels = new Map(sources.map((source) => [source.source_id, source.label]));
  const matched = new Map(result.matches.map((item) => [item.field_id, item]));

  const fields: FieldMapping[] = plan.fields.map((field) => {
    const item = matched.get(field.field_id);
    if (!item || item.status === "manual") return field;
    const value = item.value.trim();
    if (!value) return field;

    const label = sourceLabels.get(item.source_id) ?? item.source_id;
    const reason = item.reason ? `${item.reason}（${label}）` : `来自 ${label}`;

    if (item.optimized) {
      // 用户手动改过的字段不覆盖；其余主观描述可以覆盖本地原文，但一律审核。
      if (field.source === "user") return field;
      return {
        ...field,
        value,
        status: "review",
        source: item.source_id.startsWith("material:") ? "material" : "profile",
        confidence: item.confidence,
        optimized: true,
        reason: reason.slice(0, 300),
      };
    }

    if (field.value?.trim() && field.status !== "manual") return field;

    return {
      ...field,
      value,
      status: item.status === "fill" ? "fill" : "review",
      source: item.source_id.startsWith("material:") ? "material" : "profile",
      confidence: item.confidence,
      optimized: false,
      reason: reason.slice(0, 300),
    };
  });

  return { ...plan, fields };
}

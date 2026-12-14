/**
 * 表单字段标签判定（纯函数，便于单测）。
 *
 * 真实字节校招网申使用 Formily：`div.ud-formily-item` 及其
 * `data-form-field-id / data-form-field-name / data-form-field-i18n-name`
 * 属性、`div.ud-formily-item-label` 标签节点。这里只负责“候选文本 → 最终标签”
 * 的优先级与清洗，DOM 遍历留在 content script。
 */

const MAX_LABEL_LENGTH = 200;

const PROMPT_TEXT =
  /^(请输入|请选择|请填写|请上传|搜索|输入|Please|Enter|Select|Upload|Search)/i;

export interface LabelSignals {
  /** Formily 字段自带的中文名，如“姓名”。 */
  i18nName?: string | null;
  /** `label[for=id]` 的文本。 */
  forLabel?: string | null;
  /** `aria-labelledby` 指向元素的文本。 */
  labelledBy?: string | null;
  /** `aria-label`。 */
  ariaLabel?: string | null;
  /** 最近的表单项容器里的标签文本，如 `.ud-formily-item-label`。 */
  itemLabel?: string | null;
  /** 包裹输入框的 `<label>` 文本（checkbox 常见）。 */
  wrappingLabel?: string | null;
  /** 输入框前面的 label/span 文本。 */
  previousLabel?: string | null;
  /** placeholder 去掉“请输入/请选择”后的字段名，最后兜底。 */
  placeholderLabel?: string | null;
  /** 全部都拿不到时的兜底字段名（data-form-field-id / name / id）。 */
  fallbackName?: string | null;
}

export interface LabelOptions {
  /** 单选/复选组：不要用选项自身的包裹 label 当字段名。 */
  ignoreWrappingLabel?: boolean;
}

export function isPromptText(text: string): boolean {
  return !text || PROMPT_TEXT.test(text.trim());
}

export function cleanFieldLabel(value: string): string {
  return (
    value
      .replace(/\s+/g, " ")
      .replace(/^[*＊\s]+|[*＊\s]+$/g, "")
      .trim()
      .slice(0, MAX_LABEL_LENGTH) || "未命名字段"
  );
}

function usableLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || text.length > MAX_LABEL_LENGTH || isPromptText(text)) return null;
  return text;
}

const KNOWN_FIELD_NAMES: Record<string, string> = {
  referral_code: "内推码",
  application_preferred_city_list: "意向城市",
  preferred_city_list: "期望工作地点",
  attachment_resume: "简历附件",
  name: "姓名",
  mobile: "手机号码",
  email: "邮箱",
  identification: "个人证件",
  education_list: "教育经历",
  start_end_time: "起止时间",
  education_type: "学历类型",
  school: "学校名称",
  degree: "学历",
  college: "学院",
  field_of_study: "专业",
  major: "专业",
  lab: "实验室",
  field: "领域方向",
  mentor: "导师",
  internship_list: "实习经历",
  company: "公司名称",
  title: "职位名称",
  desc: "描述",
  career_list: "工作经历",
  project_list: "项目经历",
  project_name: "项目名称",
  works_list: "作品",
  works_name: "作品名称",
  link: "链接",
  competition_list: "竞赛",
  certificate_list: "证书",
  language_list: "语言",
  sns_list: "社交账号",
};

export function humanizeFieldKey(key: string | null | undefined): string | null {
  if (!key) return null;
  return KNOWN_FIELD_NAMES[key.trim().toLowerCase()] ?? null;
}

/**
 * 按优先级挑选字段标签。真实站点优先使用 Formily 的 i18n 名称；
 * placeholder 类提示文案永远不会被当成标签。
 */
export function pickFieldLabel(signals: LabelSignals, options: LabelOptions = {}): string {
  const candidates: Array<string | null | undefined> = [
    signals.i18nName,
    signals.forLabel,
    signals.labelledBy,
    signals.ariaLabel,
    signals.itemLabel,
  ];
  if (!options.ignoreWrappingLabel) {
    candidates.push(signals.wrappingLabel);
  }
  candidates.push(signals.previousLabel);
  candidates.push(signals.placeholderLabel);

  for (const candidate of candidates) {
    const text = usableLabel(candidate);
    if (text) return cleanFieldLabel(text);
  }

  const fallback = signals.fallbackName?.trim();
  if (fallback) {
    const known = humanizeFieldKey(fallback);
    if (known) return known;
    return `未命名字段（${fallback}）`;
  }
  return "未命名字段";
}

/** 标签文本里出现 `*`/`＊`/“必填”时视为必填。 */
export function labelLooksRequired(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /[*＊]/.test(raw) || /必填/.test(raw);
}

const PLACEHOLDER_PREFIX =
  /^(请输入|请选择|请填写|请上传|搜索|输入|例如|示例|Please enter|Please select|Enter|Select|Upload|Search)\s*[:：]?\s*/i;

/**
 * 没有真实标签时，从 placeholder 推导字段名：
 * 「请输入学校名称」→「学校名称」，「请选择毕业时间…」→「毕业时间」。
 * 纯提示词（「请输入」）返回 null。
 */
export function placeholderFieldLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  text = text
    .replace(PLACEHOLDER_PREFIX, "")
    .replace(/(?:\.{2,}|…+|。+)$/g, "")
    .replace(/[（(]?必填[)）]?$/g, "")
    .trim();
  if (!text || text.length > 60 || isPromptText(text)) return null;
  return text;
}

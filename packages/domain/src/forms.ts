import type {
  FieldMapping,
  FormField,
  FormFillItem,
  FormFillPlan,
  OpenQuestion,
} from "@fitproof/contracts";

export interface FormProfile {
  name: string | null;
  degree: string | null;
  major: string | null;
  school: string | null;
  graduation_year: string | null;
  contact: {
    phone: string | null;
    email: string | null;
    idNumber: string | null;
    address: string | null;
    politicalStatus: string | null;
  };
  education: string[];
  experiences: string[];
  projects: string[];
  skills: string[];
  preferences: string[];
  other: string[];
  /** 已确认事实；用于覆盖固定规则没写到的自定义字段（学院/导师/GPA 等）。 */
  facts?: Array<{ label: string; value: string; category: string }>;
  /** 当前字段所在的区块类型；用于区分基本信息与某一段经历。 */
  block_kind?: "basic" | "education" | "experience" | "project" | "works";
  college?: string | null;
  lab?: string | null;
  field?: string | null;
  mentor?: string | null;
  start?: string | null;
  end?: string | null;
  organization?: string | null;
  title?: string | null;
  department?: string | null;
  location?: string | null;
  description?: string | null;
  link?: string | null;
}

export interface FormMaterial {
  open_questions: OpenQuestion[];
}

interface Rule {
  pattern: RegExp;
  source: FieldMapping["source"];
  status: "fill" | "review";
  confidence: number;
  reason?: string;
  value: (profile: FormProfile, material: FormMaterial | null, label: string) => string | null;
}

function join(values: string[]): string | null {
  const items = values.map((value) => value.trim()).filter(Boolean);
  return items.length ? items.join("\n") : null;
}

const RULES: Rule[] = [
  {
    pattern: /姓名|真实姓名|name/,
    source: "profile",
    status: "fill",
    confidence: 0.98,
    value: (profile) => profile.name,
  },
  {
    pattern: /手机|电话|联系方式|mobile|phone/,
    source: "profile",
    status: "fill",
    confidence: 0.98,
    value: (profile) => profile.contact.phone,
  },
  {
    pattern: /邮箱|email|e-mail/,
    source: "profile",
    status: "fill",
    confidence: 0.98,
    value: (profile) => profile.contact.email,
  },
  {
    pattern: /身份证|证件号|证件|idnumber|identification/,
    source: "profile",
    status: "review",
    confidence: 0.9,
    reason: "敏感字段，请本人确认",
    value: (profile) => profile.contact.idNumber,
  },
  {
    pattern: /住址|地址|现居|通讯地址|所在地|生源地|籍贯/,
    source: "profile",
    status: "review",
    confidence: 0.75,
    reason: "请确认地址口径（住址/生源地/籍贯）",
    value: (profile) => profile.contact.address,
  },
  {
    pattern: /政治面貌/,
    source: "profile",
    status: "review",
    confidence: 0.85,
    reason: "请本人确认政治面貌",
    value: (profile) => profile.contact.politicalStatus,
  },
  {
    pattern: /学历|最高学历|degree/,
    source: "profile",
    status: "fill",
    confidence: 0.95,
    value: (profile) => profile.degree,
  },
  {
    pattern: /专业|major/,
    source: "profile",
    status: "fill",
    confidence: 0.95,
    value: (profile) => profile.major,
  },
  {
    pattern: /学校|院校|毕业院校|school/,
    source: "profile",
    status: "fill",
    confidence: 0.95,
    value: (profile) => profile.school,
  },
  {
    pattern: /毕业年份|毕业时间|毕业年度|graduation/,
    source: "profile",
    status: "fill",
    confidence: 0.92,
    value: (profile) => profile.graduation_year,
  },
  {
    pattern: /起止时间|起止日期|开始时间|结束时间|在校时间|就读时间|时间范围/,
    source: "profile",
    status: "review",
    confidence: 0.85,
    reason: "来自结构化经历的起止时间，请确认",
    value: (profile, _material, label) => {
      const start = profile.start ?? null;
      const end = profile.end ?? null;
      if (/开始/.test(label)) return start;
      if (/结束/.test(label)) return end;
      if (start && end) return `${start} ~ ${end}`;
      return start ?? end;
    },
  },
  {
    pattern: /学院|院系|所在院系/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.college ?? null,
  },
  {
    pattern: /实验室|实验室名称/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.lab ?? null,
  },
  {
    pattern: /领域方向|研究方向|研究领域/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.field ?? null,
  },
  {
    pattern: /导师|指导老师/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.mentor ?? null,
  },
  {
    pattern: /^(公司|单位|组织|机构)(名称)?$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.organization ?? null,
  },
  {
    pattern: /^(岗位|职位|职务|角色)(名称)?$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.title ?? null,
  },
  {
    pattern: /^(项目名称|项目名)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.organization ?? profile.title ?? null,
  },
  {
    pattern: /^(担任角色|角色)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.title ?? null,
  },
  {
    pattern: /^(作品名称|作品名)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.organization ?? profile.title ?? null,
  },
  {
    pattern: /^(部门|事业部)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.department ?? null,
  },
  {
    pattern: /^(工作地点|办公地点|实习地点)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.location ?? null,
  },
  {
    pattern: /^(工作描述|职责描述|工作内容|项目描述|项目内容|成果描述|描述)$/,
    source: "profile",
    status: "review",
    confidence: 0.8,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.description ?? null,
  },
  {
    pattern: /^(作品链接|作品地址|链接|url)$/i,
    source: "profile",
    status: "review",
    confidence: 0.75,
    reason: "来自结构化经历，请确认",
    value: (profile) => profile.link ?? null,
  },
  {
    pattern: /求职意向|期望岗位|意向岗位|目标岗位|期望城市|意向城市|期望工作地点|工作地点|期望地点/,
    source: "profile",
    status: "fill",
    confidence: 0.9,
    value: (profile) => join(profile.preferences),
  },
  {
    pattern: /技能|skill/,
    source: "profile",
    status: "fill",
    confidence: 0.9,
    value: (profile) => join(profile.skills),
  },
  {
    pattern: /教育经历|教育背景/,
    source: "profile",
    status: "fill",
    confidence: 0.9,
    value: (profile) => join(profile.education),
  },
  {
    pattern: /实习经历|工作经历|实习\/工作|工作/,
    source: "profile",
    status: "fill",
    confidence: 0.9,
    value: (profile) => join(profile.experiences),
  },
  {
    pattern: /项目经历|项目经验/,
    source: "profile",
    status: "fill",
    confidence: 0.9,
    value: (profile) => join(profile.projects),
  },
  {
    pattern: /自我介绍|为什么|职业规划|开放题|个人陈述|自荐/,
    source: "material",
    status: "review",
    confidence: 0.7,
    reason: "开放题草稿，请本人修改后确认",
    value: (_profile, material, label) => {
      if (!material) return null;
      const normalized = normalizeLabel(label);
      const question = material.open_questions.find((item) => {
        const text = normalizeLabel(item.question);
        return (
          text.includes(normalized.slice(0, 6)) ||
          normalized.includes(text.slice(0, 6)) ||
          /自我介绍/.test(normalized)
        );
      });
      return question?.answer ?? material.open_questions[0]?.answer ?? null;
    },
  },
];

function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[\s*＊:：()（）[\]【】/\\·_\-—]+/g, "")
    .trim();
}

function optionMatches(value: string, options: string[]): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (options.length === 0) return trimmed;
  const exact = options.find((option) => option.trim() === trimmed);
  if (exact) return exact;
  const partial = options.find(
    (option) => option.includes(trimmed) || trimmed.includes(option),
  );
  return partial ?? null;
}

function findMatchingFact(
  profile: FormProfile,
  label: string,
): { label: string; value: string } | null {
  const normalized = normalizeLabel(label);
  if (normalized.length < 2) return null;
  for (const fact of profile.facts ?? []) {
    const factLabel = normalizeLabel(fact.label);
    if (!factLabel || factLabel.length < 2) continue;
    if (
      factLabel === normalized ||
      factLabel.includes(normalized) ||
      normalized.includes(factLabel)
    ) {
      return { label: fact.label, value: fact.value };
    }
  }
  return null;
}

function mapField(
  field: FormField,
  profile: FormProfile,
  material: FormMaterial | null,
): FieldMapping {
  const normalized = normalizeLabel(field.label);
  const rule = RULES.find((item) => item.pattern.test(normalized));
  const ruleValue = rule?.value(profile, material, field.label) ?? null;
  let value = ruleValue;
  let factLabel: string | null = null;

  if (!value) {
    const fact = findMatchingFact(profile, field.label);
    if (fact) {
      value = fact.value;
      factLabel = fact.label;
    }
  }

  const factWon = Boolean(factLabel) && ruleValue === null;
  let status: FieldMapping["status"] = factWon
    ? "review"
    : (rule?.status ?? (factLabel ? "review" : "manual"));
  let reason = factWon
    ? `来自已确认事实「${factLabel}」，请确认`
    : (rule?.reason ?? (factLabel ? `来自已确认事实「${factLabel}」，请确认` : undefined));

  if (!value) {
    status = "manual";
    reason = reason ?? "画像中没有该字段";
  }
  if (field.type === "file" || field.type === "checkbox") {
    status = "manual";
    reason = "暂不支持该控件，请人工填写";
  } else if (field.control === "custom" && field.type === "date") {
    if (value) {
      status = "review";
      reason = reason ?? "日期控件，填写时会尝试选择；失败请手动";
    } else {
      status = "manual";
      reason = "日期控件需要本人选择";
    }
  } else if (field.control === "custom" && field.type !== "select") {
    status = "manual";
    reason = "暂不支持该控件，请人工填写";
  } else if (field.control === "custom" && field.type === "select" && value) {
    // 自定义下拉的选项在页面里，填写时再按实际选项匹配；值来自画像，不虚构。
    reason = reason ?? "填写时会按页面实际选项匹配";
  }
  if (
    (field.type === "select" || field.type === "radio") &&
    value &&
    field.control !== "custom"
  ) {
    const matched = optionMatches(value, field.options);
    if (matched) {
      // 使用选项里的原始值，避免 React 受控组件匹配失败。
      return {
        field_id: field.field_id,
        label: field.label,
        value: matched,
        source: rule?.source ?? "profile",
        confidence: rule?.confidence ?? 0.5,
        status,
        reason,
      };
    }
    status = "review";
    reason = "选项中没有完全匹配的值，请本人选择";
  }

  return {
    field_id: field.field_id,
    label: field.label,
    value,
    source: rule?.source ?? (factLabel ? "profile" : "manual"),
    confidence: rule?.confidence ?? (factLabel ? 0.6 : 0),
    status,
    reason,
  };
}

export function buildFormFillPlan(
  fields: FormField[],
  profile: FormProfile,
  material: FormMaterial | null,
  jobId: string | null,
  now = new Date().toISOString(),
): FormFillPlan {
  return {
    job_id: jobId,
    fields: fields.map((field) => mapField(field, profile, material)),
    generated_at: now,
  };
}

export function buildFillItems(
  plan: FormFillPlan,
  fields: FormField[],
  approvedIds: Set<string>,
): FormFillItem[] {
  const byId = new Map(fields.map((field) => [field.field_id, field]));
  return plan.fields
    .filter(
      (mapping) =>
        approvedIds.has(mapping.field_id) &&
        mapping.value !== null &&
        mapping.value.trim().length > 0 &&
        mapping.status !== "manual",
    )
    .map((mapping) => {
      const field = byId.get(mapping.field_id);
      if (!field) return null;
      return {
        field_id: mapping.field_id,
        selector: field.selector,
        type: field.type,
        control: field.control,
        value: mapping.value ?? "",
        options: field.options,
      };
    })
    .filter((item): item is FormFillItem => Boolean(item));
}

export interface FormPlanSummary {
  total: number;
  fill: number;
  review: number;
  manual: number;
}

export function summarizePlan(plan: FormFillPlan): FormPlanSummary {
  return {
    total: plan.fields.length,
    fill: plan.fields.filter((field) => field.status === "fill").length,
    review: plan.fields.filter((field) => field.status === "review").length,
    manual: plan.fields.filter((field) => field.status === "manual").length,
  };
}

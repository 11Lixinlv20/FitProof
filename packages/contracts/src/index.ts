import { z } from "zod";

export const FITPROOF_API_URL = "http://127.0.0.1:4318";

export const providerIdSchema = z.enum([
  "openai",
  "deepseek",
  "anthropic",
  "openrouter",
  "custom",
]);

export type ProviderId = z.infer<typeof providerIdSchema>;

export const providerProtocolSchema = z.enum(["openai-compatible", "anthropic"]);

export const providerCapabilitiesSchema = z.object({
  jsonMode: z.boolean(),
  toolUse: z.boolean(),
  streaming: z.boolean(),
  contextWindow: z.string(),
});

export const providerPresetSchema = z.object({
  id: providerIdSchema,
  name: z.string(),
  baseUrl: z.string().url(),
  protocol: providerProtocolSchema,
  defaultModel: z.string(),
  models: z.array(z.string()).min(1),
  docsUrl: z.string().url().optional(),
  capabilities: providerCapabilitiesSchema,
});

export type ProviderPreset = z.infer<typeof providerPresetSchema>;

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("fitproof-api"),
  version: z.string(),
  time: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const capabilityItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  enabled: z.boolean(),
  note: z.string().optional(),
});

export const capabilitiesResponseSchema = z.object({
  stage: z.string(),
  features: z.array(capabilityItemSchema),
  providers: z.array(providerPresetSchema),
});

export type CapabilitiesResponse = z.infer<typeof capabilitiesResponseSchema>;

export const providerTestRequestSchema = z.object({
  providerId: providerIdSchema,
  baseUrl: z.string().url(),
  model: z.string().min(1),
  apiKey: z.string().min(1).optional(),
});

export type ProviderTestRequest = z.infer<typeof providerTestRequestSchema>;

export const providerTestResponseSchema = z.object({
  ok: z.boolean(),
  providerId: providerIdSchema,
  model: z.string(),
  latencyMs: z.number().int().nonnegative(),
  message: z.string(),
});

export type ProviderTestResponse = z.infer<typeof providerTestResponseSchema>;

export const workspaceStatusSchema = z.enum(["missing", "locked", "unlocked"]);
export type WorkspaceStatus = z.infer<typeof workspaceStatusSchema>;

export const workspaceSummarySchema = z.object({
  status: workspaceStatusSchema,
  profileName: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const fourStateSchema = z.enum([
  "matched",
  "insufficient",
  "pending",
  "not_matched",
]);

export type FourState = z.infer<typeof fourStateSchema>;

export const requirementTypeSchema = z.enum([
  "hard",
  "core",
  "preferred",
  "inferred",
]);

export type RequirementType = z.infer<typeof requirementTypeSchema>;

export const requirementSchema = z.object({
  id: z.string(),
  type: requirementTypeSchema,
  category: z.string(),
  text: z.string(),
  sourceQuote: z.string(),
  source: z.enum(["jd", "model_inference"]),
});

export type Requirement = z.infer<typeof requirementSchema>;

export const matchResultSchema = z.object({
  requirementId: z.string(),
  state: fourStateSchema,
  evidenceIds: z.array(z.string()),
  reason: z.string(),
});

export type MatchResult = z.infer<typeof matchResultSchema>;

export const factCategorySchema = z.enum([
  "basic",
  "education",
  "experience",
  "project",
  "skill",
  "preference",
  "other",
]);

export type FactCategory = z.infer<typeof factCategorySchema>;

export const sourceBlockSchema = z.object({
  block_id: z.string().min(1).max(120),
  page: z.number().int().positive().nullable(),
  text: z.string().min(1).max(200_000),
});

export type SourceBlock = z.infer<typeof sourceBlockSchema>;

export const factCandidateSchema = z.object({
  candidate_id: z.string().min(1),
  category: factCategorySchema,
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(4_000),
  quote: z.string().min(1).max(4_000),
  block_id: z.string().min(1),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(1),
  entity_key: z.string().optional(),
  source: z.enum(["resume", "user", "inference"]),
  status: z.enum(["pending", "confirmed", "rejected"]),
});

export type FactCandidate = z.infer<typeof factCandidateSchema>;

export const profileParseRequestSchema = z.object({
  document_id: z.string().min(1),
  source_blocks: z.array(sourceBlockSchema).min(1).max(200),
  authorization: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
    scope: z.string().min(1),
  }),
});

export type ProfileParseRequest = z.infer<typeof profileParseRequestSchema>;

export const profileParseResponseSchema = z.object({
  document_id: z.string().min(1),
  candidates: z.array(factCandidateSchema).max(200),
  degraded: z.boolean(),
  warnings: z.array(z.string()).max(50),
});

export type ProfileParseResponse = z.infer<typeof profileParseResponseSchema>;

/** 解析任务阶段：前端据此显示“调用模型 / 校验引用”等进度。 */
export const parseJobStageSchema = z.enum([
  "queued",
  "preparing",
  "calling_model",
  "validating",
]);

export type ParseJobStage = z.infer<typeof parseJobStageSchema>;

export const parseJobStatusSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export type ParseJobStatus = z.infer<typeof parseJobStatusSchema>;

export const parseJobErrorSchema = z.object({
  code: z.string().min(1).max(120),
  message: z.string().min(1).max(2_000),
});

export type ParseJobError = z.infer<typeof parseJobErrorSchema>;

export const parseJobSchema = z.object({
  job_id: z.string().min(1),
  document_id: z.string().min(1),
  status: parseJobStatusSchema,
  stage: parseJobStageSchema,
  /** 0–1，仅表示任务阶段进度，不是模型 token 进度。 */
  progress: z.number().min(0).max(1),
  result: profileParseResponseSchema.nullable(),
  error: parseJobErrorSchema.nullable(),
  cancel_requested: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type ParseJob = z.infer<typeof parseJobSchema>;

export const parseJobEnvelopeSchema = z.object({
  job: parseJobSchema,
});

export type ParseJobEnvelope = z.infer<typeof parseJobEnvelopeSchema>;

// ---------------------------------------------------------------------------
// M2：岗位采集与推荐
// ---------------------------------------------------------------------------

export const jobSourceSchema = z.enum(["api", "dom"]);

export type JobSource = z.infer<typeof jobSourceSchema>;

export const jobPostingSchema = z.object({
  job_id: z.string().min(1).max(120),
  title: z.string().min(1).max(300),
  company: z.string().min(1).max(120),
  location: z.string().max(200).nullable(),
  publish_time: z.string().max(80).nullable(),
  deadline: z.string().max(80).nullable(),
  url: z.string().min(1).max(2_000),
  description: z.string().max(8_000).nullable(),
  requirements: z.string().max(8_000).nullable(),
  source: jobSourceSchema,
});

export type JobPosting = z.infer<typeof jobPostingSchema>;

export const collectionStatusSchema = z.enum([
  "idle",
  "running",
  "paused",
  "completed",
  "cancelled",
  "failed",
]);

export type CollectionStatus = z.infer<typeof collectionStatusSchema>;

export const collectionStateSchema = z.object({
  status: collectionStatusSchema,
  adapter: z.string().min(1),
  /** 当前已处理的列表页数（从 1 开始）。 */
  page: z.number().int().nonnegative(),
  collected: z.number().int().nonnegative(),
  duplicates: z.number().int().nonnegative(),
  /** 人类可读的状态说明；失败/暂停时给出原因。 */
  message: z.string().max(500).nullable(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  warnings: z.array(z.string().max(300)).max(50),
});

export type CollectionState = z.infer<typeof collectionStateSchema>;

export const recommendationSchema = z.object({
  job_id: z.string().min(1),
  title: z.string().min(1),
  company: z.string().min(1),
  score: z.number().min(0).max(100),
  location: z.string().nullable(),
  publish_time: z.string().nullable(),
  deadline: z.string().nullable(),
  url: z.string().min(1),
  matched_keywords: z.array(z.string()).max(50),
  /** 模型给出的一句话理由；UI 默认不展示，仅用于调试/后续诊断。 */
  reason: z.string().max(300).optional(),
});

export type Recommendation = z.infer<typeof recommendationSchema>;

export const recommendationSetSchema = z.object({
  adapter: z.string().min(1),
  profile_updated_at: z.string().nullable(),
  generated_at: z.string(),
  items: z.array(recommendationSchema).max(50),
  mode: z.enum(["ai", "keyword"]).default("keyword"),
  warnings: z.array(z.string()).max(20).default([]),
});

export type RecommendationSet = z.infer<typeof recommendationSetSchema>;

/** 推荐只发送与岗位相关的画像字段；姓名/电话/邮箱/证件号等联系方式不发送。 */
export const recommendationProfileSchema = z.object({
  degree: z.string().max(20).nullable(),
  major: z.string().max(100).nullable(),
  school: z.string().max(200).nullable(),
  graduation_year: z.string().max(20).nullable(),
  education: z.array(z.string().max(500)).max(30),
  experiences: z.array(z.string().max(1_000)).max(30),
  projects: z.array(z.string().max(1_000)).max(30),
  skills: z.array(z.string().max(300)).max(50),
  preferences: z.array(z.string().max(300)).max(20),
  other: z.array(z.string().max(500)).max(30),
});

export type RecommendationProfile = z.infer<typeof recommendationProfileSchema>;

export const jobRecommendRequestSchema = z.object({
  profile: recommendationProfileSchema,
  jobs: z.array(jobPostingSchema).min(1).max(300),
  limit: z.number().int().min(1).max(50).default(10),
});

export type JobRecommendRequest = z.infer<typeof jobRecommendRequestSchema>;

export const jobRecommendResponseSchema = z.object({
  items: z.array(recommendationSchema).max(50),
  degraded: z.boolean(),
  mode: z.enum(["ai", "keyword"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type JobRecommendResponse = z.infer<typeof jobRecommendResponseSchema>;

// ---------------------------------------------------------------------------
// M3：JD 反向解析 + 四态证据匹配 + 追问
// ---------------------------------------------------------------------------

export const jobDetailSchema = z.object({
  job_id: z.string().min(1).max(120),
  title: z.string().min(1).max(300),
  company: z.string().min(1).max(120),
  location: z.string().max(200).nullable(),
  description: z.string().min(1).max(8_000),
  requirements: z.string().max(8_000).nullable(),
  url: z.string().min(1).max(2_000),
});

export type JobDetail = z.infer<typeof jobDetailSchema>;

export const evidenceFactInputSchema = z.object({
  fact_id: z.string().min(1).max(120),
  category: factCategorySchema,
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(1_000),
  quote: z.string().max(1_000),
});

export type EvidenceFactInput = z.infer<typeof evidenceFactInputSchema>;

export const followUpAnswerSchema = z.object({
  requirement_id: z.string().min(1).max(120),
  answer: z.string().min(1).max(2_000),
});

export type FollowUpAnswer = z.infer<typeof followUpAnswerSchema>;

export const jdAnalyzeRequestSchema = z.object({
  job: jobDetailSchema,
  profile: recommendationProfileSchema,
  facts: z.array(evidenceFactInputSchema).max(200),
  follow_up_answers: z.array(followUpAnswerSchema).max(20).default([]),
});

export type JdAnalyzeRequest = z.infer<typeof jdAnalyzeRequestSchema>;

export const followUpQuestionSchema = z.object({
  requirement_id: z.string().min(1).max(120),
  question: z.string().min(1).max(500),
  why: z.string().max(500).optional(),
});

export type FollowUpQuestion = z.infer<typeof followUpQuestionSchema>;

export const jdAnalyzeResponseSchema = z.object({
  requirements: z.array(requirementSchema).max(30),
  matches: z.array(matchResultSchema).max(30),
  follow_ups: z.array(followUpQuestionSchema).max(10),
  coverage: z.number().min(0).max(100),
  degraded: z.boolean(),
  mode: z.enum(["ai", "heuristic"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type JdAnalyzeResponse = z.infer<typeof jdAnalyzeResponseSchema>;

// ---------------------------------------------------------------------------
// M4：岗位简历 diff + 开放题 + HTML 预览
// ---------------------------------------------------------------------------

export const tailoredEntrySchema = z.object({
  title: z.string().min(1).max(200),
  subtitle: z.string().max(200).nullable(),
  period: z.string().max(100).nullable(),
  bullets: z.array(z.string().min(1).max(500)).max(8),
  evidence_ids: z.array(z.string().max(120)).max(20),
});

export type TailoredEntry = z.infer<typeof tailoredEntrySchema>;

export const tailoredResumeSchema = z.object({
  name: z.string().max(100).nullable(),
  headline: z.string().max(200).nullable(),
  summary: z.string().max(1_000).nullable(),
  contact: z.object({
    phone: z.string().max(50).nullable(),
    email: z.string().max(200).nullable(),
    location: z.string().max(200).nullable(),
  }),
  education: z.array(tailoredEntrySchema).max(10),
  experiences: z.array(tailoredEntrySchema).max(20),
  projects: z.array(tailoredEntrySchema).max(20),
  skills: z.array(z.string().max(100)).max(30),
  preferences: z.array(z.string().max(200)).max(10),
});

export type TailoredResume = z.infer<typeof tailoredResumeSchema>;

export const resumeDiffItemSchema = z.object({
  section: z.enum(["education", "experience", "project", "skill", "preference"]),
  before: z.string().min(1).max(1_000),
  after: z.string().min(1).max(1_000),
  evidence_ids: z.array(z.string().max(120)).max(20),
  reason: z.string().max(300).optional(),
});

export type ResumeDiffItem = z.infer<typeof resumeDiffItemSchema>;

export const openQuestionSchema = z.object({
  question: z.string().min(1).max(300),
  answer: z.string().min(1).max(2_000),
  evidence_ids: z.array(z.string().max(120)).max(20),
});

export type OpenQuestion = z.infer<typeof openQuestionSchema>;

export const materialGapSchema = z.object({
  requirement_id: z.string().min(1).max(120),
  text: z.string().min(1).max(300),
  reason: z.string().max(300),
});

export type MaterialGap = z.infer<typeof materialGapSchema>;

export const materialGenerateRequestSchema = z.object({
  job: jobDetailSchema,
  profile: recommendationProfileSchema,
  facts: z.array(evidenceFactInputSchema).max(200),
  analysis: jdAnalyzeResponseSchema,
});

export type MaterialGenerateRequest = z.infer<typeof materialGenerateRequestSchema>;

export const materialGenerateResponseSchema = z.object({
  job_id: z.string().min(1),
  diff: z.array(resumeDiffItemSchema).max(40),
  open_questions: z.array(openQuestionSchema).max(10),
  tailored_resume: tailoredResumeSchema,
  gaps: z.array(materialGapSchema).max(30),
  degraded: z.boolean(),
  mode: z.enum(["ai", "heuristic"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type MaterialGenerateResponse = z.infer<typeof materialGenerateResponseSchema>;

// ---------------------------------------------------------------------------
// 结构化画像：把已确认事实整理成可逐段填写的教育/实习/工作/项目/作品
// ---------------------------------------------------------------------------

export const profileStructureFactSchema = z.object({
  fact_id: z.string().min(1).max(120),
  category: factCategorySchema,
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(1_000),
  quote: z.string().max(1_000),
});

export type ProfileStructureFact = z.infer<typeof profileStructureFactSchema>;

export const structuredEducationSchema = z.object({
  entry_id: z.string().min(1).max(80),
  school: z.string().max(200).nullable(),
  degree: z.string().max(50).nullable(),
  major: z.string().max(100).nullable(),
  college: z.string().max(200).nullable(),
  lab: z.string().max(200).nullable(),
  field: z.string().max(200).nullable(),
  mentor: z.string().max(100).nullable(),
  /** YYYY-MM 或 YYYY；只从事实里提取，不猜。 */
  start: z.string().max(20).nullable(),
  end: z.string().max(20).nullable(),
  summary: z.string().max(1_000).nullable(),
  evidence_ids: z.array(z.string().max(120)).max(30),
});

export type StructuredEducation = z.infer<typeof structuredEducationSchema>;

export const structuredExperienceKindSchema = z.enum([
  "internship",
  "work",
  "project",
  "works",
]);

export type StructuredExperienceKind = z.infer<typeof structuredExperienceKindSchema>;

export const structuredExperienceSchema = z.object({
  entry_id: z.string().min(1).max(80),
  kind: structuredExperienceKindSchema,
  organization: z.string().max(200).nullable(),
  title: z.string().max(200).nullable(),
  department: z.string().max(200).nullable(),
  location: z.string().max(200).nullable(),
  start: z.string().max(20).nullable(),
  end: z.string().max(20).nullable(),
  description: z.string().max(2_000).nullable(),
  link: z.string().max(500).nullable(),
  evidence_ids: z.array(z.string().max(120)).max(30),
});

export type StructuredExperience = z.infer<typeof structuredExperienceSchema>;

export const profileStructureRequestSchema = z.object({
  facts: z.array(profileStructureFactSchema).min(1).max(200),
});

export type ProfileStructureRequest = z.infer<typeof profileStructureRequestSchema>;

export const structuredProfileSchema = z.object({
  education: z.array(structuredEducationSchema).max(10),
  experiences: z.array(structuredExperienceSchema).max(30),
  degraded: z.boolean(),
  mode: z.enum(["ai", "heuristic"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type StructuredProfile = z.infer<typeof structuredProfileSchema>;

// ---------------------------------------------------------------------------
// M5：网申表单扫描 / 映射 / 填写 / 回读
// ---------------------------------------------------------------------------

export const formFieldTypeSchema = z.enum([
  "text",
  "textarea",
  "select",
  "radio",
  "checkbox",
  "date",
  "file",
  "unknown",
]);

export type FormFieldType = z.infer<typeof formFieldTypeSchema>;

export const formFieldSchema = z.object({
  field_id: z.string().min(1).max(160),
  label: z.string().min(1).max(200),
  name: z.string().max(200).nullable(),
  type: formFieldTypeSchema,
  required: z.boolean(),
  options: z.array(z.string().max(300)).max(100),
  value: z.string().max(4_000).nullable(),
  selector: z.string().min(1).max(1_000),
  control: z.enum(["native", "custom"]),
  placeholder: z.string().max(300).nullable(),
});

export type FormField = z.infer<typeof formFieldSchema>;

/** 页面上需要先点「添加 / 新增」才会出现的动态区块（教育/实习经历等）。 */
export const formAddActionSchema = z.object({
  action_id: z.string().min(1).max(160),
  label: z.string().min(1).max(120),
  selector: z.string().min(1).max(1_000),
});

export type FormAddAction = z.infer<typeof formAddActionSchema>;

export const formSectionKindSchema = z.enum([
  "basic",
  "education",
  "internship",
  "work",
  "project",
  "works",
  "other",
]);

export type FormSectionKind = z.infer<typeof formSectionKindSchema>;

export const formBlockSchema = z.object({
  block_id: z.string().min(1).max(160),
  label: z.string().min(1).max(160),
  /** 重复区块所属的 Formily 数组字段，如 education_list / internship_list。 */
  group: z.string().max(120).default(""),
  fields: z.array(formFieldSchema).max(100),
});

export type FormBlock = z.infer<typeof formBlockSchema>;

export const formSectionSchema = z.object({
  section_id: z.string().min(1).max(160),
  kind: formSectionKindSchema,
  title: z.string().min(1).max(120),
  blocks: z.array(formBlockSchema).max(20),
  add_actions: z.array(formAddActionSchema).max(10),
});

export type FormSection = z.infer<typeof formSectionSchema>;

export const formScanResponseSchema = z.object({
  fields: z.array(formFieldSchema).max(300),
  sections: z.array(formSectionSchema).max(20).default([]),
  add_actions: z.array(formAddActionSchema).max(20).default([]),
  url: z.string(),
  title: z.string(),
  warnings: z.array(z.string()).max(20),
});

export type FormScanResponse = z.infer<typeof formScanResponseSchema>;

// ---------------------------------------------------------------------------
// 通用表单语义识别：本地提取字段描述，模型只做命名/分区，不接触填写值
// ---------------------------------------------------------------------------

export const formFieldDescriptorSchema = z.object({
  field_id: z.string().min(1).max(160),
  /** 本地已识别出的标签；可能为 null 或「未命名字段」。 */
  label: z.string().max(200).nullable(),
  name: z.string().max(200).nullable(),
  tag: z.string().max(20),
  type: z.string().max(20),
  control: z.enum(["native", "custom"]),
  required: z.boolean(),
  placeholder: z.string().max(300).nullable(),
  label_candidates: z.array(z.string().max(200)).max(8),
  nearby_text: z.array(z.string().max(200)).max(8),
  section_hint: z.string().max(120).nullable(),
  options: z.array(z.string().max(200)).max(50),
  /** 本地标签缺失或歧义时标记，提示模型优先处理。 */
  needs_semantic: z.boolean(),
});

export type FormFieldDescriptor = z.infer<typeof formFieldDescriptorSchema>;

export const formDescribeResponseSchema = z.object({
  fields: z.array(formFieldDescriptorSchema).max(150),
  url: z.string(),
  title: z.string(),
});

export type FormDescribeResponse = z.infer<typeof formDescribeResponseSchema>;

export const formUnderstandRequestSchema = z.object({
  url: z.string().max(2_000),
  title: z.string().max(300),
  fields: z.array(formFieldDescriptorSchema).min(1).max(150),
});

export type FormUnderstandRequest = z.infer<typeof formUnderstandRequestSchema>;

export const formFieldKindSchema = z.enum([
  "name",
  "phone",
  "email",
  "id_number",
  "school",
  "degree",
  "major",
  "college",
  "lab",
  "field_of_study",
  "mentor",
  "company",
  "title",
  "department",
  "location",
  "date_range",
  "start_date",
  "end_date",
  "description",
  "link",
  "skills",
  "preference",
  "open_question",
  "file",
  "checkbox",
  "other",
]);

export type FormFieldKind = z.infer<typeof formFieldKindSchema>;

export const formUnderstandFieldSchema = z.object({
  field_id: z.string().min(1).max(160),
  label: z.string().min(1).max(200),
  kind: formFieldKindSchema,
  fillable: z.boolean(),
  confidence: z.number().min(0).max(1),
});

export type FormUnderstandField = z.infer<typeof formUnderstandFieldSchema>;

export const formUnderstandSectionSchema = z.object({
  title: z.string().min(1).max(120),
  kind: formSectionKindSchema,
  field_ids: z.array(z.string().max(160)).max(150),
});

export type FormUnderstandSection = z.infer<typeof formUnderstandSectionSchema>;

export const formUnderstandResponseSchema = z.object({
  sections: z.array(formUnderstandSectionSchema).max(20),
  fields: z.array(formUnderstandFieldSchema).max(150),
  degraded: z.boolean(),
  mode: z.enum(["ai", "heuristic"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type FormUnderstandResponse = z.infer<typeof formUnderstandResponseSchema>;

// ---------------------------------------------------------------------------
// 带来源的字段匹配：模型只能从候选来源里选值，不能自由改写
// ---------------------------------------------------------------------------

export const formMatchSourceSchema = z.object({
  source_id: z.string().min(1).max(160),
  kind: z.enum([
    "education",
    "experience",
    "internship",
    "work",
    "project",
    "works",
    "fact",
    "profile",
    "material",
  ]),
  label: z.string().min(1).max(200),
  values: z.record(z.string().max(80), z.string().max(4_000)).default({}),
  /** 用于校验描述类原文；可为空。 */
  text: z.string().max(4_000).nullable(),
});

export type FormMatchSource = z.infer<typeof formMatchSourceSchema>;

export const formMatchRequestSchema = z.object({
  fields: z.array(formFieldDescriptorSchema).min(1).max(150),
  sources: z.array(formMatchSourceSchema).min(1).max(100),
  /** 是否按 JD 优化主观字段；事实字段永远不会被优化。 */
  optimize: z.boolean().default(false),
  job: z
    .object({
      title: z.string().max(300),
      description: z.string().max(8_000),
      requirements: z.string().max(8_000),
    })
    .nullable()
    .default(null),
});

export type FormMatchRequest = z.infer<typeof formMatchRequestSchema>;

export const formMatchStatusSchema = z.enum(["fill", "review", "manual"]);

export type FormMatchStatus = z.infer<typeof formMatchStatusSchema>;

export const formMatchItemSchema = z.object({
  field_id: z.string().min(1).max(160),
  value: z.string().min(1).max(4_000),
  source_id: z.string().min(1).max(160),
  source_ids: z.array(z.string().max(160)).max(30).default([]),
  optimized: z.boolean().default(false),
  confidence: z.number().min(0).max(1),
  status: formMatchStatusSchema,
  reason: z.string().max(300).nullable(),
});

export type FormMatchItem = z.infer<typeof formMatchItemSchema>;

export const formMatchResponseSchema = z.object({
  matches: z.array(formMatchItemSchema).max(150),
  degraded: z.boolean(),
  mode: z.enum(["ai", "heuristic"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type FormMatchResponse = z.infer<typeof formMatchResponseSchema>;

// ---------------------------------------------------------------------------
// 视觉 OCR 兜底：本地 OCR 失败时，把单页图片交给视觉模型逐字转录
// ---------------------------------------------------------------------------

export const visionOcrRequestSchema = z.object({
  page: z.number().int().positive().max(50),
  media_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  /** base64，不含 data: 前缀；客户端会压缩到 1600px / JPEG。 */
  data: z.string().min(1).max(2_500_000),
});

export type VisionOcrRequest = z.infer<typeof visionOcrRequestSchema>;

export const visionOcrResponseSchema = z.object({
  page: z.number().int().positive(),
  text: z.string().min(1).max(20_000),
  mode: z.enum(["ai"]),
  warnings: z.array(z.string()).max(20),
  generated_at: z.string(),
});

export type VisionOcrResponse = z.infer<typeof visionOcrResponseSchema>;

export const fieldMappingSchema = z.object({
  field_id: z.string().min(1),
  label: z.string().min(1),
  value: z.string().max(4_000).nullable(),
  source: z.enum(["profile", "material", "user", "manual"]),
  confidence: z.number().min(0).max(1),
  status: z.enum(["fill", "review", "manual"]),
  /** 是否为按 JD 优化后的主观描述；事实字段永远为 false/未设置。 */
  optimized: z.boolean().optional(),
  reason: z.string().max(300).optional(),
});

export type FieldMapping = z.infer<typeof fieldMappingSchema>;

export const formFillPlanSchema = z.object({
  job_id: z.string().nullable(),
  fields: z.array(fieldMappingSchema).max(300),
  generated_at: z.string(),
});

export type FormFillPlan = z.infer<typeof formFillPlanSchema>;

export const formFillItemSchema = z.object({
  field_id: z.string().min(1),
  selector: z.string().min(1).max(1_000),
  type: formFieldTypeSchema,
  control: z.enum(["native", "custom"]).default("native"),
  value: z.string().max(4_000),
  options: z.array(z.string().max(300)).max(100).default([]),
});

export type FormFillItem = z.infer<typeof formFillItemSchema>;

export const formFillRequestSchema = z.object({
  fields: z.array(formFillItemSchema).max(300),
});

export type FormFillRequest = z.infer<typeof formFillRequestSchema>;

export const formFillResultSchema = z.object({
  results: z
    .array(
      z.object({
        field_id: z.string().min(1),
        status: z.enum(["filled", "verified", "failed", "manual", "skipped"]),
        value: z.string().max(4_000).nullable(),
        message: z.string().max(300).optional(),
      }),
    )
    .max(300),
  verified: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  manual: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  generated_at: z.string(),
});

export type FormFillResult = z.infer<typeof formFillResultSchema>;

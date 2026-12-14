import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  CollectionState,
  FollowUpAnswer,
  FormAddAction,
  FormDescribeResponse,
  FormFillItem,
  FormFillPlan,
  FormFillResult,
  FormScanResponse,
  FormSectionKind,
  JdAnalyzeResponse,
  JobDetail,
  JobPosting,
  MaterialGenerateResponse,
  Recommendation,
  RecommendationProfile,
  StructuredEducation,
  StructuredExperience,
  StructuredProfile,
} from "@fitproof/contracts";
import {
  FOUR_STATE_LABELS,
  REQUIREMENT_TYPE_LABELS,
  buildFillItems,
  buildFormFillPlan,
  dedupeJobs,
  hasMatchEvidence,
  rankRecommendations,
  summarizePlan,
  type FormProfile,
  type MatchProfile,
} from "@fitproof/domain";
import type { PageInfo, PageType } from "./lib/page-context";
import { getActivePageInfo, openTab, openWorkbench, probeActivePage } from "./lib/chrome";
import { analyzeJob, checkHealth, generateMaterial, matchFormFields, recommendJobs, understandForm } from "./lib/api";
import {
  loadAnalysis,
  loadEvidenceAnswers,
  saveAnalysis,
  saveEvidenceAnswers,
} from "./lib/analysis-store";
import { loadMaterial, saveMaterial, savePreview } from "./lib/material-store";
import { loadCollectedJobs, loadRecommendations, saveCollectedJobs, saveRecommendations } from "./lib/job-store";
import { loadProfile, type ProfileSummary } from "./lib/profile";
import { loadStructuredProfile } from "./lib/structured-profile";
import { applyFormUnderstanding } from "./lib/form-understand";
import { buildMatchSources } from "./lib/form-sources";
import { applyFormMatches, isSubjectiveFormField } from "./lib/form-match";
import { getActiveTab, loadTabState, saveTabState } from "./lib/sidepanel-state";
import { vault } from "./lib/vault";
import { Icon, Logo, StatusPill } from "./components/ui";
import "./styles/app.css";
import "./styles/sidepanel.css";

type VaultStatus = "loading" | "missing" | "locked" | "unlocked";
type StepId =
  | "collect"
  | "recommend"
  | "diagnose"
  | "materials"
  | "apply"
  | "scan"
  | "fill"
  | "verify"
  | "read";

interface Step {
  id: StepId;
  label: string;
}

const PAGE_LABELS: Record<PageType, string> = {
  job_list: "岗位列表",
  job_detail: "职位详情",
  application_form: "网申表单",
  unknown: "未识别页面",
};

const MATERIAL_SECTION_LABELS: Record<
  MaterialGenerateResponse["diff"][number]["section"],
  string
> = {
  education: "教育",
  experience: "实习 / 工作",
  project: "项目",
  skill: "技能",
  preference: "求职意向",
};

const STEPS: Record<PageType, Step[]> = {
  job_list: [
    { id: "collect", label: "采集" },
    { id: "recommend", label: "推荐" },
  ],
  job_detail: [
    { id: "diagnose", label: "诊断" },
    { id: "materials", label: "材料" },
    { id: "apply", label: "网申" },
  ],
  application_form: [
    { id: "scan", label: "扫描" },
    { id: "fill", label: "填写" },
    { id: "verify", label: "回读" },
  ],
  unknown: [{ id: "read", label: "通用读取" }],
};

const MOCK_JOBS = [
  {
    title: "产品运营实习生 - AI 工具运营",
    score: 92,
    location: "上海",
    published: "12-08",
    deadline: "2027-01-15",
    url: "https://jobs.bytedance.com/campus/position/7716808470288566533/detail",
  },
  {
    title: "用户运营实习生 - 抖音直播",
    score: 87,
    location: "深圳、北京",
    published: "12-04",
    deadline: "2027-01-15",
    url: "https://jobs.bytedance.com/campus/position/7715365673125988613/detail",
  },
  {
    title: "行业运营（美妆日化服饰）实习生",
    score: 76,
    location: "上海",
    published: "12-02",
    deadline: "未标注",
    url: "https://jobs.bytedance.com/campus/position/7714635577396513077/detail",
  },
];

const PREVIEW_PAGES: Record<string, PageInfo> = {
  job_list: {
    title: "产品运营实习生 · 岗位列表",
    url: "https://jobs.bytedance.com/campus/position",
    host: "jobs.bytedance.com",
    pageType: "job_list",
    adapter: "bytedance_campus",
    matched: true,
  },
  job_detail: {
    title: "产品运营实习生 · 用户增长方向",
    url: "https://jobs.bytedance.com/campus/position/7716808470288566533/detail",
    host: "jobs.bytedance.com",
    pageType: "job_detail",
    adapter: "bytedance_campus",
    matched: true,
    jobId: "7716808470288566533",
    company: "字节跳动",
  },
  application_form: {
    title: "产品运营实习生 · 网申表单",
    url: "https://jobs.bytedance.com/campus/position/7716808470288566533/apply",
    host: "jobs.bytedance.com",
    pageType: "application_form",
    adapter: "bytedance_campus",
    matched: true,
    jobId: "7716808470288566533",
    company: "字节跳动",
  },
  unknown: {
    title: "通用页面 · 未识别",
    url: "https://example.com/job",
    host: "example.com",
    pageType: "unknown",
    adapter: "generic",
    matched: false,
  },
};

/** 字节表单里的数组字段 → 对应的结构化区块类型。 */
const BLOCK_GROUP_KIND: Record<string, FormSectionKind> = {
  education_list: "education",
  internship_list: "internship",
  career_list: "work",
  project_list: "project",
  works_list: "works",
};

const SUBJECTIVE_LABEL =
  /描述|职责|内容|经历|项目|科研|论文|成果|自我介绍|为什么|规划|开放题|自荐|工作内容|研究/;

function scoreClass(score: number) {
  if (score >= 80) return "sp-score--high";
  if (score >= 60) return "sp-score--medium";
  return "sp-score--low";
}

function profileToMatch(profile: ProfileSummary): MatchProfile {
  return {
    degree: profile.degree,
    major: profile.major,
    education: profile.education,
    experiences: profile.experiences,
    projects: profile.projects,
    skills: profile.skills,
    preferences: profile.preferences,
    other: profile.other,
  };
}

/** 只发送与岗位相关的画像字段，不发送姓名/电话/邮箱/证件号/住址。 */
function profileToRecommendationProfile(profile: ProfileSummary): RecommendationProfile {
  return {
    degree: profile.degree,
    major: profile.major,
    school: profile.school,
    graduation_year: profile.graduation_year,
    education: profile.education,
    experiences: profile.experiences,
    projects: profile.projects,
    skills: profile.skills,
    preferences: profile.preferences,
    other: profile.other,
  };
}

function formProfile(profile: ProfileSummary): FormProfile {
  return {
    name: profile.name,
    degree: profile.degree,
    major: profile.major,
    school: profile.school,
    graduation_year: profile.graduation_year,
    contact: profile.contact,
    education: profile.education,
    experiences: profile.experiences,
    projects: profile.projects,
    skills: profile.skills,
    preferences: profile.preferences,
    other: profile.other,
    facts: profile.facts.map((fact) => ({
      label: fact.label,
      value: fact.value,
      category: fact.category,
    })),
  };
}

function educationFormProfile(base: FormProfile, entry: StructuredEducation): FormProfile {
  return {
    ...base,
    block_kind: "education",
    school: entry.school ?? base.school,
    degree: entry.degree ?? base.degree,
    major: entry.major ?? base.major,
    college: entry.college,
    lab: entry.lab,
    field: entry.field,
    mentor: entry.mentor,
    start: entry.start,
    end: entry.end,
    organization: null,
    title: null,
    department: null,
    location: null,
    description: entry.summary,
    link: null,
    education: entry.summary ? [entry.summary] : [],
    experiences: [],
    projects: [],
  };
}

function experienceFormProfile(
  base: FormProfile,
  entry: StructuredExperience,
  kind: StructuredExperience["kind"],
): FormProfile {
  return {
    ...base,
    block_kind:
      kind === "project" ? "project" : kind === "works" ? "works" : "experience",
    school: null,
    degree: null,
    major: null,
    college: null,
    lab: null,
    field: null,
    mentor: null,
    start: entry.start,
    end: entry.end,
    organization: entry.organization,
    title: entry.title,
    department: entry.department,
    location: entry.location,
    description: entry.description,
    link: entry.link,
    education: [],
    experiences: entry.description ? [entry.description] : [],
    projects:
      entry.kind === "project" && entry.description ? [entry.description] : [],
  };
}

/** 按扫描出的区块，把每一段教育/经历映射到对应的结构化条目。 */
function planFromSections(
  response: FormScanResponse,
  profile: FormProfile,
  material: MaterialGenerateResponse | null,
  structured: StructuredProfile | null,
  jobId: string | null,
): FormFillPlan {
  const base: FormProfile = { ...profile, block_kind: "basic" };
  if (!structured || response.sections.length === 0) {
    return buildFormFillPlan(response.fields, base, material, jobId);
  }

  const mappings: FormFillPlan["fields"] = [];
  const used = new Set<string>();
  const counters = new Map<string, number>();

  const addBlock = (fields: FormScanResponse["fields"], blockProfile: FormProfile) => {
    const plan = buildFormFillPlan(fields, blockProfile, material, jobId);
    mappings.push(...plan.fields);
    fields.forEach((field) => used.add(field.field_id));
  };

  for (const section of response.sections) {
    for (const block of section.blocks) {
      // 同一个分区里可能混有多个数组（作品区还包含证书/语言/社交账号）。
      // 以卡片所属的数组字段为准，未知数组按人工处理。
      const blockKind: FormSectionKind = block.group
        ? (BLOCK_GROUP_KIND[block.group] ?? "other")
        : section.kind;

      if (blockKind === "basic" || blockKind === "other") {
        addBlock(block.fields, base);
        continue;
      }

      const index = counters.get(blockKind) ?? 0;
      counters.set(blockKind, index + 1);

      let blockProfile = base;
      if (blockKind === "education") {
        const entry = structured.education[index];
        if (entry) blockProfile = educationFormProfile(base, entry);
      } else {
        const entries = structured.experiences.filter(
          (entry) => entry.kind === blockKind,
        );
        const entry = entries[index];
        if (entry) blockProfile = experienceFormProfile(base, entry, blockKind);
      }
      addBlock(block.fields, blockProfile);
    }
  }

  const rest = response.fields.filter((field) => !used.has(field.field_id));
  if (rest.length > 0) addBlock(rest, base);

  return {
    job_id: jobId,
    fields: mappings,
    generated_at: new Date().toISOString(),
  };
}

function collectionStatusLabel(state: CollectionState | null | undefined): string {
  switch (state?.status) {
    case "running":
      return "采集中…";
    case "paused":
      return "已暂停";
    case "completed":
      return "已完成";
    case "cancelled":
      return "已取消";
    case "failed":
      return "已停止";
    case "idle":
    default:
      return "尚未开始";
  }
}

export default function SidePanelView() {
  const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
  const [tabId, setTabId] = useState<number | null>(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>("loading");
  const [loading, setLoading] = useState(true);
  const [activeStep, setActiveStep] = useState<StepId>("collect");
  const [collecting, setCollecting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [expandedRequirement, setExpandedRequirement] = useState<string | null>(null);
  const [jdText, setJdText] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [collection, setCollection] = useState<{
    state: CollectionState;
    jobs: JobPosting[];
  } | null>(null);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [recommendBusy, setRecommendBusy] = useState(false);
  const [recommendMode, setRecommendMode] = useState<"ai" | "keyword" | null>(null);
  const [recommendWarning, setRecommendWarning] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [jobDetail, setJobDetail] = useState<JobDetail | null>(null);
  const [analysis, setAnalysis] = useState<JdAnalyzeResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [savedAnswers, setSavedAnswers] = useState<FollowUpAnswer[]>([]);
  const [material, setMaterial] = useState<MaterialGenerateResponse | null>(null);
  const [materialBusy, setMaterialBusy] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [openAnswers, setOpenAnswers] = useState<Record<number, string>>({});
  const [formScan, setFormScan] = useState<FormScanResponse | null>(null);
  const [formPlan, setFormPlan] = useState<FormFillPlan | null>(null);
  const [formResult, setFormResult] = useState<FormFillResult | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [understanding, setUnderstanding] = useState(false);
  const [understandError, setUnderstandError] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [optimizeFilling, setOptimizeFilling] = useState(true);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [approvedFields, setApprovedFields] = useState<Set<string>>(new Set());
  const [fillItems, setFillItems] = useState<FormFillItem[]>([]);
  const finalizingRef = useRef(false);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2600);
  };

  function profileMissingMessage(): string {
    return vault.isUnlocked
      ? "资料库里还没有个人画像，请先在工作台导入简历并确认事实"
      : "请先在侧边栏顶部解锁资料库（工作台的解锁状态不会同步到侧边栏）";
  }

  /**
   * 侧边栏是独立文档，vault 密钥不跨文档共享；而且工作台可能刚刚生成了
   * 新画像。执行动作前重新读一次，避免把“未解锁”误报成“没有画像”。
   */
  async function resolveProfile(): Promise<ProfileSummary | null> {
    if (!vault.isUnlocked) return profile;
    try {
      const summary = await loadProfile();
      if (summary) {
        setProfile(summary);
        return summary;
      }
    } catch {
      // 读取过程中锁定等情况：回退到内存中的画像。
    }
    return profile;
  }

  const previewPage = useMemo(() => {
    const key = new URLSearchParams(window.location.search).get("preview");
    return key ? PREVIEW_PAGES[key] ?? null : null;
  }, []);

  const hydrate = useCallback(async () => {
    if (previewPage) return;
    setLoading(true);
    try {
      const [tab, info, health, exists] = await Promise.all([
        getActiveTab(),
        getActivePageInfo(),
        checkHealth(),
        vault.exists(),
      ]);
      setTabId(tab?.id ?? null);
      setPageInfo(info);
      setApiOnline(health.ok);
      setVaultStatus(exists ? (vault.isUnlocked ? "unlocked" : "locked") : "missing");

      const steps = info ? STEPS[info.pageType] : STEPS.unknown;
      const saved = tab ? await loadTabState(tab.id) : null;
      const samePage = Boolean(saved && info && saved.url === info.url);
      const restored = samePage
        ? steps.find((step) => step.id === saved?.activeStep)?.id
        : undefined;
      setActiveStep(restored ?? steps[0]?.id ?? "read");
      if (samePage) setJdText(saved?.jdText ?? "");

      const summary = vault.isUnlocked ? await loadProfile() : null;
      setProfile(summary);

      const stored = await loadCollectedJobs("bytedance_campus");
      if (stored) {
        setCollection({
          state: {
            status: "idle",
            adapter: "bytedance_campus",
            page: 0,
            collected: stored.jobs.length,
            duplicates: 0,
            message: null,
            started_at: null,
            finished_at: stored.updated_at,
            warnings: [],
          },
          jobs: stored.jobs,
        });
      }

      const storedRecommendations = vault.isUnlocked ? await loadRecommendations() : null;
      if (storedRecommendations) {
        setRecommendations(storedRecommendations.items);
        setRecommendMode(storedRecommendations.mode ?? "keyword");
        setRecommendWarning(storedRecommendations.warnings?.[0] ?? null);
      }

      if (
        tab?.id &&
        (info?.pageType === "job_detail" || info?.pageType === "application_form")
      ) {
        let detail: JobDetail | null = null;
        if (info.pageType === "job_detail") {
          const detailResponse = await sendToTab<{ job: JobDetail | null }>(
            tab.id,
            "fitproof:job-detail",
          );
          detail = detailResponse?.job ?? null;
          if (detail) setJobDetail(detail);
        }

        let jobId: string | null = info.jobId ?? detail?.job_id ?? null;
        if (!jobId && info.pageType === "application_form") {
          try {
            const stored = await chrome.storage.session.get("fitproof:last-apply-job");
            jobId = (stored["fitproof:last-apply-job"] as string | undefined) ?? null;
          } catch {
            // session 存储不可用时忽略。
          }
        }
        if (jobId && vault.isUnlocked) {
          const [storedAnalysis, storedAnswers, storedMaterial] = await Promise.all([
            info.pageType === "job_detail" ? loadAnalysis(jobId) : Promise.resolve(null),
            info.pageType === "job_detail" ? loadEvidenceAnswers(jobId) : Promise.resolve([]),
            loadMaterial(jobId),
          ]);
          if (storedAnalysis) setAnalysis(storedAnalysis);
          if (storedAnswers.length) setSavedAnswers(storedAnswers);
          if (storedMaterial) {
            setMaterial(storedMaterial);
            setOpenAnswers(
              Object.fromEntries(
                storedMaterial.open_questions.map((question, index) => [index, question.answer]),
              ),
            );
          }
        }
      }

      if (tab?.id && info?.adapter === "bytedance_campus" && info.pageType === "job_list") {
        const live = await sendToTab<{ state: CollectionState }>(
          tab.id,
          "fitproof:collect-status",
        );
        if (live) {
          setCollection((current) => ({ state: live.state, jobs: current?.jobs ?? [] }));
          if (live.state.status === "running" || live.state.status === "paused") {
            setActiveStep("collect");
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [previewPage]);

  useEffect(() => {
    if (!previewPage) {
      void hydrate();
      return;
    }
    setPageInfo(previewPage);
    setActiveStep(STEPS[previewPage.pageType][0]?.id ?? "read");
    setLoading(false);
    void (async () => {
      const health = await checkHealth();
      setApiOnline(health.ok);
      const exists = await vault.exists();
      setVaultStatus(exists ? (vault.isUnlocked ? "unlocked" : "locked") : "missing");
    })();
  }, [previewPage, hydrate]);

  // 每个标签页独立保存步骤与草稿；切换标签页时恢复对应上下文。
  useEffect(() => {
    if (previewPage || tabId === null || !pageInfo) return;
    const timer = window.setTimeout(() => {
      void saveTabState({
        tabId,
        url: pageInfo.url,
        pageType: pageInfo.pageType,
        activeStep,
        jdText,
        updated_at: new Date().toISOString(),
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [tabId, pageInfo, activeStep, jdText, previewPage]);

  useEffect(() => {
    if (previewPage || typeof chrome === "undefined" || !chrome.tabs) return;
    const onActivated = () => void hydrate();
    const onUpdated = (_tabId: number, changeInfo: { status?: string; url?: string }) => {
      if (changeInfo.status === "complete" || changeInfo.url) void hydrate();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [hydrate, previewPage]);

  // 工作台可能刚生成画像；侧边栏回到前台时重新读一次，避免一直持有旧的 null。
  useEffect(() => {
    if (previewPage) return;
    const refreshProfile = () => {
      if (!vault.isUnlocked) return;
      void loadProfile()
        .then((summary) => {
          if (summary) setProfile(summary);
        })
        .catch(() => undefined);
    };
    const onVisible = () => {
      if (!document.hidden) refreshProfile();
    };
    window.addEventListener("focus", refreshProfile);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refreshProfile);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [previewPage]);

  const pageType: PageType = pageInfo?.pageType ?? "unknown";
  const steps = STEPS[pageType];
  const pageLabel = PAGE_LABELS[pageType];
  const matched = pageInfo?.matched ?? false;

  const collectionPercent =
    collection?.state.status === "completed" ||
    collection?.state.status === "failed" ||
    collection?.state.status === "cancelled"
      ? 100
      : Math.min(100, Math.round(((collection?.state.collected ?? 0) / 300) * 100));
  const profileReady = profile ? hasMatchEvidence(profileToMatch(profile)) : false;
  const formSummary = formPlan ? summarizePlan(formPlan) : null;
  const planGroups = useMemo(() => {
    if (!formPlan) return [];
    const byId = new Map(formPlan.fields.map((field) => [field.field_id, field]));
    const seen = new Set<string>();
    const groups: Array<{
      key: string;
      title: string;
      blocks: Array<{ key: string; label: string; mappings: FormFillPlan["fields"] }>;
      addActions: FormAddAction[];
    }> = [];

    for (const section of formScan?.sections ?? []) {
      const blocks = section.blocks
        .map((block) => {
          const mappings = block.fields
            .map((field) => byId.get(field.field_id))
            .filter((mapping): mapping is FormFillPlan["fields"][number] =>
              Boolean(mapping),
            );
          mappings.forEach((mapping) => seen.add(mapping.field_id));
          return { key: block.block_id, label: block.label, mappings };
        })
        .filter((block) => block.mappings.length > 0);
      if (
        blocks.length > 0 ||
        section.add_actions.length > 0 ||
        section.blocks.length > 0
      ) {
        groups.push({
          key: section.section_id,
          title: section.title,
          blocks,
          addActions: section.add_actions,
        });
      }
    }

    const rest = formPlan.fields.filter((field) => !seen.has(field.field_id));
    if (rest.length > 0) {
      groups.push({
        key: "rest",
        title: "其他字段",
        blocks: [{ key: "rest-block", label: "", mappings: rest }],
        addActions: [],
      });
    }
    if (groups.length === 0 && formPlan.fields.length > 0) {
      groups.push({
        key: "all",
        title: "表单字段",
        blocks: [{ key: "all-block", label: "", mappings: formPlan.fields }],
        addActions: [],
      });
    }
    return groups;
  }, [formPlan, formScan]);
  const hasGroupAddActions = planGroups.some((group) => group.addActions.length > 0);
  const manualFormFields =
    formPlan?.fields.filter((field) => field.status === "manual") ?? [];
  const skippedFormFields = formPlan
    ? formPlan.fields.filter(
        (field) =>
          field.status !== "manual" &&
          !fillItems.some((item) => item.field_id === field.field_id),
      )
    : [];

  const stepTitle = useMemo(() => {
    return steps.find((step) => step.id === activeStep)?.label ?? "工作流";
  }, [steps, activeStep]);

  async function handleProbe() {
    const info = await probeActivePage();
    if (!info) {
      notify("未能读取当前页面");
      return;
    }
    setPageInfo(info);
    setActiveStep(STEPS[info.pageType][0]?.id ?? "read");
    notify(info.matched ? `已识别 · ${PAGE_LABELS[info.pageType]}` : "通用模式：可粘贴 JD 解析");
  }

  async function handleUnlock(event: FormEvent) {
    event.preventDefault();
    if (!unlockPassphrase) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await vault.unlock(unlockPassphrase);
      setVaultStatus("unlocked");
      setUnlockPassphrase("");

      const summary = await loadProfile();
      setProfile(summary);

      if (pageInfo?.pageType === "job_detail" || pageInfo?.pageType === "application_form") {
        if (pageInfo.pageType === "job_detail") void loadJobDetail();
        let jobId: string | null = pageInfo.jobId ?? jobDetail?.job_id ?? null;
        if (!jobId && pageInfo.pageType === "application_form") {
          try {
            const stored = await chrome.storage.session.get("fitproof:last-apply-job");
            jobId = (stored["fitproof:last-apply-job"] as string | undefined) ?? null;
          } catch {
            // session 存储不可用时忽略。
          }
        }
        if (jobId) {
          const [storedAnalysis, storedAnswers, storedMaterial] = await Promise.all([
            pageInfo.pageType === "job_detail" ? loadAnalysis(jobId) : Promise.resolve(null),
            pageInfo.pageType === "job_detail" ? loadEvidenceAnswers(jobId) : Promise.resolve([]),
            loadMaterial(jobId),
          ]);
          if (storedAnalysis) setAnalysis(storedAnalysis);
          if (storedAnswers.length) setSavedAnswers(storedAnswers);
          if (storedMaterial) {
            setMaterial(storedMaterial);
            setOpenAnswers(
              Object.fromEntries(
                storedMaterial.open_questions.map((question, index) => [index, question.answer]),
              ),
            );
          }
        }
      }

      if (summary && collection?.jobs.length) {
        void generateRecommendations(summary, collection.jobs);
      }
      notify("资料库已解锁");
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setUnlockError(
        code === "INVALID_PASSPHRASE"
          ? "口令不正确。"
          : code === "VAULT_MISSING"
            ? "本地资料库不存在，请先在工作台创建。"
            : error instanceof Error
              ? error.message
              : "解锁失败，请重试。",
      );
    } finally {
      setUnlockBusy(false);
    }
  }

  function sendToTab<T>(
    id: number,
    type: string,
    payload: Record<string, unknown> = {},
  ): Promise<T | null> {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.tabs) {
        resolve(null);
        return;
      }
      chrome.tabs.sendMessage(id, { type, ...payload }, (response) => {
        if (chrome.runtime.lastError || !response) {
          resolve(null);
          return;
        }
        resolve(response as T);
      });
    });
  }

  async function finalizeCollection(id: number): Promise<void> {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    try {
      const response = await sendToTab<{ state: CollectionState; jobs: JobPosting[] }>(
        id,
        "fitproof:collect-jobs",
      );
      if (!response) return;

      const jobs = dedupeJobs(response.jobs);
      setCollection({ state: response.state, jobs });
      setCollecting(false);
      await saveCollectedJobs("bytedance_campus", jobs);

      const summary = await resolveProfile();
      notify(`采集完成 · ${jobs.length} 个岗位`);
      if (summary && jobs.length) {
        void generateRecommendations(summary, jobs);
      }
    } finally {
      finalizingRef.current = false;
    }
  }

  // 采集运行中轮询进度；终态时拉取一次岗位并生成推荐。
  useEffect(() => {
    if (previewPage || tabId === null) return;
    const status = collection?.state.status;
    if (status !== "running" && status !== "paused") return;

    const timer = window.setInterval(() => {
      void (async () => {
        const response = await sendToTab<{ state: CollectionState }>(
          tabId,
          "fitproof:collect-status",
        );
        if (!response) return;
        setCollection((current) => ({ state: response.state, jobs: current?.jobs ?? [] }));
        if (
          response.state.status === "completed" ||
          response.state.status === "failed" ||
          response.state.status === "cancelled"
        ) {
          await finalizeCollection(tabId);
        }
      })();
    }, 700);
    return () => window.clearInterval(timer);
  }, [collection?.state.status, previewPage, tabId]);

  async function handleCollect() {
    if (previewPage) {
      simulateCollect();
      return;
    }
    if (collecting) return;
    if (
      !tabId ||
      pageInfo?.adapter !== "bytedance_campus" ||
      pageInfo?.pageType !== "job_list"
    ) {
      notify("请先打开字节校招岗位列表页");
      return;
    }

    finalizingRef.current = false;
    setCollecting(true);
    // 显式「重新采集」= 从当前筛选条件重新开始，不合并上一次的本地结果。
    setCollection(null);
    setRecommendations([]);
    setRecommendMode(null);
    setRecommendWarning(null);
    if (vault.isUnlocked) {
      await saveRecommendations({
        adapter: "bytedance_campus",
        profile_updated_at: profile?.updated_at ?? null,
        generated_at: new Date().toISOString(),
        items: [],
        mode: "keyword",
        warnings: [],
      });
    }

    const response = await sendToTab<{ state: CollectionState }>(
      tabId,
      "fitproof:collect-start",
      { reset: true },
    );
    if (!response) {
      setCollecting(false);
      notify("无法连接当前页面，请刷新页面后重试");
      return;
    }
    setCollection({ state: response.state, jobs: [] });
    notify("已开始采集 · 自动翻页");
  }

  async function handleCollectionCommand(
    type: "fitproof:collect-pause" | "fitproof:collect-resume" | "fitproof:collect-stop",
  ) {
    if (!tabId) return;
    const response = await sendToTab<{ state: CollectionState }>(tabId, type);
    if (!response) return;
    setCollection((current) => ({ state: response.state, jobs: current?.jobs ?? [] }));
    if (response.state.status === "cancelled") {
      await finalizeCollection(tabId);
    }
  }

  async function generateRecommendations(
    summary: ProfileSummary,
    jobs: JobPosting[],
  ): Promise<void> {
    const matchProfile = profileToMatch(summary);
    if (!hasMatchEvidence(matchProfile)) {
      setRecommendations([]);
      setRecommendMode(null);
      setRecommendWarning(
        "画像证据不足：请在工作台确认技能、经历、项目或求职意向，再重新生成推荐。",
      );
      return;
    }

    setRecommendBusy(true);
    setRecommendations([]);
    setRecommendWarning(null);
    try {
      const result = await recommendJobs({
        profile: profileToRecommendationProfile(summary),
        jobs,
        limit: 10,
      });
      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "AI 推荐失败");
      }

      setRecommendations(result.data.items);
      setRecommendMode(result.data.mode);
      setRecommendWarning(
        result.data.degraded ? "AI 语义排序不可用，已回退关键词匹配。" : null,
      );
      await saveRecommendations({
        adapter: "bytedance_campus",
        profile_updated_at: summary.updated_at,
        generated_at: result.data.generated_at,
        items: result.data.items,
        mode: result.data.mode,
        warnings: result.data.warnings,
      });
    } catch (error) {
      const items = rankRecommendations(jobs, matchProfile, 10);
      setRecommendations(items);
      setRecommendMode("keyword");
      setRecommendWarning(
        `AI 语义排序失败：${
          error instanceof Error ? error.message : "未知错误"
        }；已回退关键词。`,
      );
      try {
        await saveRecommendations({
          adapter: "bytedance_campus",
          profile_updated_at: summary.updated_at,
          generated_at: new Date().toISOString(),
          items,
          mode: "keyword",
          warnings: ["AI_FAILED"],
        });
      } catch {
        // 资料库锁定等情况忽略；结果仍在内存中。
      }
    } finally {
      setRecommendBusy(false);
    }
  }

  async function handleGenerateRecommendations() {
    const summary = await resolveProfile();
    if (!summary) {
      notify(profileMissingMessage());
      return;
    }
    const jobs = collection?.jobs ?? [];
    if (!jobs.length) {
      notify("请先在「采集」步骤采集岗位");
      return;
    }
    await generateRecommendations(summary, jobs);
    notify("推荐已更新");
  }

  async function loadJobDetail(): Promise<JobDetail | null> {
    if (jobDetail) return jobDetail;
    if (!tabId) return null;
    const response = await sendToTab<{ job: JobDetail | null }>(tabId, "fitproof:job-detail");
    const detail = response?.job ?? null;
    if (detail) setJobDetail(detail);
    return detail;
  }

  function evidenceLabel(id: string): string {
    if (id.startsWith("answer-")) {
      const index = Number(id.slice("answer-".length)) - 1;
      return `追问回答 · ${savedAnswers[index]?.answer ?? ""}`;
    }
    const fact = profile?.facts.find((item) => item.fact_id === id);
    return fact ? `${fact.label} · ${fact.value}` : id;
  }

  async function runAnalysis(
    detail: JobDetail,
    summary: ProfileSummary,
    followUpAnswers: FollowUpAnswer[],
  ): Promise<void> {
    setAnalyzing(true);
    setAnalysisError(null);
    setAnalysis(null);
    try {
      const facts = summary.facts
        .filter((fact) => fact.category !== "basic")
        .map((fact) => ({
          fact_id: fact.fact_id,
          category: fact.category,
          label: fact.label,
          value: fact.value,
          quote: fact.quote,
        }));

      const result = await analyzeJob({
        job: detail,
        profile: profileToRecommendationProfile(summary),
        facts,
        follow_up_answers: followUpAnswers,
      });

      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "诊断失败");
      }

      setAnalysis(result.data);
      setAnswers({});
      await saveAnalysis(detail.job_id, result.data);
      notify(`诊断完成 · 覆盖度 ${result.data.coverage}%`);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : "诊断失败，请重试。");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleAnalyze() {
    const summary = await resolveProfile();
    if (!summary) {
      notify(profileMissingMessage());
      return;
    }
    const detail = await loadJobDetail();
    if (!detail) {
      setAnalysisError("未读取到当前岗位 JD。请刷新详情页后重试。");
      return;
    }
    await runAnalysis(detail, summary, savedAnswers);
  }

  async function handleConfirmAnswers() {
    if (!analysis || !jobDetail) return;
    const summary = await resolveProfile();
    if (!summary) {
      notify(profileMissingMessage());
      return;
    }

    const next = (analysis.follow_ups ?? [])
      .map((question) => ({
        requirement_id: question.requirement_id,
        answer: (answers[question.requirement_id] ?? "").trim(),
      }))
      .filter((item) => item.answer.length > 0);

    if (next.length === 0) {
      notify("请先填写至少一个追问回答");
      return;
    }

    const merged = [
      ...savedAnswers.filter(
        (saved) => !next.some((item) => item.requirement_id === saved.requirement_id),
      ),
      ...next,
    ];
    setSavedAnswers(merged);
    await saveEvidenceAnswers(jobDetail.job_id, merged);
    await runAnalysis(jobDetail, summary, merged);
  }

  async function handleClearAnswers() {
    if (!jobDetail) return;
    const summary = await resolveProfile();
    if (!summary) {
      notify(profileMissingMessage());
      return;
    }
    setSavedAnswers([]);
    setAnswers({});
    await saveEvidenceAnswers(jobDetail.job_id, []);
    await runAnalysis(jobDetail, summary, []);
    notify("已清除追问回答，重新诊断");
  }

  async function handleGenerateMaterial() {
    const summary = await resolveProfile();
    if (!summary) {
      notify(profileMissingMessage());
      return;
    }
    const detail = jobDetail ?? (await loadJobDetail());
    if (!detail) {
      setMaterialError("未读取到当前岗位 JD。请刷新详情页后重试。");
      return;
    }
    if (!analysis) {
      notify("请先在「诊断」完成四态证据匹配");
      return;
    }

    setMaterialBusy(true);
    setMaterialError(null);
    try {
      const facts = summary.facts
        .filter((fact) => fact.category !== "basic")
        .map((fact) => ({
          fact_id: fact.fact_id,
          category: fact.category,
          label: fact.label,
          value: fact.value,
          quote: fact.quote,
        }));

      const result = await generateMaterial({
        job: detail,
        profile: profileToRecommendationProfile(summary),
        facts,
        analysis,
      });
      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "生成材料失败");
      }

      const withIdentity: MaterialGenerateResponse = {
        ...result.data,
        tailored_resume: {
          ...result.data.tailored_resume,
          name: summary.name ?? result.data.tailored_resume.name,
          contact: {
            phone: summary.contact.phone,
            email: summary.contact.email,
            location: summary.contact.address,
          },
        },
      };

      setMaterial(withIdentity);
      setOpenAnswers(
        Object.fromEntries(
          withIdentity.open_questions.map((question, index) => [index, question.answer]),
        ),
      );
      await saveMaterial(detail.job_id, withIdentity);
      notify(
        `材料已生成 · ${withIdentity.diff.length} 条 diff / ${withIdentity.open_questions.length} 个开放题`,
      );
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "生成材料失败，请重试。");
    } finally {
      setMaterialBusy(false);
    }
  }

  async function handlePreview() {
    if (!material || !jobDetail) return;
    const token = await savePreview({
      resume: material.tailored_resume,
      job: {
        title: jobDetail.title,
        company: jobDetail.company,
        location: jobDetail.location,
      },
      generated_at: material.generated_at,
    });
    const url = chrome.runtime.getURL(`preview.html?token=${token}`);
    if (typeof chrome !== "undefined" && chrome.tabs) {
      await chrome.tabs.create({ url });
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify("已复制开放题草稿");
    } catch {
      notify("复制失败，请手动选择文本");
    }
  }

  function toggleApproved(fieldId: string) {
    setApprovedFields((current) => {
      const next = new Set(current);
      if (next.has(fieldId)) next.delete(fieldId);
      else next.add(fieldId);
      return next;
    });
  }

  function shouldUnderstandForm(response: FormScanResponse): boolean {
    const weak = response.fields.some(
      (field) =>
        field.label.startsWith("未命名字段") ||
        /(?:^|\s)字段\s*\d+$/.test(field.label) ||
        field.label.startsWith("表单字段"),
    );
    const noSections =
      response.sections.length === 0 ||
      response.sections.every((section) => section.kind === "other");
    return weak || noSections;
  }

  async function handleUnderstand(scan: FormScanResponse): Promise<void> {
    if (!tabId || understanding) return;
    if (!apiOnline) {
      setUnderstandError("本地 API 未连接，无法使用模型识别字段。");
      return;
    }
    setUnderstanding(true);
    setUnderstandError(null);
    try {
      const described = await sendToTab<FormDescribeResponse>(
        tabId,
        "fitproof:form-describe",
      );
      if (!described || described.fields.length === 0) {
        throw new Error("没有可识别的字段描述。");
      }
      const result = await understandForm({
        url: described.url,
        title: described.title,
        fields: described.fields,
      });
      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "模型识别失败。");
      }
      const merged = applyFormUnderstanding(scan, result.data);
      await applyFormScan(merged, { understand: false, silent: true });
      notify(`模型已识别 ${result.data.fields.length} 个字段（未发送填写值）`);
    } catch (error) {
      setUnderstandError(error instanceof Error ? error.message : "模型识别失败。");
    } finally {
      setUnderstanding(false);
    }
  }

  function shouldMatchPlan(plan: FormFillPlan): boolean {
    const unresolved = plan.fields.some(
      (field) => field.status === "manual" || !field.value?.trim(),
    );
    const subjective =
      optimizeFilling &&
      plan.fields.some((field) => SUBJECTIVE_LABEL.test(field.label));
    return unresolved || subjective;
  }

  /**
   * 对仍未填/人工的字段做“带来源”的模型匹配；
   * optimize=true 时，主观描述会按 JD 重写（事实字段仍只允许逐字匹配）。
   */
  async function handleMatch(
    plan: FormFillPlan,
    summary: ProfileSummary,
    structured: StructuredProfile | null,
    materialValue: MaterialGenerateResponse | null,
    optimize = optimizeFilling,
  ): Promise<void> {
    if (!tabId || matching) return;

    const unresolved = plan.fields.filter(
      (field) => field.status === "manual" || !field.value?.trim(),
    );
    const unresolvedIds = new Set(unresolved.map((field) => field.field_id));
    const targetIds = new Set(unresolvedIds);
    if (optimize) {
      for (const field of plan.fields) {
        if (SUBJECTIVE_LABEL.test(field.label)) targetIds.add(field.field_id);
      }
    }
    if (targetIds.size === 0) return;

    const sources = buildMatchSources(summary, structured, materialValue);
    if (sources.length === 0) return;
    if (!apiOnline) {
      setMatchError("本地 API 未连接，无法使用模型匹配资料。");
      return;
    }

    let analysisValue = analysis;
    if (!analysisValue && vault.isUnlocked) {
      let jobId = pageInfo?.jobId ?? null;
      if (pageInfo?.pageType === "application_form") {
        try {
          const stored = await chrome.storage.session.get("fitproof:last-apply-job");
          jobId =
            (stored["fitproof:last-apply-job"] as string | undefined) ?? jobId;
        } catch {
          // session 存储不可用时忽略。
        }
      }
      if (jobId) analysisValue = await loadAnalysis(jobId);
    }

    const job = jobDetail
      ? {
          title: jobDetail.title,
          description: jobDetail.description,
          requirements: jobDetail.requirements ?? "",
        }
      : analysisValue
        ? {
            title: pageInfo?.title ?? "目标岗位",
            description: analysisValue.requirements
              .map((requirement) => requirement.text)
              .join("\n"),
            requirements: analysisValue.requirements
              .filter(
                (requirement) =>
                  requirement.type === "hard" || requirement.type === "core",
              )
              .map((requirement) => requirement.text)
              .join("\n"),
          }
        : materialValue?.tailored_resume
          ? {
              title:
                materialValue.tailored_resume.headline ??
                pageInfo?.title ??
                "目标岗位",
              description: materialValue.tailored_resume.summary ?? "",
              requirements: materialValue.gaps
                .map((gap) => gap.text)
                .join("\n"),
            }
          : null;

    setMatching(true);
    setMatchError(null);
    try {
      const described = await sendToTab<FormDescribeResponse>(
        tabId,
        "fitproof:form-describe",
      );
      if (!described) throw new Error("无法读取字段描述。");
      const fields = described.fields.filter((field) => {
        if (!targetIds.has(field.field_id)) return false;
        if (
          optimize &&
          !unresolvedIds.has(field.field_id) &&
          !isSubjectiveFormField(field)
        ) {
          return false;
        }
        return true;
      });
      if (fields.length === 0) throw new Error("没有可匹配的字段。");

      const result = await matchFormFields({
        fields,
        sources,
        optimize,
        job,
      });
      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "模型匹配失败。");
      }
      if (result.data.matches.length === 0) {
        if (result.data.warnings[0]) setMatchError(result.data.warnings[0]);
        return;
      }

      const merged = applyFormMatches(plan, result.data, sources);
      const changed = merged.fields.filter(
        (field, index) => field.value !== plan.fields[index]?.value,
      ).length;

      setFormPlan(merged);
      setFieldValues((current) => {
        const next = { ...current };
        for (const field of merged.fields) {
          // AI 优化后的描述必须同步到输入框，否则填写时仍会用旧值。
          if (field.optimized && field.value) {
            next[field.field_id] = field.value;
          } else if (!next[field.field_id]?.trim() && field.value) {
            next[field.field_id] = field.value;
          }
        }
        return next;
      });
      setApprovedFields((current) => {
        const next = new Set(current);
        for (const field of merged.fields) {
          if (field.optimized) {
            // 优化后的描述必须重新批准，避免旧勾选直接写入改写内容。
            next.delete(field.field_id);
          } else if (field.status === "fill" && field.value?.trim()) {
            next.add(field.field_id);
          }
        }
        return next;
      });
      if (changed > 0) {
        notify(
          optimize
            ? `AI 匹配/优化了 ${changed} 个字段（带来源，优化项需审核）`
            : `AI 匹配了 ${changed} 个字段（带来源，可审核）`,
        );
      }
    } catch (error) {
      setMatchError(error instanceof Error ? error.message : "模型匹配失败。");
    } finally {
      setMatching(false);
    }
  }

  async function applyFormScan(
    response: FormScanResponse,
    options: { understand?: boolean; match?: boolean; silent?: boolean } = {},
  ): Promise<void> {
    const summary = await resolveProfile();
    if (!summary) {
      // 未解锁/没有画像时不写入 formScan，保证「扫描」按钮还能再次出现。
      setFormScan(null);
      setFormPlan(null);
      setFormError(`${profileMissingMessage()}。`);
      return;
    }

    setFormScan(response);
    setFormError(null);
    const jobId = pageInfo?.jobId ?? null;
    let materialValue = material;
    if (!materialValue && jobId && vault.isUnlocked) {
      materialValue = await loadMaterial(jobId);
      if (materialValue) setMaterial(materialValue);
    }
    const structured = vault.isUnlocked ? await loadStructuredProfile() : null;

    const plan = planFromSections(
      response,
      formProfile(summary),
      materialValue,
      structured,
      jobId,
    );
    setFormPlan(plan);
    setFieldValues(
      Object.fromEntries(plan.fields.map((field) => [field.field_id, field.value ?? ""])),
    );
    setApprovedFields(
      new Set(
        plan.fields
          .filter((field) => field.status === "fill" && (field.value ?? "").trim())
          .map((field) => field.field_id),
      ),
    );
    setFormResult(null);
    setFillItems([]);
    if (!options.silent) {
      notify(`已扫描 ${plan.fields.length} 个字段`);
    }
    const understandingStarted =
      options.understand !== false && shouldUnderstandForm(response);
    if (understandingStarted) {
      void handleUnderstand(response);
    } else if (options.match !== false && shouldMatchPlan(plan)) {
      void handleMatch(plan, summary, structured, materialValue, optimizeFilling);
    }
  }

  function handleCopyScanDiagnostics() {
    if (!formScan) return;
    // 只复制字段结构/标签，不复制填写值。
    const payload = {
      url: formScan.url,
      title: formScan.title,
      warnings: formScan.warnings,
      sections: formScan.sections.map((section) => ({
        kind: section.kind,
        title: section.title,
        add_actions: section.add_actions.map((action) => action.label),
        blocks: section.blocks.map((block) => ({
          label: block.label,
          group: block.group,
          fields: block.fields.map((field) => ({
            id: field.field_id,
            label: field.label,
            name: field.name,
            type: field.type,
            control: field.control,
            required: field.required,
          })),
        })),
      })),
    };
    void navigator.clipboard
      .writeText(JSON.stringify(payload, null, 2))
      .then(() => notify("扫描诊断已复制（不含填写值）"))
      .catch(() => notify("复制失败，请手动选择文本"));
  }

  async function handleScanForm() {
    if (!tabId) return;
    setFormBusy(true);
    setFormError(null);
    try {
      const response = await sendToTab<FormScanResponse>(tabId, "fitproof:form-scan");
      if (!response) {
        throw new Error("无法读取当前表单，请刷新页面后重试。");
      }
      await applyFormScan(response);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "扫描表单失败。");
    } finally {
      setFormBusy(false);
    }
  }

  async function handleAddSection(action: FormAddAction) {
    if (!tabId) return;
    setFormBusy(true);
    setFormError(null);
    try {
      // 点击站点自己的「添加」按钮，展开新区块后重新扫描并重建填写计划。
      const response = await sendToTab<FormScanResponse>(
        tabId,
        "fitproof:form-add-section",
        { selector: action.selector },
      );
      if (!response) {
        throw new Error("添加区块后无法重新扫描，请刷新页面后重试。");
      }
      await applyFormScan(response);
      notify(`已添加「${action.label}」并重新扫描`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "添加区块失败。");
    } finally {
      setFormBusy(false);
    }
  }

  async function handleApproveAndFill() {
    if (!formPlan || !formScan || !tabId) return;
    const items = buildFillItems(formPlan, formScan.fields, approvedFields).map((item) => ({
      ...item,
      value: fieldValues[item.field_id] ?? item.value,
    }));
    if (items.length === 0) {
      notify("没有可填写的字段，请先批准字段或补充值");
      return;
    }

    setFormBusy(true);
    setFormError(null);
    try {
      const result = await sendToTab<FormFillResult>(tabId, "fitproof:form-fill", {
        fields: items,
      });
      if (!result) throw new Error("填写失败，请刷新页面后重试。");
      setFormResult(result);
      setFillItems(items);
      setActiveStep("verify");
      const filled = result.results.filter((item) => item.status !== "failed").length;
      notify(`已填写 ${filled} 个字段 · 未提交`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "填写失败。");
    } finally {
      setFormBusy(false);
    }
  }

  async function handleReadback() {
    if (!tabId || fillItems.length === 0) return;
    setFormBusy(true);
    try {
      const result = await sendToTab<FormFillResult>(tabId, "fitproof:form-readback", {
        fields: fillItems,
      });
      if (result) setFormResult(result);
      notify("回读完成");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "回读失败。");
    } finally {
      setFormBusy(false);
    }
  }

  async function handleCopyReport() {
    if (!formResult) return;
    const lines = formResult.results.map((result) => {
      const label =
        formPlan?.fields.find((field) => field.field_id === result.field_id)?.label ??
        result.field_id;
      return `${label}\t${result.status}\t${result.value ?? ""}`;
    });
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("回读报告已复制");
    } catch {
      notify("复制失败，请手动选择文本");
    }
  }

  async function handleOpenApply() {
    if (!tabId) return;
    const response = await sendToTab<{ ok: boolean; error?: string }>(
      tabId,
      "fitproof:open-apply",
    );
    if (!response?.ok) {
      notify("未找到「投递」按钮，请直接在页面上点击");
      return;
    }
    if (pageInfo?.jobId) {
      try {
        await chrome.storage.session.set({
          "fitproof:last-apply-job": pageInfo.jobId,
        });
      } catch {
        // session 存储不可用时忽略。
      }
    }
    notify("已点击「投递」；请按页面提示进入网申表单");
  }

  function simulateCollect() {
    if (collecting) return;
    setCollecting(true);
    setProgress(0);
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const next = Math.min(100, Math.round((elapsed / 1400) * 100));
      setProgress(next);
      if (next >= 100) {
        window.clearInterval(timer);
        setCollecting(false);
        setActiveStep("recommend");
        notify("已采集 30 个岗位 · 示例数据");
      }
    }, 80);
  }

  function renderFormField(mapping: FormFillPlan["fields"][number]) {
    const approved = approvedFields.has(mapping.field_id);
    const value = fieldValues[mapping.field_id] ?? "";
    return (
      <div className="sp-field sp-field--edit" key={mapping.field_id}>
        <div className="sp-field__head">
          <span>
            {mapping.label}
            {mapping.status === "manual" ? "（人工）" : ""}
          </span>
          <span
            className={`sp-state sp-state--${
              mapping.status === "fill"
                ? "matched"
                : mapping.status === "review"
                  ? "insufficient"
                  : "pending"
            }`}
          >
            {mapping.optimized
              ? "AI 优化"
              : mapping.status === "fill"
                ? "可填"
                : mapping.status === "review"
                  ? "审核"
                  : "人工"}
          </span>
        </div>
        <input
          className="sp-input"
          value={value}
          onChange={(event) => {
            setFieldValues((current) => ({
              ...current,
              [mapping.field_id]: event.target.value,
            }));
            setFormPlan((current) =>
              current
                ? {
                    ...current,
                    fields: current.fields.map((field) =>
                      field.field_id === mapping.field_id
                        ? { ...field, source: "user", optimized: false }
                        : field,
                    ),
                  }
                : current,
            );
          }}
          disabled={mapping.status === "manual"}
          placeholder={mapping.status === "manual" ? "请人工填写" : "填写值"}
        />
        <label className="sp-field__approve">
          <input
            type="checkbox"
            checked={approved}
            onChange={() => toggleApproved(mapping.field_id)}
            disabled={mapping.status === "manual" || !value.trim()}
          />
          批准填写
        </label>
        {mapping.reason && <div className="sp-evidence">{mapping.reason}</div>}
      </div>
    );
  }

  return (
    <div className="sp-shell">
      <header className="sp-top">
        <Logo />
        <div className="sp-top__actions">
          <StatusPill tone={matched ? "success" : "warning"} dot={false}>
            {loading ? "识别中" : matched ? "已识别" : "通用模式"}
          </StatusPill>
          <button
            type="button"
            className="sp-icon-btn"
            onClick={() => void openWorkbench()}
            aria-label="打开工作台"
            title="打开工作台"
          >
            <Icon name="settings" size={14} />
          </button>
        </div>
      </header>

      <section className="sp-context">
        <div className="sp-context__label">
          <span>当前页面</span>
          <span>{pageLabel}</span>
        </div>
        <div className="sp-context__title">{loading ? "正在读取当前标签页…" : pageInfo?.title ?? "未获取到页面"}</div>
        <div className="sp-context__meta">
          <span>{pageInfo?.host ?? "—"}</span>
          {pageInfo?.adapter === "bytedance_campus" && <span className="sp-badge">已适配</span>}
          {pageInfo?.jobId && <span className="sp-badge">ID {pageInfo.jobId.slice(-6)}</span>}
        </div>
        {!matched && !loading && (
          <div className="sp-context__actions">
            <button className="sp-btn sp-btn--secondary" type="button" onClick={() => void handleProbe()}>
              <Icon name="scan" size={12} />
              读取当前页
            </button>
            <button
              className="sp-btn sp-btn--ghost"
              type="button"
              onClick={() => setActiveStep("read")}
            >
              粘贴 JD
            </button>
          </div>
        )}
      </section>

      {vaultStatus === "locked" && (
        <section className="sp-vault">
          <div className="sp-vault__head">
            <span>加密资料库已锁定</span>
            <Icon name="lock" size={11} />
          </div>
          <form className="sp-vault__form" onSubmit={(event) => void handleUnlock(event)}>
            <input
              className="sp-input"
              type="password"
              value={unlockPassphrase}
              onChange={(event) => setUnlockPassphrase(event.target.value)}
              placeholder="输入口令解锁"
              autoComplete="current-password"
            />
            <button
              className="sp-btn sp-btn--primary"
              type="submit"
              disabled={unlockBusy || !unlockPassphrase}
            >
              {unlockBusy ? "解锁中…" : "解锁"}
            </button>
          </form>
          {unlockError && <p className="sp-vault__error">{unlockError}</p>}
        </section>
      )}

      {vaultStatus === "missing" && (
        <section className="sp-vault sp-vault--empty">
          <div className="sp-vault__head">
            <span>尚未创建加密资料库</span>
            <Icon name="shield" size={11} />
          </div>
          <p className="sp-note">在侧边栏只读当前页；创建资料库并导入简历请在工作台完成。</p>
          <button className="sp-btn sp-btn--secondary sp-btn--block" type="button" onClick={() => void openWorkbench()}>
            打开工作台
          </button>
        </section>
      )}

      <nav className="sp-stepper" aria-label="侧边栏步骤">
        {steps.map((step) => (
          <button
            key={step.id}
            type="button"
            className={`sp-step ${activeStep === step.id ? "sp-step--active" : ""}`}
            onClick={() => setActiveStep(step.id)}
          >
            {step.label}
          </button>
        ))}
      </nav>

      <main className="sp-body">
        <div className="sp-body__title">
          <span>{stepTitle}</span>
          <span>{pageLabel}</span>
        </div>

        {pageType === "job_list" && activeStep === "collect" && (
          <section className="sp-card">
            <div className="sp-card__head">
              <h3>采集本页岗位</h3>
              <span>上限 300</span>
            </div>
            <p className="sp-note">
              自动翻页读取当前列表；接口捕获为主，DOM 兜底。只采公开岗位字段，不采联系方式。
            </p>
            {!previewPage && (
              <div className="sp-note sp-note--amber">
                采集范围 = 当前页面筛选条件（招聘项目 / 职位类别 / 工作地点等）。重新采集会先回到第 1 页再开始。
              </div>
            )}

            {previewPage ? (
              <>
                <div className="sp-progress">
                  <div className="sp-progress__track">
                    <div className="sp-progress__fill" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="sp-progress__meta">
                    <span>{collecting ? "采集中…" : "尚未开始"}</span>
                    <span>{progress}%</span>
                  </div>
                </div>
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={handleCollect}
                  disabled={collecting}
                >
                  <Icon name="play" size={12} />
                  {collecting ? "采集中…" : "开始采集"}
                </button>
              </>
            ) : (
              <>
                <div className="sp-progress">
                  <div className="sp-progress__track">
                    <div
                      className="sp-progress__fill"
                      style={{ width: `${collectionPercent}%` }}
                    />
                  </div>
                  <div className="sp-progress__meta">
                    <span>{collectionStatusLabel(collection?.state)}</span>
                    <span>{collection?.state.collected ?? 0} 个</span>
                  </div>
                </div>
                <div className="sp-collect-meta">
                  <span>第 {collection?.state.page ?? 0} 页</span>
                  <span>重复命中 {collection?.state.duplicates ?? 0}</span>
                  <span>公开数据 · 明文</span>
                </div>
                {collection?.state.message && (
                  <div className="sp-note sp-note--green">{collection.state.message}</div>
                )}
                {(collection?.state.warnings ?? []).slice(-2).map((warning) => (
                  <div className="sp-note" key={warning}>
                    {warning}
                  </div>
                ))}
                <div className="sp-row">
                  {(!collection ||
                    collection.state.status === "idle" ||
                    collection.state.status === "completed" ||
                    collection.state.status === "failed" ||
                    collection.state.status === "cancelled") && (
                    <button
                      className="sp-btn sp-btn--primary"
                      type="button"
                      onClick={() => void handleCollect()}
                    >
                      <Icon name="play" size={12} />
                      {(collection?.jobs.length ?? 0) > 0 ? "重新采集" : "开始采集"}
                    </button>
                  )}
                  {collection?.state.status === "running" && (
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleCollectionCommand("fitproof:collect-pause")}
                    >
                      暂停
                    </button>
                  )}
                  {collection?.state.status === "paused" && (
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleCollectionCommand("fitproof:collect-resume")}
                    >
                      继续
                    </button>
                  )}
                  {(collection?.state.status === "running" ||
                    collection?.state.status === "paused") && (
                    <button
                      className="sp-btn sp-btn--ghost"
                      type="button"
                      onClick={() => void handleCollectionCommand("fitproof:collect-stop")}
                    >
                      取消
                    </button>
                  )}
                </div>
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={() => setActiveStep("recommend")}
                  disabled={(collection?.jobs.length ?? 0) === 0}
                >
                  查看 Top 10 推荐
                </button>
              </>
            )}
          </section>
        )}

        {pageType === "job_list" && activeStep === "recommend" && (
          <section className="sp-card">
            <div className="sp-card__head">
              <h3>推荐 Top 10</h3>
              <span>
                {previewPage
                  ? "示例数据"
                  : recommendBusy
                    ? "AI 语义排序中…"
                    : recommendMode === "ai"
                      ? "AI 语义排序"
                      : `关键词匹配 · ${collection?.jobs.length ?? 0} 个岗位`}
              </span>
            </div>

            {previewPage ? (
              <div className="sp-jobs">
                {MOCK_JOBS.map((job) => (
                  <button
                    key={job.title}
                    type="button"
                    className="sp-job"
                    onClick={() => {
                      void openTab(job.url);
                      notify("已打开职位详情");
                    }}
                  >
                    <div className="sp-job__main">
                      <div className="sp-job__title">{job.title}</div>
                      <div className="sp-job__meta">
                        {job.location} · {job.published} 发布 · 截止 {job.deadline}
                      </div>
                    </div>
                    <span className={`sp-score ${scoreClass(job.score)}`}>
                      {job.score}
                      <small>分</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <>
                {recommendWarning && (
                  <div className="sp-note sp-note--amber">{recommendWarning}</div>
                )}
                {recommendBusy && (
                  <div className="sp-note">
                    正在让模型结合岗位职责与你的画像打分，约 10–60 秒…
                  </div>
                )}
                {!profile && (
                  <div className="sp-note sp-note--amber">
                    {vault.isUnlocked
                      ? "资料库里还没有个人画像，请先在工作台导入简历并确认事实，才能计算匹配度。"
                      : "侧边栏资料库未解锁：请先在顶部输入口令解锁（工作台的解锁状态不会同步）。"}
                  </div>
                )}
                {profile && !profileReady && (
                  <div className="sp-note sp-note--amber">
                    画像证据不足：请在工作台确认技能、经历、项目或求职意向，再重新生成推荐。
                  </div>
                )}
                {profileReady && !recommendBusy && recommendations.length === 0 && (
                  <div className="sp-note">
                    {collection?.jobs.length
                      ? "当前筛选下没有达到匹配阈值的岗位。可以调整筛选条件后重新采集，或补充画像证据。"
                      : "还没有推荐结果。先在「采集」步骤采集岗位，再生成推荐。"}
                  </div>
                )}
                {recommendations.length > 0 && (
                  <div className="sp-jobs">
                    {recommendations.map((job) => (
                      <button
                        key={job.job_id}
                        type="button"
                        className="sp-job"
                        onClick={() => {
                          void openTab(job.url);
                          notify("已打开职位详情");
                        }}
                      >
                        <div className="sp-job__main">
                          <div className="sp-job__title">{job.title}</div>
                          <div className="sp-job__meta">
                            {job.location ?? "地点未标注"} ·{" "}
                            {job.publish_time ? `${job.publish_time} 发布` : "发布时间未标注"}{" "}
                            · 截止 {job.deadline ?? "未标注"}
                          </div>
                        </div>
                        <span className={`sp-score ${scoreClass(job.score)}`}>
                          {job.score}
                          <small>分</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="sp-row">
                  <button
                    className="sp-btn sp-btn--secondary"
                    type="button"
                    onClick={() => void handleGenerateRecommendations()}
                    disabled={
                      recommendBusy || !profile || (collection?.jobs.length ?? 0) === 0
                    }
                  >
                    <Icon name="spark" size={12} />
                    {recommendBusy ? "AI 排序中…" : "AI 重新推荐"}
                  </button>
                  <button
                    className="sp-btn sp-btn--ghost"
                    type="button"
                    onClick={() => setActiveStep("collect")}
                  >
                    返回采集
                  </button>
                </div>
              </>
            )}
            <p className="sp-note">
              {previewPage
                ? "预览模式：M2 接入后显示真实采集结果；点击岗位进入详情诊断。"
                : "AI 语义排序：先关键词粗筛 30 个候选，再由模型结合 JD 打 0–100 分；只发送学历/技能/经历/意向，不发送姓名、电话、邮箱等联系方式。"}
            </p>
          </section>
        )}

        {pageType === "job_detail" && activeStep === "diagnose" && (
          <>
            <section className="sp-card">
              <div className="sp-card__head">
                <h3>岗位筛选画像</h3>
                <span>
                  {analysis
                    ? `${analysis.requirements.length} 条要求 · 覆盖 ${analysis.coverage}%`
                    : analyzing
                      ? "AI 诊断中…"
                      : "未诊断"}
                </span>
              </div>

              {!profile && (
                <div className="sp-note sp-note--amber">
                  {vault.isUnlocked
                    ? "资料库里还没有个人画像，请先在工作台导入简历并确认事实，才能做四态证据匹配。"
                    : "侧边栏资料库未解锁：请先在顶部输入口令解锁（工作台的解锁状态不会同步）。"}
                </div>
              )}

              {profile && !jobDetail && !analyzing && (
                <div className="sp-note">
                  未读取到当前岗位 JD。请确认已打开职位详情页，再点「开始诊断」。
                </div>
              )}

              {analyzing && (
                <div className="sp-note">
                  正在把 JD 反向解析为硬性/核心/优先/推断要求，并用已确认事实做四态匹配，约
                  10–60 秒…
                </div>
              )}

              {analysisError && (
                <div
                  className="sp-note"
                  style={{ background: "var(--redbg)", color: "var(--red)" }}
                >
                  {analysisError}
                </div>
              )}

              {!analysis && !analyzing && (
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={() => void handleAnalyze()}
                  disabled={!profile}
                >
                  <Icon name="scan" size={12} />
                  开始诊断
                </button>
              )}

              {analysis && (
                <>
                  <div className="sp-reqs">
                    {analysis.requirements.map((requirement) => {
                      const match = analysis.matches.find(
                        (item) => item.requirementId === requirement.id,
                      );
                      const state = match?.state ?? "pending";
                      const expanded = expandedRequirement === requirement.id;
                      return (
                        <div className="sp-req" key={requirement.id}>
                          <button
                            type="button"
                            className="sp-req__button"
                            onClick={() =>
                              setExpandedRequirement(expanded ? null : requirement.id)
                            }
                            aria-expanded={expanded}
                          >
                            <span className="sp-req__main">
                              <span className="sp-req__type">
                                {REQUIREMENT_TYPE_LABELS[requirement.type]}
                              </span>
                              <span className="sp-req__title">{requirement.text}</span>
                            </span>
                            <span className={`sp-state sp-state--${state}`}>
                              {FOUR_STATE_LABELS[state]}
                            </span>
                          </button>
                          {expanded && (
                            <div className="sp-req__detail">
                              <div className="sp-quote">JD 原文：{requirement.sourceQuote}</div>
                              <div className="sp-evidence">
                                证据：
                                {match?.evidenceIds.length
                                  ? match.evidenceIds.map(evidenceLabel).join("；")
                                  : "暂无已确认证据"}
                              </div>
                              {match?.reason && (
                                <div className="sp-evidence">判断：{match.reason}</div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="sp-progress">
                    <div className="sp-progress__track">
                      <div
                        className="sp-progress__fill"
                        style={{ width: `${analysis.coverage}%` }}
                      />
                    </div>
                    <div className="sp-progress__meta">
                      <span>证据覆盖度</span>
                      <span>{analysis.coverage}%</span>
                    </div>
                  </div>
                  <div className="sp-row">
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleAnalyze()}
                      disabled={analyzing}
                    >
                      <Icon name="refresh" size={12} />
                      重新诊断
                    </button>
                    {savedAnswers.length > 0 && (
                      <button
                        className="sp-btn sp-btn--ghost"
                        type="button"
                        onClick={() => void handleClearAnswers()}
                        disabled={analyzing}
                      >
                        清除追问回答
                      </button>
                    )}
                    {analysis.mode === "heuristic" && (
                      <span className="sp-note">AI 不可用，已用规则兜底</span>
                    )}
                  </div>
                </>
              )}
            </section>

            {analysis && analysis.follow_ups.length > 0 && (
              <section className="sp-card">
                <div className="sp-card__head">
                  <h3>追问补证</h3>
                  <span>{analysis.follow_ups.length} 个缺口</span>
                </div>
                {analysis.follow_ups.map((question) => (
                  <div className="sp-question" key={question.requirement_id}>
                    <b>Q</b>
                    <div>
                      <div>{question.question}</div>
                      {question.why && <div className="sp-evidence">{question.why}</div>}
                      <textarea
                        className="sp-textarea"
                        value={answers[question.requirement_id] ?? ""}
                        onChange={(event) =>
                          setAnswers((current) => ({
                            ...current,
                            [question.requirement_id]: event.target.value,
                          }))
                        }
                        placeholder="填写具体职责、方法、工具或结果…"
                      />
                    </div>
                  </div>
                ))}
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={() => void handleConfirmAnswers()}
                  disabled={analyzing}
                >
                  确认写入证据并重新匹配
                </button>
                <div className="sp-note">
                  回答会加密写入资料库，作为后续匹配的已确认证据；回答「没有 / 不会 / 没做过」会被记录为不匹配，不会虚构经历。不会自动提交给招聘方。
                </div>
              </section>
            )}
          </>
        )}

        {pageType === "job_detail" && activeStep === "materials" && (
          <>
            <section className="sp-card">
              <div className="sp-card__head">
                <h3>岗位简历 diff</h3>
                <span>{material ? `${material.diff.length} 条定制` : "只使用已确认证据"}</span>
              </div>

              {!analysis && (
                <div className="sp-note sp-note--amber">
                  请先在「诊断」完成四态证据匹配，再生成岗位材料。
                </div>
              )}
              {analysis && !material && !materialBusy && (
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={() => void handleGenerateMaterial()}
                >
                  <Icon name="spark" size={12} />
                  生成岗位材料
                </button>
              )}
              {materialBusy && (
                <div className="sp-note">
                  正在基于已确认事实生成定制简历与开放题，约 10–60 秒…
                </div>
              )}
              {materialError && (
                <div
                  className="sp-note"
                  style={{ background: "var(--redbg)", color: "var(--red)" }}
                >
                  {materialError}
                </div>
              )}

              {material && (
                <>
                  {material.gaps.length > 0 && (
                    <div className="sp-note sp-note--amber">
                      以下要求暂无已确认证据，不会虚构：
                      {material.gaps.map((gap) => gap.text).join("、")}
                    </div>
                  )}
                  <div className="sp-diffs">
                    {material.diff.map((item, index) => (
                      <div className="sp-diff-item" key={`${item.section}-${index}`}>
                        <div className="sp-diff-item__label">
                          {MATERIAL_SECTION_LABELS[item.section]}
                        </div>
                        <div className="sp-diff">{item.before}</div>
                        <div className="sp-diff sp-diff--after">{item.after}</div>
                        {item.reason && <div className="sp-evidence">{item.reason}</div>}
                      </div>
                    ))}
                  </div>
                  <div className="sp-row">
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleGenerateMaterial()}
                      disabled={materialBusy}
                    >
                      <Icon name="refresh" size={12} />
                      重新生成
                    </button>
                    <button
                      className="sp-btn sp-btn--primary"
                      type="button"
                      onClick={() => void handlePreview()}
                    >
                      <Icon name="external" size={12} />
                      预览 / 打印 PDF
                    </button>
                  </div>
                </>
              )}
            </section>

            {material && material.open_questions.length > 0 && (
              <section className="sp-card">
                <div className="sp-card__head">
                  <h3>开放题草稿</h3>
                  <span>{material.open_questions.length} 题 · 可编辑</span>
                </div>
                {material.open_questions.map((question, index) => (
                  <div className="sp-open-question" key={`${question.question}-${index}`}>
                    <div className="sp-note sp-note--green">Q：{question.question}</div>
                    <textarea
                      className="sp-textarea"
                      value={openAnswers[index] ?? question.answer}
                      onChange={(event) =>
                        setOpenAnswers((current) => ({
                          ...current,
                          [index]: event.target.value,
                        }))
                      }
                    />
                    <button
                      className="sp-btn sp-btn--ghost sp-btn--sm"
                      type="button"
                      onClick={() => void handleCopy(openAnswers[index] ?? question.answer)}
                    >
                      复制
                    </button>
                  </div>
                ))}
                <div className="sp-note">
                  只使用已确认事实；没有证据的缺口保留在上方，不会编造。
                </div>
              </section>
            )}
          </>
        )}

        {pageType === "job_detail" && activeStep === "apply" && (
          <section className="sp-card">
            <div className="sp-card__head">
              <h3>进入网申</h3>
              <span>本人确认提交</span>
            </div>
            <p className="sp-note">
              当前 JD 的材料已准备。打开网申表单后，扩展会扫描字段、生成填写计划，并在填写后逐字段回读。
            </p>
            <div className="sp-row">
              <button
                className="sp-btn sp-btn--secondary"
                type="button"
                onClick={() =>
                  void handleCopy(
                    material
                      ? material.diff.map((item) => item.after).join("\n")
                      : "尚未生成岗位材料",
                  )
                }
              >
                复制材料
              </button>
              <button
                className="sp-btn sp-btn--primary"
                type="button"
                onClick={() => void handleOpenApply()}
              >
                开始网申
              </button>
            </div>
            <div className="sp-note">
              会点击页面上的「投递」按钮，由字节站点自己生成投递并打开表单；扩展不会自动提交。
            </div>
          </section>
        )}

        {pageType === "application_form" &&
          (activeStep === "scan" || activeStep === "fill") && (
            <section className="sp-card">
              <div className="sp-card__head">
                <h3>{activeStep === "scan" ? "扫描表单" : "填写计划"}</h3>
                <span>{formPlan ? `${formPlan.fields.length} 字段` : "未扫描"}</span>
              </div>

              {(!formScan || !formPlan) && !formBusy && (
                <button
                  className="sp-btn sp-btn--primary sp-btn--block"
                  type="button"
                  onClick={() => void handleScanForm()}
                >
                  <Icon name="scan" size={12} />
                  扫描当前表单
                </button>
              )}
              {formBusy && <div className="sp-note">正在读取 / 填写表单…</div>}
              {formError && (
                <div
                  className="sp-note"
                  style={{ background: "var(--redbg)", color: "var(--red)" }}
                >
                  {formError}
                </div>
              )}

              {formScan && formPlan && (
                <>
                  <div className="sp-summary">
                    <div>
                      <strong>{formSummary?.fill ?? 0}</strong>
                      <span>可填</span>
                    </div>
                    <div>
                      <strong>{formSummary?.review ?? 0}</strong>
                      <span>待确认</span>
                    </div>
                    <div>
                      <strong>{formSummary?.manual ?? 0}</strong>
                      <span>人工</span>
                    </div>
                  </div>
                  {formScan.warnings.map((warning) => (
                    <div className="sp-note" key={warning}>
                      {warning}
                    </div>
                  ))}
                  {understanding && (
                    <div className="sp-note">
                      正在让模型识别字段（只发送字段标签/结构，不发送填写值）…
                    </div>
                  )}
                  {understandError && (
                    <div
                      className="sp-note"
                      style={{ background: "var(--redbg)", color: "var(--red)" }}
                    >
                      {understandError}
                    </div>
                  )}
                  {matching && (
                    <div className="sp-note">
                      正在从画像 / 结构化经历 / 已确认事实中匹配字段（只发送非联系方式资料，不发送填写值）…
                    </div>
                  )}
                  {matchError && (
                    <div
                      className="sp-note"
                      style={{ background: "var(--redbg)", color: "var(--red)" }}
                    >
                      {matchError}
                    </div>
                  )}
                  {formScan.add_actions.length > 0 && !hasGroupAddActions && (
                    <div className="sp-note sp-note--amber">
                      <div>检测到需要先添加的区块：</div>
                      <div className="sp-row" style={{ flexWrap: "wrap", gap: 6 }}>
                        {formScan.add_actions.map((action) => (
                          <button
                            key={action.action_id}
                            className="sp-btn sp-btn--secondary"
                            type="button"
                            disabled={formBusy}
                            onClick={() => void handleAddSection(action)}
                          >
                            {action.label}
                          </button>
                        ))}
                      </div>
                      <p>
                        点击后扩展会点站点自己的「添加」按钮，等待新区块渲染并重新扫描；不会自动提交。
                      </p>
                    </div>
                  )}
                  {planGroups.map((group) => (
                    <div className="sp-form-section" key={group.key}>
                      <div className="sp-form-section__title">{group.title}</div>
                      {group.blocks.length === 0 && (
                        <div className="sp-note">
                          未扫描到字段；请确认该区块已在页面上展开，等待渲染后重新扫描。
                        </div>
                      )}
                      {group.blocks.map((block) => (
                        <div className="sp-form-block" key={block.key}>
                          {block.label && (
                            <div className="sp-form-block__label">{block.label}</div>
                          )}
                          <div className="sp-fields">
                            {block.mappings.map((mapping) => renderFormField(mapping))}
                          </div>
                        </div>
                      ))}
                      {group.addActions.length > 0 && (
                        <div className="sp-row" style={{ flexWrap: "wrap", gap: 6 }}>
                          {group.addActions.map((action) => (
                            <button
                              key={action.action_id}
                              className="sp-btn sp-btn--secondary sp-btn--sm"
                              type="button"
                              disabled={formBusy}
                              onClick={() => void handleAddSection(action)}
                            >
                              {action.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  <label className="sp-field__approve">
                    <input
                      type="checkbox"
                      checked={optimizeFilling}
                      onChange={(event) => setOptimizeFilling(event.target.checked)}
                    />
                    按 JD 优化主观描述（事实字段不改，优化项需审核）
                  </label>
                  <div className="sp-row">
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleScanForm()}
                      disabled={formBusy}
                    >
                      <Icon name="refresh" size={12} />
                      重新扫描
                    </button>
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      onClick={() => void handleUnderstand(formScan)}
                      disabled={understanding || !apiOnline}
                    >
                      <Icon name="spark" size={12} />
                      {understanding ? "识别中…" : "AI 识别字段"}
                    </button>
                    <button
                      className="sp-btn sp-btn--secondary"
                      type="button"
                      disabled={matching || !apiOnline || !profile}
                      onClick={() => {
                        if (!formPlan || !profile) return;
                        void (async () => {
                          const structured = vault.isUnlocked
                            ? await loadStructuredProfile()
                            : null;
                          await handleMatch(formPlan, profile, structured, material, optimizeFilling);
                        })();
                      }}
                    >
                      <Icon name="spark" size={12} />
                      {matching ? "匹配中…" : "AI 匹配资料"}
                    </button>
                    <button
                      className="sp-btn sp-btn--primary"
                      type="button"
                      onClick={() => void handleApproveAndFill()}
                      disabled={formBusy || approvedFields.size === 0}
                    >
                      批准并填写（{approvedFields.size}）
                    </button>
                    <button
                      className="sp-btn sp-btn--ghost sp-btn--sm"
                      type="button"
                      onClick={handleCopyScanDiagnostics}
                    >
                      复制扫描诊断
                    </button>
                  </div>
                  <div className="sp-note">
                    扩展只填写，不自动提交；提交动作始终由本人完成。
                  </div>
                </>
              )}
            </section>
          )}

        {pageType === "application_form" && activeStep === "verify" && (
          <section className="sp-card">
            <div className="sp-card__head">
              <h3>回读报告</h3>
              <span>{formResult ? `${formResult.results.length} 字段` : "未填写"}</span>
            </div>
            {!formResult && <div className="sp-note">请先在「填写」步骤批准并填写。</div>}
            {formResult && (
              <>
                <div className="sp-summary">
                  <div>
                    <strong>{formResult.verified}</strong>
                    <span>已回读</span>
                  </div>
                  <div>
                    <strong>{formResult.failed}</strong>
                    <span>失败</span>
                  </div>
                  <div>
                    <strong>{formResult.manual + manualFormFields.length}</strong>
                    <span>人工</span>
                  </div>
                </div>
                <div className="sp-fields">
                  {formResult.results.map((result) => (
                    <div className="sp-field" key={result.field_id}>
                      <span>
                        {formPlan?.fields.find((field) => field.field_id === result.field_id)
                          ?.label ?? result.field_id}
                      </span>
                      <span
                        className={`sp-state sp-state--${
                          result.status === "verified" || result.status === "filled"
                            ? "matched"
                            : result.status === "failed"
                              ? "not_matched"
                              : "pending"
                        }`}
                      >
                        {result.status === "verified"
                          ? "已回读"
                          : result.status === "filled"
                            ? "已填写"
                            : result.status === "failed"
                              ? "失败"
                              : "人工"}
                      </span>
                    </div>
                  ))}
                </div>
                {manualFormFields.length > 0 && (
                  <div className="sp-note sp-note--amber">
                    需人工填写：
                    {manualFormFields.map((field) => field.label).join("、")}
                  </div>
                )}
                {skippedFormFields.length > 0 && (
                  <div className="sp-note sp-note--amber">
                    未填写（未批准）：
                    {skippedFormFields.map((field) => field.label).join("、")}
                  </div>
                )}
                <div className="sp-row">
                  <button
                    className="sp-btn sp-btn--secondary"
                    type="button"
                    onClick={() => void handleReadback()}
                    disabled={formBusy}
                  >
                    <Icon name="refresh" size={12} />
                    重新回读
                  </button>
                  <button
                    className="sp-btn sp-btn--ghost"
                    type="button"
                    onClick={() => void handleCopyReport()}
                  >
                    复制报告
                  </button>
                </div>
                <div className="sp-note">
                  扩展不会自动提交；请在页面上本人确认后提交。
                </div>
              </>
            )}
          </section>
        )}

        {pageType === "unknown" && (
          <section className="sp-card">
            <div className="sp-card__head">
              <h3>通用读取</h3>
              <span>未适配站点</span>
            </div>
            <p className="sp-note">
              当前页面未识别到岗位结构。可以尝试通用读取，或直接粘贴 JD 文本；扩展不会假设站点类型。
            </p>
            <textarea
              className="sp-textarea"
              value={jdText}
              onChange={(event) => setJdText(event.target.value)}
              placeholder="粘贴岗位 JD…"
            />
            <div className="sp-row">
              <button className="sp-btn sp-btn--secondary" type="button" onClick={() => void handleProbe()}>
                读取当前页
              </button>
              <button className="sp-btn sp-btn--primary" type="button" onClick={() => notify(jdText ? "M3 接入：解析粘贴的 JD" : "请先粘贴 JD")}>
                解析 JD
              </button>
            </div>
          </section>
        )}
      </main>

      <footer className="sp-footer">
        <span className={apiOnline ? "sp-footer__dot" : "sp-footer__dot sp-footer__dot--off"} />
        本地 API {apiOnline ? "在线" : "离线"} · 资料库{" "}
        {vaultStatus === "unlocked" ? "已解锁" : vaultStatus === "locked" ? "已锁定" : "未创建"}
        <br />
        本地加密 · 不自动提交 · v0.1.0 · M5
      </footer>

      {toast && <div className="sp-toast">{toast}</div>}
    </div>
  );
}

import type { JobPosting, Recommendation } from "@fitproof/contracts";

/** 推荐只依赖画像中与岗位相关的字段，避免把联系方式带进匹配逻辑。 */
export interface MatchProfile {
  degree: string | null;
  major: string | null;
  education: string[];
  experiences: string[];
  projects: string[];
  skills: string[];
  preferences: string[];
  other: string[];
}

const DEGREE_RANK: Record<string, number> = {
  高中: 1,
  大专: 2,
  本科: 3,
  硕士: 4,
  博士: 5,
};

const DEGREE_PATTERN = /(博士|硕士|本科|大专|高中)/;

const CITIES = [
  "北京",
  "上海",
  "深圳",
  "杭州",
  "广州",
  "成都",
  "南京",
  "武汉",
  "西安",
  "厦门",
  "珠海",
  "苏州",
  "长沙",
  "重庆",
  "天津",
  "合肥",
  "青岛",
  "郑州",
  "香港",
];

/**
 * 职能/技能词典。中文没有可靠的分词依赖，MVP 用可控词典 + 英文 token，
 * 保证打分可解释、可测试。后续可替换为模型抽取。
 */
const KEYWORDS = [
  "产品运营",
  "用户运营",
  "内容运营",
  "活动运营",
  "社群运营",
  "电商运营",
  "商家运营",
  "数据运营",
  "产品经理",
  "项目管理",
  "运营",
  "产品",
  "市场",
  "营销",
  "品牌",
  "销售",
  "商务",
  "渠道",
  "增长",
  "策略",
  "数据分析",
  "数据挖掘",
  "商业分析",
  "用户研究",
  "算法",
  "后端",
  "前端",
  "客户端",
  "服务端",
  "测试",
  "开发",
  "设计",
  "交互",
  "视觉",
  "财务",
  "会计",
  "审计",
  "人力资源",
  "招聘",
  "供应链",
  "物流",
  "法务",
  "Excel",
  "SQL",
  "Python",
  "Java",
  "JavaScript",
  "TypeScript",
  "React",
  "Vue",
  "Node",
  "C++",
  "SPSS",
  "Tableau",
  "Power BI",
  "Figma",
  "Axure",
  "PR",
  "PS",
  "AIGC",
  "英语",
  "日语",
  "韩语",
  "CET-4",
  "CET-6",
  "雅思",
  "托福",
  ...CITIES,
];

const STOP_WORDS = new Set([
  "and",
  "the",
  "with",
  "for",
  "from",
  "this",
  "that",
  "your",
  "you",
  "are",
  "our",
  "will",
  "can",
  "all",
  "job",
  "jobs",
  "http",
  "https",
  "www",
  "com",
]);

/**
 * 职能族：标题里的职能是推荐最强信号。
 * 「市场营销」与「产品运营」是不同职能族，不能因为专业叫“市场营销”就高分。
 */
const ROLE_FAMILIES: Record<string, string[]> = {
  product: ["产品经理", "产品运营", "产品策划", "产品"],
  operation: [
    "用户运营",
    "内容运营",
    "活动运营",
    "社群运营",
    "电商运营",
    "商家运营",
    "数据运营",
    "增长",
    "运营",
  ],
  marketing: ["市场营销", "市场推广", "品牌", "公关", "广告", "营销", "市场"],
  sales: ["销售", "商务", "BD", "渠道", "客户经理"],
  data: ["数据分析", "数据挖掘", "商业分析", "数据科学", "BI"],
  engineering: [
    "开发",
    "前端",
    "后端",
    "客户端",
    "服务端",
    "算法",
    "测试",
    "运维",
    "架构",
    "工程师",
  ],
  design: ["交互设计", "视觉设计", "UI", "UX", "设计"],
  hr: ["人力资源", "招聘", "HR", "培训"],
  finance: ["财务", "会计", "审计", "税务"],
  legal: ["法务", "合规"],
};

const PREFERRED_CITIES = CITIES;

export function detectRoleFamilies(text: string): Set<string> {
  const normalized = normalizeJobText(text);
  const families = new Set<string>();
  if (!normalized) return families;
  for (const [family, keywords] of Object.entries(ROLE_FAMILIES)) {
    if (keywords.some((keyword) => normalized.includes(keyword.toLowerCase()))) {
      families.add(family);
    }
  }
  return families;
}

function profileRoleFamilies(profile: MatchProfile): Set<string> {
  const preferred = detectRoleFamilies(profile.preferences.join(" "));
  if (preferred.size) return preferred;
  return detectRoleFamilies([...profile.experiences, ...profile.projects].join(" "));
}

function profileCities(profile: MatchProfile): string[] {
  const text = profile.preferences.join(" ");
  return PREFERRED_CITIES.filter((city) => text.includes(city));
}

export function hasMatchEvidence(profile: MatchProfile): boolean {
  return [profile.skills, profile.experiences, profile.projects, profile.preferences].some(
    (values) => values.some((value) => value.trim().length > 0),
  );
}

export function normalizeJobText(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function extractKeywords(text: string): string[] {
  const lower = normalizeJobText(text);
  if (!lower) return [];
  const found = new Set<string>();
  for (const keyword of KEYWORDS) {
    if (lower.includes(keyword.toLowerCase())) found.add(keyword);
  }
  for (const match of lower.matchAll(/[a-z][a-z0-9+#.]{1,20}/g)) {
    const token = match[0];
    if (token.length >= 2 && !STOP_WORDS.has(token)) found.add(token);
  }
  return [...found];
}

export function degreeRank(degree: string | null | undefined): number | null {
  if (!degree) return null;
  const match = degree.match(DEGREE_PATTERN);
  const value = match?.[1];
  return value ? (DEGREE_RANK[value] ?? null) : null;
}

export interface DegreeRequirement {
  rank: number;
  /** 是否硬性条件；“本科优先”不算硬性过滤。 */
  hard: boolean;
  raw: string;
}

export function extractDegreeRequirement(text: string): DegreeRequirement | null {
  const normalized = normalizeJobText(text);
  if (!normalized) return null;
  const match = normalized.match(
    /(博士|硕士|本科|大专|高中)(研究生)?\s*(及以上|以上|及其以上|或以上)?/,
  );
  if (!match) return null;
  const degree = match[1];
  if (!degree) return null;
  const rank = DEGREE_RANK[degree];
  if (!rank) return null;
  const end = (match.index ?? 0) + match[0].length;
  const suffix = normalized.slice(end, end + 8);
  return { rank, hard: !/优先|加分|更佳|preferred/.test(suffix), raw: match[0].trim() };
}

/**
 * 硬过滤：岗位明确要求更高学历时排除；画像没有学历证据时不过滤
 * （“没写 ≠ 不会”）。
 */
export function passesHardFilter(job: JobPosting, profile: MatchProfile): boolean {
  const text = [job.title, job.description, job.requirements].filter(Boolean).join(" ");
  const requirement = extractDegreeRequirement(text);
  if (!requirement || !requirement.hard) return true;
  const rank = degreeRank(profile.degree);
  if (rank === null) return true;
  return rank >= requirement.rank;
}

function keywordSet(values: string[]): Set<string> {
  const set = new Set<string>();
  for (const value of values) {
    for (const keyword of extractKeywords(value)) set.add(keyword);
  }
  return set;
}

export interface JobScore {
  score: number;
  matched_keywords: string[];
}

export function scoreJob(job: JobPosting, profile: MatchProfile): JobScore {
  const jobText = normalizeJobText(
    [job.title, job.location, job.description, job.requirements].filter(Boolean).join(" "),
  );
  const titleText = normalizeJobText(job.title);

  const skillKeywords = keywordSet(profile.skills);
  const experienceKeywords = keywordSet([...profile.experiences, ...profile.projects]);
  const preferenceKeywords = keywordSet(profile.preferences);
  const educationKeywords = keywordSet([...profile.education, profile.major ?? ""]);

  const hits = (keywords: Set<string>) =>
    [...keywords].filter((keyword) => jobText.includes(keyword.toLowerCase()));

  const skillHits = hits(skillKeywords);
  const experienceHits = hits(experienceKeywords);
  const preferenceHits = hits(preferenceKeywords);
  const educationHits = hits(educationKeywords);

  let score = 8;
  score += Math.min(40, skillHits.length * 9);
  score += Math.min(24, experienceHits.length * 6);
  score += Math.min(12, preferenceHits.length * 5);
  score += Math.min(8, educationHits.length * 4);
  if (skillHits.some((keyword) => titleText.includes(keyword.toLowerCase()))) score += 6;
  if (skillHits.length === 0 && experienceHits.length === 0) {
    score = Math.min(score, 35);
  }

  // 职能族：标题是强信号。与画像目标职能不一致时封顶，避免“专业同名”误判。
  const profileFamilies = profileRoleFamilies(profile);
  const titleFamilies = detectRoleFamilies(job.title);
  const jobFamilies =
    titleFamilies.size > 0
      ? titleFamilies
      : detectRoleFamilies([job.description, job.requirements].filter(Boolean).join(" "));

  if (profileFamilies.size > 0 && jobFamilies.size > 0) {
    const overlap = [...profileFamilies].some((family) => jobFamilies.has(family));
    if (overlap) {
      score += 12;
    } else {
      score = Math.min(score, 38);
    }
  }

  // 城市偏好：画像明确写了城市、岗位却不在其中时降权。
  const preferredCities = profileCities(profile);
  const jobCities = PREFERRED_CITIES.filter((city) => (job.location ?? "").includes(city));
  if (preferredCities.length > 0 && jobCities.length > 0) {
    if (jobCities.some((city) => preferredCities.includes(city))) {
      score += 8;
    } else {
      score = Math.min(score, 55);
    }
  }

  const matched = [...new Set([...skillHits, ...experienceHits, ...preferenceHits, ...educationHits])]
    .sort((left, right) => left.localeCompare(right, "zh-CN"))
    .slice(0, 12);

  return { score: Math.max(0, Math.min(100, Math.round(score))), matched_keywords: matched };
}

function timestamp(value: string | null): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

export function comparePublishTimeDesc(left: string | null, right: string | null): number {
  const leftTime = timestamp(left);
  const rightTime = timestamp(right);
  if (leftTime === null && rightTime === null) return 0;
  if (leftTime === null) return 1;
  if (rightTime === null) return -1;
  return rightTime - leftTime;
}

export function rankRecommendations(
  jobs: JobPosting[],
  profile: MatchProfile,
  limit = 10,
  minScore = 45,
): Recommendation[] {
  // 没有技能/经历/项目/意向证据时，任何排序都是随机的；宁可不给推荐。
  if (!hasMatchEvidence(profile)) return [];

  return jobs
    .filter((job) => passesHardFilter(job, profile))
    .map((job) => {
      const { score, matched_keywords } = scoreJob(job, profile);
      return {
        job_id: job.job_id,
        title: job.title,
        company: job.company,
        score,
        location: job.location,
        publish_time: job.publish_time,
        deadline: job.deadline,
        url: job.url,
        matched_keywords,
      };
    })
    .filter((item) => item.score >= minScore)
    .sort(
      (left, right) =>
        right.score - left.score ||
        comparePublishTimeDesc(left.publish_time, right.publish_time) ||
        left.job_id.localeCompare(right.job_id),
    )
    .slice(0, limit);
}

/**
 * LLM 语义重排前的粗筛：只保留学历硬过滤通过的岗位，按关键词分数取前 N 个，
 * 控制模型输入规模（标题 + JD 截断）。
 */
export function prefilterJobs(
  jobs: JobPosting[],
  profile: MatchProfile,
  limit = 30,
): JobPosting[] {
  if (!hasMatchEvidence(profile)) return [];
  return [...jobs]
    .filter((job) => passesHardFilter(job, profile))
    .map((job) => ({ job, score: scoreJob(job, profile).score }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        comparePublishTimeDesc(left.job.publish_time, right.job.publish_time) ||
        left.job.job_id.localeCompare(right.job.job_id),
    )
    .slice(0, limit)
    .map((entry) => entry.job);
}

function mergeJob(left: JobPosting, right: JobPosting): JobPosting {
  const api = left.source === "api" ? left : right.source === "api" ? right : left;
  const other = api === left ? right : left;
  return {
    ...other,
    ...api,
    // 接口的 JD/要求更完整；DOM 卡片文本只在接口缺失时兜底。
    description: api.description ?? other.description,
    requirements: api.requirements ?? other.requirements,
    location: api.location ?? other.location,
    publish_time: api.publish_time ?? other.publish_time,
    deadline: api.deadline ?? other.deadline,
  };
}

export function dedupeJobs(jobs: JobPosting[]): JobPosting[] {
  const map = new Map<string, JobPosting>();
  for (const job of jobs) {
    const existing = map.get(job.job_id);
    map.set(job.job_id, existing ? mergeJob(existing, job) : job);
  }
  return [...map.values()];
}

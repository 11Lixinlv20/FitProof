import type { JobDetail, JobPosting, JobSource } from "@fitproof/contracts";

const COMPANY = "字节跳动";
const BASE_URL = "https://jobs.bytedance.com";

const JOB_ID_KEYS = [
  "job_id",
  "jobId",
  "id",
  "post_id",
  "postId",
  "position_id",
  "positionId",
];

const TITLE_KEYS = [
  "title",
  "job_title",
  "jobTitle",
  "name",
  "position_name",
  "positionName",
  "post_name",
];

const LOCATION_KEYS = [
  "city_list",
  "cityList",
  "city_info",
  "cityInfo",
  "cities",
  "location",
  "city",
  "city_name",
  "cityName",
  "work_city",
  "workCity",
  "work_location",
  "workLocation",
];

const PUBLISH_KEYS = [
  "publish_time",
  "publishTime",
  "create_time",
  "createTime",
  "published_at",
  "publishedAt",
  "release_time",
  "releaseTime",
];

const DEADLINE_KEYS = [
  "deadline",
  "end_time",
  "endTime",
  "apply_deadline",
  "applyDeadline",
  "expire_time",
  "expireTime",
];

const DESCRIPTION_KEYS = [
  "description",
  "job_description",
  "jobDescription",
  "content",
  "job_content",
  "post_description",
];

const REQUIREMENT_KEYS = [
  "requirements",
  "requirement",
  "job_requirement",
  "jobRequirement",
  "qualification",
  "qualifications",
];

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

const STATIC_ASSET = /\.(js|css|png|jpe?g|svg|gif|webp|woff2?|ttf|ico|map)(\?|$)/i;

export function isJobListApi(url: string): boolean {
  if (!url || STATIC_ASSET.test(url)) return false;
  return /(position|job|post|search|recruit)/i.test(url);
}

export function absoluteUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    return new URL(value, BASE_URL).href;
  } catch {
    return "";
  }
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export function normalizeDateValue(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) return normalizeDateValue(Number(trimmed));
    const short = trimmed.match(/^(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?$/);
    if (short) {
      const year = new Date().getFullYear();
      const month = String(Number(short[1])).padStart(2, "0");
      const day = String(Number(short[2])).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
    const date = new Date(trimmed);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  }
  return null;
}

export function stripHtml(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 8_000) : null;
}

function locationText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value.trim() || null;
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          return String(record.name ?? record.label ?? record.city_name ?? "").trim();
        }
        return "";
      })
      .filter(Boolean);
    return parts.length ? [...new Set(parts)].join(" / ") : null;
  }
  if (typeof value === "object") {
    return locationText((value as Record<string, unknown>).name);
  }
  return null;
}

function jobLocation(record: Record<string, unknown>): string | null {
  for (const key of LOCATION_KEYS) {
    const text = locationText(record[key]);
    if (text) return text;
  }
  return null;
}

function looksLikeJob(value: object): boolean {
  const record = value as Record<string, unknown>;
  const id = pick(record, JOB_ID_KEYS);
  const title = pick(record, TITLE_KEYS);
  return id != null && typeof title === "string" && title.trim().length > 0;
}

/** 兼容 `data.jobs` / `result.list` / 深层嵌套等常见返回结构。 */
export function extractJobRecords(payload: unknown): unknown[] {
  const results: unknown[] = [];
  const seen = new Set<unknown>();

  const visit = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 4 || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && looksLikeJob(item)) results.push(item);
      }
      return;
    }
    for (const child of Object.values(value as Record<string, unknown>)) {
      visit(child, depth + 1);
    }
  };

  visit(payload, 0);
  return results;
}

export function jobFromRecord(
  value: unknown,
  source: JobSource = "api",
): JobPosting | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;

  const jobId = String(pick(record, JOB_ID_KEYS) ?? "").trim();
  if (!/^\d{4,}$/.test(jobId)) return null;

  const title = stripHtml(pick(record, TITLE_KEYS));
  if (!title) return null;

  const url =
    absoluteUrl(String(pick(record, ["url", "job_url", "jobUrl", "detail_url", "detailUrl"]) ?? "")) ||
    `${BASE_URL}/campus/position/${jobId}/detail`;

  return {
    job_id: jobId,
    title: title.slice(0, 300),
    company: COMPANY,
    location: jobLocation(record),
    publish_time: normalizeDateValue(pick(record, PUBLISH_KEYS)),
    deadline: normalizeDateValue(pick(record, DEADLINE_KEYS)),
    url,
    description: stripHtml(pick(record, DESCRIPTION_KEYS)),
    requirements: stripHtml(pick(record, REQUIREMENT_KEYS)),
    source,
  };
}

export function parseCollectionPayload(
  payload: unknown,
  source: JobSource = "api",
): JobPosting[] {
  return extractJobRecords(payload)
    .map((record) => jobFromRecord(record, source))
    .filter((job): job is JobPosting => Boolean(job));
}

function extractTitle(text: string): string | null {
  let candidate = text.split(/[|\n]/)[0]?.trim() ?? "";
  candidate = candidate.split("·")[0]?.trim() ?? "";
  for (const city of CITIES) {
    candidate = candidate
      .replace(new RegExp(`[（(]\\s*${city}\\s*[)）]`, "g"), " ")
      .replace(new RegExp(`\\s*${city}\\s*`, "g"), " ");
  }
  candidate = candidate
    .replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g, " ")
    .replace(/\d{1,2}[-/月]\d{1,2}\s*日?/g, " ")
    .replace(/发[布]?|截止|投递/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (candidate.length < 2 || candidate.length > 60) return null;
  if (/^\d+$/.test(candidate)) return null;
  return candidate;
}

/** DOM 兜底：从岗位卡片文本里提取名称、地点、发布时间、截止时间。 */
export function parseJobCardText(
  text: string,
  url: string,
  jobId: string,
  source: JobSource = "dom",
): JobPosting | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  const title = extractTitle(normalized);
  if (!title) return null;

  const location = CITIES.filter((city) => normalized.includes(city)).join(" / ") || null;
  const datePattern =
    "(20\\d{2}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/月]\\d{1,2}\\s*日?)";
  const publish = normalizeDateValue(
    normalized.match(new RegExp(`(?:发布|更新)[：: ]*\\s*${datePattern}`))?.[1] ??
      normalized.match(new RegExp(`${datePattern}\\s*(?:发布|更新)`))?.[1],
  );
  const deadline = normalizeDateValue(
    normalized.match(new RegExp(`(?:截止|投递截止)[：: ]*\\s*${datePattern}`))?.[1],
  );

  return {
    job_id: jobId,
    title: title.slice(0, 300),
    company: COMPANY,
    location,
    publish_time: publish,
    deadline,
    url: absoluteUrl(url),
    description: null,
    requirements: normalized.slice(0, 8_000),
    source,
  };
}

export function parseJobListDocument(doc: Document): JobPosting[] {
  const anchors = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>('a[href*="/campus/position/"]'),
  );
  const seen = new Set<string>();
  const jobs: JobPosting[] = [];

  for (const anchor of anchors) {
    const href = anchor.getAttribute("href") ?? "";
    const match = href.match(/\/campus\/position\/(\d{4,})\/detail/);
    // 字节校招卡片把 job id 放在 data-id；href 兜底。
    const jobId = anchor.getAttribute("data-id") ?? match?.[1];
    if (!jobId || !/^\d{4,}$/.test(jobId) || seen.has(jobId)) continue;
    seen.add(jobId);

    const titleElement =
      anchor.querySelector<HTMLElement>(
        ".positionItem-title-text, [class*='positionItem-title-text'], [data-test='positionItem']",
      ) ?? null;
    const title = (titleElement?.textContent ?? extractTitle(anchor.textContent ?? ""))?.trim();
    if (!title) continue;

    const subTitle =
      anchor.querySelector<HTMLElement>(".positionItem-subTitle")?.textContent?.trim() ?? "";
    const location =
      CITIES.filter((city) => subTitle.includes(city)).join(" / ") ||
      CITIES.filter((city) => (anchor.textContent ?? "").includes(city)).join(" / ") ||
      null;

    const description =
      anchor.querySelector<HTMLElement>(".positionItem-jobDesc")?.textContent?.trim() ?? null;

    jobs.push({
      job_id: jobId,
      title: title.slice(0, 300),
      company: COMPANY,
      location,
      publish_time: null,
      deadline: null,
      url: absoluteUrl(href),
      description: description ? description.slice(0, 8_000) : null,
      requirements: null,
      source: "dom",
    });
  }

  return jobs;
}

export function parseJobDetailPayload(
  payload: unknown,
  jobId: string,
  url: string,
): JobDetail | null {
  const record = payload as Record<string, unknown> | null;
  const data = record?.data as Record<string, unknown> | undefined;
  const detail = (data?.job_post_detail ?? data ?? record?.result) as
    | Record<string, unknown>
    | undefined;
  if (!detail || typeof detail !== "object") return null;

  const id = String(detail.id ?? detail.job_id ?? "");
  if (id !== jobId) return null;

  const title = stripHtml(detail.title);
  const description = stripHtml(detail.description);
  if (!title || !description) return null;

  return {
    job_id: jobId,
    title: title.slice(0, 300),
    company: COMPANY,
    location: locationText(detail.city_info) ?? locationText(detail.city_list),
    description: description.slice(0, 8_000),
    requirements: stripHtml(detail.requirement)?.slice(0, 8_000) ?? null,
    url,
  };
}

export function parseJobDetailDocument(
  doc: Document,
  jobId: string,
  url: string,
): JobDetail | null {
  const title = doc
    .querySelector<HTMLElement>(".job-title, [class*='job-title']")
    ?.textContent?.trim();
  if (!title) return null;

  const blocks = Array.from(doc.querySelectorAll<HTMLElement>(".block-title"));
  const section = (label: string): string | null => {
    const titleElement = blocks.find((element) => element.textContent?.includes(label));
    const container = titleElement?.parentElement;
    if (!container) return null;
    const text = (container.textContent ?? "")
      .replace(titleElement?.textContent ?? "", "")
      .trim();
    return text || null;
  };

  const description = section("职位描述");
  if (!description) return null;

  return {
    job_id: jobId,
    title: title.slice(0, 300),
    company: COMPANY,
    location: null,
    description: description.slice(0, 8_000),
    requirements: section("职位要求")?.slice(0, 8_000) ?? null,
    url,
  };
}

const NEXT_SELECTORS = [
  'button[aria-label="next"]',
  'button[aria-label="Next"]',
  'button[aria-label="下一页"]',
  'a[aria-label="下一页"]',
  'li[title="下一页"]',
  ".ant-pagination-next",
  '[class*="pagination"] [class*="next"]',
  'a[rel="next"]',
];

export function isClickable(element: HTMLElement): boolean {
  if (element.hasAttribute("disabled")) return false;
  if (element.getAttribute("aria-disabled") === "true") return false;
  if (element.closest("[aria-disabled='true']")) return false;
  const className = typeof element.className === "string" ? element.className : "";
  return !/\bdisabled\b/i.test(className);
}

export function isActivePageControl(element: HTMLElement): boolean {
  const className = typeof element.className === "string" ? element.className : "";
  return (
    /(?:^|\s)(?:atsx-)?pagination-item-active(?:\s|$)/.test(className) ||
    /(?:^|\s)active(?:\s|$)/.test(className) ||
    element.getAttribute("aria-current") === "page"
  );
}

export function getFirstPageControl(doc: Document): HTMLElement | null {
  const selectors = [
    'li[title="1"]',
    'a[title="1"]',
    ".atsx-pagination-item-1",
    '[class*="pagination"] [title="1"]',
  ];
  for (const selector of selectors) {
    const element = doc.querySelector<HTMLElement>(selector);
    if (element) return element;
  }
  return null;
}

export function getPrevPageControl(doc: Document): HTMLElement | null {
  const selectors = [
    'li[title="上一页"]',
    'button[aria-label="上一页"]',
    'a[title="上一页"]',
    ".atsx-pagination-prev",
    '[class*="pagination"] [class*="prev"]',
  ];
  for (const selector of selectors) {
    const element = doc.querySelector<HTMLElement>(selector);
    if (element) return element;
  }
  return null;
}

export function getNextPageControl(doc: Document): HTMLElement | null {
  for (const selector of NEXT_SELECTORS) {
    const element = doc.querySelector<HTMLElement>(selector);
    if (element && isClickable(element)) return element;
  }
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>("button, a, li"));
  return (
    candidates.find(
      (element) => /下一页|next/i.test(element.textContent ?? "") && isClickable(element),
    ) ?? null
  );
}

export function domSignature(doc: Document): string {
  return Array.from(doc.querySelectorAll('a[href*="/campus/position/"]'))
    .map((anchor) => anchor.getAttribute("href") ?? "")
    .join("|");
}

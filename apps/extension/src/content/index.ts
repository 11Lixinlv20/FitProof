import type {
  CollectionState,
  CollectionStatus,
  FormAddAction,
  FormDescribeResponse,
  FormField,
  FormFieldDescriptor,
  FormFillItem,
  FormFillResult,
  FormScanResponse,
  FormSection,
  FormSectionKind,
  JobDetail,
  JobPosting,
} from "@fitproof/contracts";
import { dedupeJobs } from "@fitproof/domain";
import {
  humanizeFieldKey,
  isPromptText,
  labelLooksRequired,
  pickFieldLabel,
  placeholderFieldLabel,
  type LabelOptions,
} from "../lib/form-label";
import {
  adapterForHost,
  detectByteDancePageType,
  detectPageType,
  extractJobId,
  type PageInfo,
} from "../lib/page-context";
import {
  domSignature,
  getFirstPageControl,
  getNextPageControl,
  getPrevPageControl,
  isActivePageControl,
  isClickable,
  parseCollectionPayload,
  parseJobDetailDocument,
  parseJobDetailPayload,
  parseJobListDocument,
} from "../lib/bytedance";

const ADAPTER = "bytedance_campus";
const STORAGE_KEY = `fitproof:collect:${ADAPTER}`;
const COLLECTING_FLAG = "fitproof:collecting";
const MAX_JOBS = 300;
const MAX_PAGES = 30;
const PAGE_WAIT_MS = 6_000;
const MAX_CONSECUTIVE_EMPTY_PAGES = 3;
const MAX_RETRIES = 2;
const MAX_PAGE_JUMPS = 30;

const jobs = new Map<string, JobPosting>();
const duplicateIds = new Set<string>();
/** 最近一次列表 API 的岗位；用于采集启动时补全首屏（含发布时间/完整 JD）。 */
let latestListResponse: JobPosting[] = [];
/** 最近一次职位详情 API；用于侧边栏诊断。 */
let latestJobDetail: JobDetail | null = null;
let status: CollectionStatus = "idle";
let page = 0;
let duplicates = 0;
let warnings: string[] = [];
let message: string | null = null;
let startedAt: string | null = null;
let finishedAt: string | null = null;
let paused = false;
let stopped = false;
let runId = 0;
let networkSeq = 0;
let emptyPages = 0;
let persistTimer: number | null = null;

function hasJobPostingJsonLd(): boolean {
  const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
  return scripts.some((script) => {
    try {
      const value = JSON.parse(script.textContent ?? "");
      const items = Array.isArray(value?.["@graph"]) ? value["@graph"] : [value];
      return items.some((item) => item?.["@type"] === "JobPosting");
    } catch {
      return false;
    }
  });
}

function getPageInfo(): PageInfo {
  const url = new URL(window.location.href);
  const adapter = adapterForHost(url.hostname);
  const hasForm = Boolean(document.querySelector("form"));
  const hasJobPosting = hasJobPostingJsonLd();
  const pageType =
    adapter === "bytedance_campus"
      ? detectByteDancePageType(url)
      : detectPageType({ url: url.href, hasForm, hasJobPosting });

  return {
    title: document.title || "未命名页面",
    url: url.href,
    host: url.hostname,
    pageType,
    adapter,
    matched: pageType !== "unknown",
    jobId: extractJobId(url),
    company: adapter === "bytedance_campus" ? "字节跳动" : undefined,
  };
}

function toState(): CollectionState {
  return {
    status,
    adapter: ADAPTER,
    page,
    collected: jobs.size,
    duplicates,
    message,
    started_at: startedAt,
    finished_at: finishedAt,
    warnings: [...warnings].slice(-20),
  };
}

function snapshot(): { state: CollectionState } {
  return { state: toState() };
}

function persist(): void {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      void chrome.storage.local.set({
        [STORAGE_KEY]: {
          adapter: ADAPTER,
          jobs: [...jobs.values()],
          updated_at: new Date().toISOString(),
        },
      });
    } catch {
      // 存储不可用时静默失败；不影响采集。
    }
  }, 600);
}

async function loadPersisted(): Promise<JobPosting[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const value = result[STORAGE_KEY] as { jobs?: JobPosting[] } | undefined;
    return Array.isArray(value?.jobs)
      ? value.jobs.filter((job) => Boolean(job?.job_id && job?.title))
      : [];
  } catch {
    return [];
  }
}

function addJobs(incoming: JobPosting[]): number {
  let added = 0;
  for (const job of incoming) {
    if (jobs.size >= MAX_JOBS) break;
    const existing = jobs.get(job.job_id);
    if (existing) {
      if (!duplicateIds.has(job.job_id)) {
        duplicateIds.add(job.job_id);
        duplicates = duplicateIds.size;
      }
      jobs.set(job.job_id, dedupeJobs([existing, job])[0] ?? job);
      continue;
    }
    jobs.set(job.job_id, job);
    added += 1;
  }
  if (added > 0) persist();
  return added;
}

function scrapeCurrentPage(): number {
  return addJobs(parseJobListDocument(document));
}

/** 列表是客户端渲染的；等 DOM/接口出现岗位再判断“没有数据”。 */
async function waitForJobList(timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (jobs.size > 0) return true;
    scrapeCurrentPage();
    if (jobs.size > 0) return true;
    await sleep(250);
  }
  return jobs.size > 0;
}

async function waitForPageChange(run: number): Promise<void> {
  const before = domSignature(document);
  const beforeNetwork = networkSeq;
  const deadline = Date.now() + PAGE_WAIT_MS;
  while (Date.now() < deadline) {
    if (stopped || runId !== run) return;
    if (domSignature(document) !== before || networkSeq !== beforeNetwork) return;
    await sleep(200);
  }
}

/** 重新采集前回到第 1 页；优先点页码 1，其次连续点上一页。 */
async function goToFirstPage(run: number): Promise<void> {
  for (let attempt = 0; attempt < MAX_PAGE_JUMPS; attempt += 1) {
    if (stopped || runId !== run) return;

    const first = getFirstPageControl(document);
    if (first) {
      if (isActivePageControl(first)) return;
      sessionStorage.setItem(COLLECTING_FLAG, "1");
      first.click();
    } else {
      const prev = getPrevPageControl(document);
      if (!prev || !isClickable(prev)) return;
      sessionStorage.setItem(COLLECTING_FLAG, "1");
      prev.click();
    }

    message = `正在回到第 1 页…（${attempt + 1}）`;
    await waitForPageChange(run);
  }

  warnings.push("未能在 30 次内回到第 1 页，请手动回到第 1 页后重试。");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function handleNetworkResponse(payload: { url: string; status: number; body: string }): void {
  if (payload.status === 401 || /验证码|captcha|请登录|login required/i.test(payload.body.slice(0, 2_000))) {
    if (status === "running") {
      paused = true;
      status = "paused";
      message = "需要登录或验证码，完成验证后点「继续」。";
    } else {
      warnings.push("接口返回登录/验证码，已跳过。");
    }
    return;
  }

  if (payload.status === 403 || payload.status === 429 || payload.status >= 500) {
    warnings.push(`接口 HTTP ${payload.status}，已跳过该响应。`);
    return;
  }

  // 职位详情 API：/api/v1/job/posts/<id>
  const detailMatch = payload.url.match(/\/api\/v1\/job\/posts\/(\d+)/);
  const detailJobId = detailMatch?.[1];
  if (detailJobId) {
    try {
      const detail = parseJobDetailPayload(
        JSON.parse(payload.body),
        detailJobId,
        location.href,
      );
      if (detail) latestJobDetail = detail;
    } catch {
      // 详情响应解析失败时回退 DOM。
    }
    return;
  }

  try {
    const parsed = parseCollectionPayload(JSON.parse(payload.body), "api");
    if (parsed.length) {
      latestListResponse = parsed;
      // 采集开始前的首屏响应先缓存，启动时再写入，避免被 reset 清掉。
      if (status !== "idle") {
        const added = addJobs(parsed);
        networkSeq += added;
      }
    }
  } catch {
    // 非 JSON 响应（HTML、埋点等）忽略。
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data as
    | { channel?: string; payload?: { url: string; status: number; body: string } }
    | null;
  if (data?.channel !== "fitproof:network" || !data.payload) return;
  handleNetworkResponse(data.payload);
});

async function injectHook(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: "fitproof:inject-hook",
    })) as { ok?: boolean } | undefined;
    if (!response?.ok) warnings.push("接口抓取注入失败，使用 DOM 兜底。");
  } catch {
    warnings.push("接口抓取注入失败，使用 DOM 兜底。");
  }
}

function clickNextPage(): boolean {
  const control = getNextPageControl(document);
  if (!control) return false;
  control.scrollIntoView({ block: "center" });
  sessionStorage.setItem(COLLECTING_FLAG, "1");
  control.click();
  return true;
}

async function clickNextPageWithRetry(): Promise<boolean> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (stopped) return false;
    try {
      if (clickNextPage()) return true;
    } catch (error) {
      warnings.push(`翻页失败（第 ${attempt + 1} 次）：${String(error)}`);
    }
    await sleep(800);
  }
  return false;
}

function waitForNewContent(beforeJobs: number, beforeNetwork: number, run: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (runId !== run || stopped) {
        window.clearInterval(timer);
        resolve(false);
        return;
      }
      scrapeCurrentPage();
      if (jobs.size > beforeJobs || networkSeq > beforeNetwork) {
        window.clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - started > PAGE_WAIT_MS) {
        window.clearInterval(timer);
        resolve(false);
      }
    }, 250);
  });
}

function finish(next: CollectionStatus, nextMessage: string | null): void {
  status = next;
  message = nextMessage;
  finishedAt = new Date().toISOString();
  sessionStorage.removeItem(COLLECTING_FLAG);
  persist();
}

async function runLoop(run: number): Promise<void> {
  // 首次进入先等列表渲染，避免把“加载中”误判为“没有岗位”。
  if (page === 0) {
    const ready = await waitForJobList();
    if (stopped || runId !== run) return;
    if (!ready) warnings.push("当前页暂未渲染出岗位，继续尝试翻页。");
  }

  while (!stopped && runId === run && jobs.size < MAX_JOBS) {
    if (paused) {
      await sleep(400);
      continue;
    }

    scrapeCurrentPage();
    page += 1;

    if (jobs.size >= MAX_JOBS) {
      finish("completed", `已达上限 ${MAX_JOBS} 个岗位。`);
      return;
    }
    if (page >= MAX_PAGES) {
      finish("completed", `已达上限 ${MAX_PAGES} 页。`);
      return;
    }

    const beforeJobs = jobs.size;
    const beforeNetwork = networkSeq;
    const clicked = await clickNextPageWithRetry();
    if (!clicked) {
      if (jobs.size === 0) {
        finish(
          "failed",
          "当前页未找到岗位。请确认已登录、筛选有结果，或等列表加载完成后重试。",
        );
      } else {
        finish(
          "completed",
          page === 1 ? "未找到「下一页」控件，仅采集当前页。" : "已到最后一页。",
        );
      }
      return;
    }

    const changed = await waitForNewContent(beforeJobs, beforeNetwork, run);
    if (stopped || runId !== run) return;

    if (!changed) {
      emptyPages += 1;
      warnings.push(`第 ${page} 页未获取到新岗位。`);
      if (emptyPages >= MAX_CONSECUTIVE_EMPTY_PAGES) {
        finish("failed", `连续 ${MAX_CONSECUTIVE_EMPTY_PAGES} 页未获取到新岗位，已停止。`);
        return;
      }
    } else {
      emptyPages = 0;
    }
  }

  if (stopped || runId !== run) return;
  if (status === "running") finish("completed", "采集完成。");
}

/**
 * @param reset true 表示用户主动「重新采集」：清空本地旧结果，只采当前筛选条件；
 *              false 表示整页跳转后的断点恢复：合并本地已采集岗位。
 */
async function startCollection(reset = false): Promise<void> {
  if (status === "running") return;

  runId += 1;
  const run = runId;
  stopped = false;
  paused = false;
  emptyPages = 0;
  warnings = [];
  message = null;
  duplicates = 0;
  duplicateIds.clear();
  page = 0;
  networkSeq = 0;
  status = "running";
  startedAt = new Date().toISOString();
  finishedAt = null;
  jobs.clear();

  if (reset) {
    latestListResponse = [];
    try {
      await chrome.storage.local.remove(STORAGE_KEY);
    } catch {
      // 存储不可用时忽略；内存已清空。
    }

    // 重新采集必须从第 1 页开始，否则只会采到当前页。
    message = "正在回到第 1 页…";
    await goToFirstPage(run);
    if (runId !== run || stopped) return;
    message = null;
  } else {
    const persisted = await loadPersisted();
    if (persisted.length) {
      for (const job of persisted.slice(0, MAX_JOBS)) jobs.set(job.job_id, job);
      warnings.push(`已恢复本地 ${Math.min(persisted.length, MAX_JOBS)} 个岗位。`);
    }
  }

  // document_start 抓到的首屏 API（含发布时间/完整 JD）补全当前页。
  if (latestListResponse.length) {
    for (const job of latestListResponse.slice(0, MAX_JOBS)) jobs.set(job.job_id, job);
  }

  await injectHook();
  if (runId !== run || stopped) return;
  void runLoop(run);
}

function pauseCollection(): void {
  if (status !== "running") return;
  paused = true;
  status = "paused";
  message = "已暂停，点「继续」恢复。";
}

function resumeCollection(): void {
  if (status !== "paused") return;
  paused = false;
  status = "running";
  message = null;
}

function stopCollection(): void {
  if (status === "idle" || status === "completed" || status === "cancelled") return;
  stopped = true;
  paused = false;
  finish("cancelled", "已取消采集，已采集岗位保留。");
}

async function resetCollection(): Promise<void> {
  runId += 1;
  stopped = true;
  paused = false;
  jobs.clear();
  latestListResponse = [];
  status = "idle";
  page = 0;
  duplicates = 0;
  duplicateIds.clear();
  warnings = [];
  message = null;
  startedAt = null;
  finishedAt = null;
  sessionStorage.removeItem(COLLECTING_FLAG);
  try {
    await chrome.storage.local.remove(STORAGE_KEY);
  } catch {
    // ignore
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

const LABEL_CLASS = /label|form-item-label|formItemLabel/i;

// 真实字节校招网申使用 Formily（.ud-formily-item / .ud-formily-item-label），
// 旧版 Atsx（.atsx-form-item）与通用网站的 .form-item 一并兼容。
// 注意：不能用 [class*='formily-item']，它会先匹配到
// .ud-formily-item-control-content-component 这类子元素，导致取不到 item 的 data-*。
const FORM_ITEM_SELECTOR =
  ".ud-formily-item, .atsx-form-item, .form-item, [id^='formily-item-'], [class~='formily-item'], [class*='formItem'], [class*='formField']";
const FORM_ITEM_LABEL_SELECTOR =
  ".ud-formily-item-label, .atsx-form-item-label, [class*='form-item-label'], [class*='formItemLabel'], [class*='label'], [class*='Label'], label";
const SELECT_WIDGET_SELECTOR =
  ".ud__select, .ud__select__selector, .atsx-select, .ant-select, [role='combobox']";
const DATE_WIDGET_SELECTOR =
  ".throne-biz-date-range-picker, .throne-biz-date-range-picker-wrapper";
const CUSTOM_CONTROL_SELECTOR = `${SELECT_WIDGET_SELECTOR}, ${DATE_WIDGET_SELECTOR}`;

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function closestFormItem(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>(FORM_ITEM_SELECTOR);
}

/** Formily 把字段身份写在 input 或最近 item 的 data-* 属性上。 */
function formData(element: HTMLElement, attribute: string): string | null {
  const item = closestFormItem(element);
  return (
    nonEmpty(element.getAttribute(attribute)) ??
    nonEmpty(item?.getAttribute(attribute))
  );
}

function fieldKey(element: HTMLElement): string | null {
  return (
    formData(element, "data-form-field-id") ??
    formData(element, "data-form-field-name") ??
    nonEmpty(element.getAttribute("name")) ??
    nonEmpty(element.id)
  );
}

function textOf(element: Element | null | undefined): string | null {
  if (!element) return null;
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 160 || isPromptText(text)) return null;
  return text;
}

function wrappingLabelText(element: HTMLElement): string | null {
  const labels = (element as HTMLInputElement).labels;
  if (!labels || labels.length === 0) return null;
  const text = Array.from(labels)
    .map((label) => label.textContent ?? "")
    .join(" ");
  // 有的输入框把 placeholder 文案渲染在包裹 label 里，不能当字段名。
  const placeholder = element.getAttribute("placeholder")?.trim();
  if (placeholder && text.trim() === placeholder) return null;
  return text;
}

function previousLabelText(element: HTMLElement): string | null {
  // 回退：输入框前面的 label/span（不读 placeholder，避免把“请输入…”当字段名）。
  let node: HTMLElement | null = element;
  for (let depth = 0; depth < 5 && node; depth += 1) {
    let sibling = node.previousElementSibling;
    for (let index = 0; sibling && index < 3; index += 1) {
      const className = typeof sibling.className === "string" ? sibling.className : "";
      const labelLike =
        sibling.tagName === "LABEL" ||
        sibling.tagName === "SPAN" ||
        LABEL_CLASS.test(className);
      if (labelLike) {
        const text = textOf(sibling) ?? textOf(sibling.querySelector("label, span"));
        if (text) return text;
      }
      sibling = sibling.previousElementSibling;
    }
    node = node.parentElement;
  }
  return null;
}

function sectionHeading(element: HTMLElement): string | null {
  const container = element.closest<HTMLElement>(
    "[class*='section'], [class*='module'], [class*='group'], [class*='Section'], section, form",
  );
  const heading = container?.querySelector<HTMLElement>(
    "h1, h2, h3, h4, [class*='title'], [class*='Title']",
  );
  const text = (heading?.textContent ?? "").replace(/\s+/g, " ").trim();
  return text && text.length <= 40 ? text : null;
}

function findLabelText(element: HTMLElement, options: LabelOptions = {}): string {
  const item = closestFormItem(element);
  const itemLabel =
    item?.querySelector<HTMLElement>(FORM_ITEM_LABEL_SELECTOR)?.textContent ?? null;

  const labelledBy = element.getAttribute("aria-labelledby");
  const labelledByText = labelledBy
    ? labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
    : null;

  const forLabel = element.id
    ? document.querySelector<HTMLLabelElement>(
        `label[for="${escapeAttribute(element.id)}"]`,
      )?.textContent ?? null
    : null;

  const label = pickFieldLabel(
    {
      i18nName: formData(element, "data-form-field-i18n-name"),
      forLabel,
      labelledBy: labelledByText,
      ariaLabel: element.getAttribute("aria-label"),
      itemLabel,
      wrappingLabel: wrappingLabelText(element),
      previousLabel: previousLabelText(element),
      placeholderLabel: placeholderFieldLabel(element.getAttribute("placeholder")),
      fallbackName: fieldKey(element),
    },
    options,
  );

  if (!label.startsWith("未命名字段")) return label;
  // 仍然拿不到名称时，用最近的区块标题补上下文，至少让人和映射规则能识别。
  const heading = sectionHeading(element);
  return heading ? `${heading} · ${label}` : label;
}

function isFieldRequired(element: HTMLElement): boolean {
  const input = element as HTMLInputElement;
  if (input.required || element.getAttribute("aria-required") === "true") return true;
  const item = closestFormItem(element);
  const rawLabel = item?.querySelector<HTMLElement>(FORM_ITEM_LABEL_SELECTOR)?.textContent;
  return labelLooksRequired(rawLabel);
}

function buildSelector(element: HTMLElement): string {
  if (element.id) {
    const selector = `#${CSS.escape(element.id)}`;
    // Formily 数组卡片的 item id 可能重复（两段教育都叫 formily-item-school）。
    if (document.querySelectorAll(selector).length === 1) return selector;
  }

  const fieldId = nonEmpty(element.getAttribute("data-form-field-id"));
  if (fieldId) {
    const selector = `${element.tagName.toLowerCase()}[data-form-field-id="${escapeAttribute(fieldId)}"]`;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }

  const name = nonEmpty(element.getAttribute("name"));
  if (name) {
    const selector = `${element.tagName.toLowerCase()}[name="${escapeAttribute(name)}"]`;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }

  const parts: string[] = [];
  let node: HTMLElement | null = element;
  while (node && node !== document.body && parts.length < 10) {
    const current: HTMLElement = node;
    const parent = current.parentElement;
    if (!parent) break;
    const siblings = Array.from(parent.children).filter(
      (child) => (child as HTMLElement).tagName === current.tagName,
    );
    parts.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`);
    node = parent;
  }
  return parts.join(" > ");
}

/** 自定义控件的稳定选择器：优先指向 Formily item 根节点。 */
function buildControlSelector(element: HTMLElement): string {
  const item = closestFormItem(element);
  if (item) {
    if (item.id) {
      const selector = `#${CSS.escape(item.id)}`;
      if (document.querySelectorAll(selector).length === 1) return selector;
    }
    const fieldId = nonEmpty(item.getAttribute("data-form-field-id"));
    if (fieldId) {
      const selector = `[data-form-field-id="${escapeAttribute(fieldId)}"]`;
      if (document.querySelectorAll(selector).length === 1) return selector;
    }
    return buildSelector(item);
  }
  return buildSelector(element);
}

function isElementVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    style.display !== "none" &&
    style.visibility !== "hidden"
  );
}

const WEAK_FIELD_LABEL = /^(?:未命名字段|表单字段|字段(?:\s*\d+)?$)/;

function resolveFieldLabel(element: HTMLElement, label: string): string {
  if (!WEAK_FIELD_LABEL.test(label)) return label;
  // 真实页面里 start_end_time / education_type / degree 这类控件偶尔取不到标签，
  // 但 Formily 字段名是稳定的，直接映射成中文。
  return humanizeFieldKey(fieldKey(element)) ?? label;
}

function toFormField(
  element: HTMLElement,
  index: number,
  label: string,
  prefix = "field",
): FormField {
  const input = element as HTMLInputElement;
  const type = (input.type || "").toLowerCase();
  const selectWidget = Boolean(element.closest(SELECT_WIDGET_SELECTOR));
  const dateWidget = Boolean(element.closest(DATE_WIDGET_SELECTOR));
  const custom = selectWidget || dateWidget;
  const fieldType = dateWidget
    ? "date"
    : selectWidget
      ? "select"
      : element.tagName === "TEXTAREA"
        ? "textarea"
        : element.tagName === "SELECT"
          ? "select"
          : type === "file"
            ? "file"
            : type === "date"
              ? "date"
              : "text";

  const select = element as unknown as HTMLSelectElement;
  const options =
    element.tagName === "SELECT"
      ? Array.from(select.options)
          .map((option) => (option.textContent ?? "").trim())
          .filter(Boolean)
      : [];

  return {
    field_id: `${prefix}-${index}`,
    label: resolveFieldLabel(element, label),
    name: fieldKey(element),
    type: fieldType,
    required: isFieldRequired(element),
    options,
    value: input.value || null,
    // 自定义下拉/日期控件的 selector 指向整个 Formily item，填写时再找真实触发元素。
    selector: custom ? buildControlSelector(element) : buildSelector(element),
    control: custom ? "custom" : "native",
    placeholder: element.getAttribute("placeholder"),
  };
}

function uniqueAddActions(actions: FormAddAction[]): FormAddAction[] {
  const seen = new Set<string>();
  return actions.filter((action) => {
    const key = action.label.replace(/\s+/g, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 识别「添加教育经历 / 新增实习」这类动态区块入口。 */
function scanAddActions(root: ParentNode = document): FormAddAction[] {
  const clickable = Array.from(
    root.querySelectorAll<HTMLElement>(
      "button, a, [role='button'], [class*='btn'], [class*='button'], div, span",
    ),
  ).filter((element) => {
    if (!isElementVisible(element) || element.hasAttribute("disabled")) return false;
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 30 || !/添加|新增|继续添加|Add/i.test(text)) return false;
    // 只保留真正承载这段文案的最深层元素，避免把整块 section 当按钮。
    return !Array.from(element.querySelectorAll<HTMLElement>("*")).some((child) => {
      const childText = (child.textContent ?? "").replace(/\s+/g, " ").trim();
      return (
        childText &&
        childText.length <= text.length &&
        /添加|新增|Add/i.test(childText)
      );
    });
  });

  const seen = new Set<string>();
  const actions: FormAddAction[] = [];

  clickable.forEach((button, index) => {
    const selector = buildSelector(button);
    if (seen.has(selector)) return;
    seen.add(selector);

    const own = (button.textContent ?? "").replace(/\s+/g, " ").trim();
    let label = own;
    if (/^(添加|新增|继续添加)$/.test(own)) {
      // 先按数组字段名补上下文（作品区里有证书/语言/社交账号多个数组）。
      const group = arrayGroupOf(button);
      const groupLabel = ARRAY_LABELS[group];
      if (groupLabel) {
        label = `${own} · ${groupLabel}`;
      } else {
        // 只有「添加」两个字时，补上所在区块的标题，便于用户判断。
        const container = button.closest<HTMLElement>(
          "[class*='section'], [class*='module'], [class*='group'], section, form",
        );
        const heading = container?.querySelector<HTMLElement>(
          "h1, h2, h3, h4, [class*='title'], [class*='Title']",
        );
        const headingText = (heading?.textContent ?? "").replace(/\s+/g, " ").trim();
        if (headingText) label = `${own} · ${headingText.slice(0, 40)}`;
      }
    }

    actions.push({
      action_id: `add-${index}`,
      label: label.slice(0, 120) || "添加区块",
      selector,
    });
  });

  return actions.slice(0, 20);
}

interface CollectedField {
  field: FormField;
  element: HTMLElement | null;
}

const HEADING_SELECTOR =
  "h1, h2, h3, h4, h5, [class*='title'], [class*='Title'], [class*='heading'], [class*='Heading']";

const SECTION_DEFS: Array<{ kind: FormSectionKind; pattern: RegExp }> = [
  { kind: "basic", pattern: /基本信息|个人信息|基础信息|个人资料/ },
  { kind: "education", pattern: /教育经历|教育背景|学历信息/ },
  { kind: "internship", pattern: /实习经历|实习经验/ },
  { kind: "work", pattern: /工作经历|工作经验/ },
  { kind: "project", pattern: /项目经历|项目经验/ },
  { kind: "works", pattern: /作品|作品集|附件|portfolio/i },
];

// 字节校招真实结构：applyFormModuleWrapper-* 是分区，apply-form-array-card-* 是重复条目。
const BYTE_SECTION_SELECTOR =
  "[class*='applyFormModuleWrapper-windows'], [class*='applyFormModuleWrapper-placeholder']";
const BYTE_SECTION_TITLE_SELECTOR = "[class*='applyFormModuleWrapper-title']";
const BYTE_ARRAY_CARD_SELECTOR = "[class*='apply-form-array-card']";

function cleanTextOf(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

function collectFields(root: ParentNode, prefix: string): CollectedField[] {
  const elements = Array.from(
    root.querySelectorAll<HTMLElement>(
      "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']), textarea, select",
    ),
  );
  const collected: CollectedField[] = [];
  const processedItems = new Set<HTMLElement>();
  const skipped = new Set<HTMLElement>();

  // 先按 name / Formily 字段 id 收集单选、复选组。
  const choiceGroups = new Map<string, HTMLInputElement[]>();
  elements.forEach((element, index) => {
    const input = element as HTMLInputElement;
    const type = (input.type || "").toLowerCase();
    if (type !== "radio" && type !== "checkbox") return;
    const key = nonEmpty(input.getAttribute("name")) ?? fieldKey(input) ?? `choice-${index}`;
    if (!choiceGroups.has(key)) choiceGroups.set(key, []);
    choiceGroups.get(key)!.push(input);
  });

  elements.forEach((element, index) => {
    if (skipped.has(element)) return;
    const input = element as HTMLInputElement;
    const type = (input.type || "").toLowerCase();
    if (type === "password") return;

    if (type === "radio" || type === "checkbox") {
      const key = nonEmpty(input.getAttribute("name")) ?? fieldKey(input) ?? `choice-${index}`;
      const group = choiceGroups.get(key) ?? [input];
      group.forEach((member) => skipped.add(member));
      const first = group[0] ?? input;
      const groupName = nonEmpty(first.getAttribute("name"));

      const field: FormField = {
        field_id: `${prefix}-group-${index}`,
        // 单选/复选组的字段名取问题本身，不取第一个选项的 label。
        label: resolveFieldLabel(
          first,
          findLabelText(first, { ignoreWrappingLabel: Boolean(groupName) }),
        ),
        name: fieldKey(first),
        type: first.type === "radio" ? "radio" : "checkbox",
        required: isFieldRequired(first),
        options: group.map((member) =>
          (member.closest("label")?.textContent ?? member.value ?? "")
            .replace(/\s+/g, " ")
            .trim(),
        ),
        value: group.find((member) => member.checked)?.value ?? null,
        selector: groupName
          ? `input[name="${escapeAttribute(groupName)}"]`
          : buildSelector(first),
        control: "native",
        placeholder: first.getAttribute("placeholder"),
      };
      collected.push({ field, element: first });

      const item = closestFormItem(first);
      if (item) processedItems.add(item);
      return;
    }

    const item = closestFormItem(element);
    if (!item) {
      collected.push({
        field: toFormField(element, index, findLabelText(element), prefix),
        element,
      });
      return;
    }
    if (processedItems.has(item)) return;
    processedItems.add(item);

    // 一个 Formily item 可能包含多个原生 input（区号下拉 + 手机号、开始/结束日期），
    // 只输出一个字段；优先选带 data-form-field-id 的真正输入框。
    const candidates = elements.filter((candidate) => {
      if (skipped.has(candidate)) return false;
      const candidateInput = candidate as HTMLInputElement;
      const candidateType = (candidateInput.type || "").toLowerCase();
      if (
        candidateType === "radio" ||
        candidateType === "checkbox" ||
        candidateType === "password"
      ) {
        return false;
      }
      return closestFormItem(candidate) === item;
    });
    const primary =
      candidates.find((candidate) => nonEmpty(candidate.getAttribute("data-form-field-id"))) ??
      candidates[0] ??
      element;

    collected.push({
      field: toFormField(primary, index, findLabelText(primary), prefix),
      element: primary,
    });
  });

  return collected;
}

function domDepth(element: HTMLElement): number {
  let depth = 0;
  let node: HTMLElement | null = element;
  while (node) {
    depth += 1;
    node = node.parentElement;
  }
  return depth;
}

function isSectionHeading(element: HTMLElement): boolean {
  if (!isElementVisible(element)) return false;
  const text = cleanTextOf(element);
  return (
    text.length > 0 &&
    text.length <= 30 &&
    SECTION_DEFS.some((def) => def.pattern.test(text))
  );
}

function findSectionContainer(heading: HTMLElement): HTMLElement | null {
  let node = heading.parentElement;
  let best: HTMLElement | null = node;
  for (let depth = 0; node && node !== document.body && depth < 10; depth += 1, node = node.parentElement) {
    // 父容器里出现另一个区块标题时停止，避免把一个区块扩大到整张表单。
    const hasOtherHeading = Array.from(
      node.querySelectorAll<HTMLElement>(HEADING_SELECTOR),
    ).some((candidate) => candidate !== heading && isSectionHeading(candidate));
    if (hasOtherHeading) break;
    best = node;
    if (node.querySelector(FORM_ITEM_SELECTOR) || scanAddActions(node).length > 0) {
      return node;
    }
  }
  return best;
}

function hasRemoveControl(node: HTMLElement): boolean {
  return Array.from(
    node.querySelectorAll<HTMLElement>("button, a, [role='button'], span, div"),
  ).some((element) => {
    if (!isElementVisible(element)) return false;
    const text = cleanTextOf(element);
    return text.length > 0 && text.length <= 12 && /删除|移除|Delete|Remove/i.test(text);
  });
}

function findBlockRoot(element: HTMLElement, container: HTMLElement): HTMLElement {
  // 重复条目通常带「删除 / 移除」按钮；取包含该按钮、且离 container 最近的祖先。
  let node = element.parentElement;
  let highest: HTMLElement | null = null;
  while (node && node !== container) {
    if (hasRemoveControl(node)) highest = node;
    node = node.parentElement;
  }
  if (highest) return highest;

  // 没有删除按钮时，用 container 下并列的、包含表单项的直接子节点当区块。
  let child: HTMLElement | null = element;
  while (child && child.parentElement && child.parentElement !== container) {
    child = child.parentElement;
  }
  if (child && child.parentElement === container) {
    const siblingBlocks = Array.from(container.children).filter((candidate) =>
      candidate.querySelector(FORM_ITEM_SELECTOR),
    );
    if (siblingBlocks.length > 1) return child;
  }
  return container;
}

function blockLabel(
  root: HTMLElement,
  container: HTMLElement,
  index: number,
  fields: CollectedField[],
): string {
  if (root === container) {
    return fields.length ? "全部字段" : `第 ${index + 1} 段`;
  }
  const summary = fields
    .map((item) => item.field)
    .find(
      (field) =>
        field.value && /学校|公司|项目|单位|标题|职位|岗位/.test(field.label),
    )?.value;
  return summary
    ? `第 ${index + 1} 段 · ${summary.slice(0, 30)}`
    : `第 ${index + 1} 段`;
}

function byteBlockLabel(
  card: HTMLElement | null,
  index: number,
  fields: CollectedField[],
): string {
  if (!card) {
    return fields.length ? "全部字段" : `第 ${index + 1} 段`;
  }
  const summary = fields
    .map((item) => item.field)
    .find(
      (field) =>
        field.value &&
        /学校|公司|项目|单位|标题|职位|岗位|作品/.test(field.label),
    )?.value;
  return summary
    ? `第 ${index + 1} 段 · ${summary.slice(0, 30)}`
    : `第 ${index + 1} 段`;
}

const ARRAY_LABELS: Record<string, string> = {
  education_list: "教育经历",
  internship_list: "实习经历",
  career_list: "工作经历",
  project_list: "项目经历",
  works_list: "作品",
  competition_list: "竞赛",
  certificate_list: "证书",
  language_list: "语言",
  sns_list: "社交账号",
};

function arrayGroupOf(card: HTMLElement): string {
  // 卡片最近的 Formily item 是数组根，如 formily-item-education_list。
  const item = card.closest<HTMLElement>(".ud-formily-item, [id^='formily-item-']");
  return (
    nonEmpty(item?.getAttribute("data-form-field-id")) ??
    nonEmpty(item?.getAttribute("data-form-field-name")) ??
    item?.id?.replace(/^formily-item-/, "") ??
    ""
  );
}

/** 字节校招真实 DOM：按 applyFormModuleWrapper 分区、apply-form-array-card 分条。 */
function scanByteDanceSections(collected: CollectedField[]): FormSection[] | null {
  const containers = Array.from(
    document.querySelectorAll<HTMLElement>(BYTE_SECTION_SELECTOR),
  ).filter(
    (element) =>
      (isElementVisible(element) ||
        Boolean(element.querySelector("input, textarea, select"))) &&
      !element.parentElement?.closest(BYTE_SECTION_SELECTOR),
  );
  if (containers.length === 0) return null;

  const assigned = new Set<CollectedField>();
  const sections: FormSection[] = [];

  containers.forEach((container) => {
    const titleElement = container.querySelector<HTMLElement>(
      BYTE_SECTION_TITLE_SELECTOR,
    );
    const title = cleanTextOf(titleElement ?? container).slice(0, 120);
    const def = SECTION_DEFS.find((item) => item.pattern.test(title));
    if (!def) return;

    const items = collected.filter(
      (item) => item.element && container.contains(item.element),
    );
    items.forEach((item) => assigned.add(item));

    const cards = Array.from(
      container.querySelectorAll<HTMLElement>(BYTE_ARRAY_CARD_SELECTOR),
    ).filter(
      (card) =>
        card.closest(BYTE_ARRAY_CARD_SELECTOR) === card && isElementVisible(card),
    );

    const blocksMap = new Map<HTMLElement | null, CollectedField[]>();
    for (const item of items) {
      const card =
        item.element?.closest<HTMLElement>(BYTE_ARRAY_CARD_SELECTOR) ?? null;
      const key = card && cards.includes(card) ? card : null;
      if (!blocksMap.has(key)) blocksMap.set(key, []);
      blocksMap.get(key)!.push(item);
    }

    const orderedKeys: Array<HTMLElement | null> = [
      ...cards.filter((card) => blocksMap.has(card)),
      ...(blocksMap.has(null) ? [null] : []),
    ];

    const blocks = orderedKeys.map((card, index) => {
      const blockFields = blocksMap.get(card) ?? [];
      return {
        block_id: `${def.kind}-block-${index + 1}`,
        label: byteBlockLabel(card, index, blockFields),
        group: card ? arrayGroupOf(card) : "",
        fields: blockFields.map((item) => item.field),
      };
    });

    const section: FormSection = {
      section_id: `section-${sections.length + 1}`,
      kind: def.kind,
      title,
      blocks,
      add_actions: uniqueAddActions(scanAddActions(container)).slice(0, 10),
    };
    if (section.blocks.length === 0) {
      // 空分区也保留，侧边栏会提示「未扫描到字段」，便于区分未展开/未识别。
      section.blocks = [
        {
          block_id: `${def.kind}-empty`,
          label: "未扫描到字段",
          group: "",
          fields: [],
        },
      ];
    }
    sections.push(section);
  });

  const others = collected.filter((item) => !assigned.has(item));
  if (others.length > 0) {
    sections.push({
      section_id: `section-${sections.length + 1}`,
      kind: "other",
      title: "其他字段",
      blocks: [
        {
          block_id: "other-block-1",
          label: "未归入分区的字段",
          group: "",
          fields: others.map((item) => item.field),
        },
      ],
      add_actions: [],
    });
  }

  return sections;
}

function scanSections(collected: CollectedField[]): FormSection[] {
  const byteSections = scanByteDanceSections(collected);
  if (byteSections) return byteSections;

  const headings = Array.from(
    document.querySelectorAll<HTMLElement>(HEADING_SELECTOR),
  ).filter(isSectionHeading);

  const anchors = headings
    .map((heading) => {
      const text = cleanTextOf(heading);
      const def = SECTION_DEFS.find((item) => item.pattern.test(text));
      const container = findSectionContainer(heading);
      return def && container
        ? { heading, text: text.slice(0, 120), def, container }
        : null;
    })
    .filter((anchor): anchor is NonNullable<typeof anchor> => Boolean(anchor));

  const seenContainers = new Set<HTMLElement>();
  const uniqueAnchors = anchors.filter((anchor) => {
    if (seenContainers.has(anchor.container)) return false;
    seenContainers.add(anchor.container);
    return true;
  });

  const grouped = new Map<HTMLElement, CollectedField[]>();
  const others: CollectedField[] = [];

  for (const item of collected) {
    if (!item.element) {
      others.push(item);
      continue;
    }
    const candidates = uniqueAnchors
      .filter((anchor) => anchor.container.contains(item.element))
      .sort((a, b) => domDepth(b.container) - domDepth(a.container));
    const anchor = candidates[0];
    if (!anchor) {
      others.push(item);
      continue;
    }
    if (!grouped.has(anchor.container)) grouped.set(anchor.container, []);
    grouped.get(anchor.container)!.push(item);
  }

  const sections: FormSection[] = [];
  for (const anchor of uniqueAnchors) {
    const items = grouped.get(anchor.container) ?? [];
    const blocks = new Map<HTMLElement, CollectedField[]>();
    for (const item of items) {
      if (!item.element) continue;
      const root = findBlockRoot(item.element, anchor.container);
      if (!blocks.has(root)) blocks.set(root, []);
      blocks.get(root)!.push(item);
    }

    const orderedRoots = Array.from(blocks.keys()).sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );

    const section: FormSection = {
      section_id: `section-${sections.length + 1}`,
      kind: anchor.def.kind,
      title: anchor.text,
      blocks: orderedRoots.map((root, index) => ({
        block_id: `${anchor.def.kind}-block-${index + 1}`,
        label: blockLabel(root, anchor.container, index, blocks.get(root) ?? []),
        group: "",
        fields: (blocks.get(root) ?? []).map((item) => item.field),
      })),
      add_actions: uniqueAddActions(scanAddActions(anchor.container)).slice(0, 10),
    };

    if (section.blocks.length > 0 || section.add_actions.length > 0) {
      sections.push(section);
    }
  }

  if (others.length > 0) {
    sections.push({
      section_id: `section-${sections.length + 1}`,
      kind: "other",
      title: "其他字段",
      blocks: [
        {
          block_id: "other-block-1",
          label: "未归入分区的字段",
          group: "",
          fields: others.map((item) => item.field),
        },
      ],
      add_actions: [],
    });
  }

  return sections;
}

function sectionHintFor(element: HTMLElement): string | null {
  const byteSection = element.closest<HTMLElement>(BYTE_SECTION_SELECTOR);
  const title = byteSection?.querySelector<HTMLElement>(BYTE_SECTION_TITLE_SELECTOR);
  const byteTitle = title ? cleanTextOf(title) : "";
  if (byteTitle) return byteTitle.slice(0, 120);
  return sectionHeading(element);
}

const PII_TEXT =
  /(?:\b[\w.+-]+@[\w.-]+\.\w+\b|\b\d{7,}\b|\b\d{15,18}[xX]?\b)/;

function looksLikePii(text: string): boolean {
  return PII_TEXT.test(text);
}

function uniqueTexts(values: Array<string | null | undefined>, limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = value
      ?.replace(/\s+/g, " ")
      .replace(/^[*＊\s]+|[*＊\s]+$/g, "")
      .trim();
    if (!text || text.length > 200 || isPromptText(text) || looksLikePii(text)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function labelCandidatesFor(
  element: HTMLElement,
  field: FormField,
): string[] {
  const item = closestFormItem(element);
  const itemLabel =
    item?.querySelector<HTMLElement>(FORM_ITEM_LABEL_SELECTOR)?.textContent ?? null;
  const labelledBy = element.getAttribute("aria-labelledby");
  const labelledByText = labelledBy
    ? labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
    : null;
  const forLabel = element.id
    ? document.querySelector<HTMLLabelElement>(
        `label[for="${escapeAttribute(element.id)}"]`,
      )?.textContent ?? null
    : null;

  return uniqueTexts(
    [
      formData(element, "data-form-field-i18n-name"),
      forLabel,
      labelledByText,
      element.getAttribute("aria-label"),
      itemLabel,
      wrappingLabelText(element),
      previousLabelText(element),
      placeholderFieldLabel(element.getAttribute("placeholder")),
      humanizeFieldKey(field.name),
      field.label.startsWith("未命名字段") ? null : field.label,
    ],
    8,
  );
}

function nearbyTextsFor(element: HTMLElement): string[] {
  const collected: Array<string | null | undefined> = [];
  let node = element.parentElement;
  for (let depth = 0; node && depth < 3; depth += 1, node = node.parentElement) {
    for (const child of Array.from(node.children)) {
      if (child === element || child.contains(element)) continue;
      collected.push(cleanTextOf(child).slice(0, 80));
    }
  }
  return uniqueTexts(collected, 8);
}

export function describeForm(): FormDescribeResponse {
  const collected = collectFields(document, "field");
  const fields: FormFieldDescriptor[] = collected.slice(0, 150).map(({ field, element }) => {
    const candidates = element ? labelCandidatesFor(element, field) : [];
    return {
      field_id: field.field_id,
      label: field.label,
      name: field.name,
      tag: element?.tagName.toLowerCase() ?? "input",
      type: field.type,
      control: field.control,
      required: field.required,
      placeholder: field.placeholder,
      label_candidates: candidates,
      nearby_text: element ? nearbyTextsFor(element) : [],
      section_hint: element ? sectionHintFor(element) : null,
      options: field.options.slice(0, 50),
      needs_semantic:
        field.label.startsWith("未命名字段") ||
        /(?:^|\s)字段\s*\d+$/.test(field.label) ||
        field.label === "表单字段" ||
        candidates.length === 0,
    };
  });

  return {
    fields,
    // 只发送站点来源与路径，去掉可能带 token 的 query / hash。
    url: `${location.origin}${location.pathname}`,
    title: document.title || "网页表单",
  };
}

export function scanForm(): FormScanResponse {
  const warnings: string[] = [];
  if (window.top !== window) {
    warnings.push("表单在 iframe 中，扩展只能扫描当前文档。");
  }

  const collected = collectFields(document, "field");
  const fields = collected.map((item) => item.field);
  const sections = scanSections(collected);
  for (const section of sections) {
    const fieldCount = section.blocks.reduce(
      (total, block) => total + block.fields.length,
      0,
    );
    if (fieldCount === 0) {
      warnings.push(
        `${section.title} 未扫描到字段；请确认该区块已展开并等待渲染后重新扫描。`,
      );
    }
  }

  const unnamed = fields.filter((field) => field.label.startsWith("未命名字段"));
  if (unnamed.length > 0) {
    const details = unnamed.slice(0, 4).map((field) => {
      const element = document.querySelector<HTMLElement>(field.selector);
      const item = element ? closestFormItem(element) : null;
      return `${field.field_id}:${field.name ?? "-"}/${element?.tagName.toLowerCase() ?? "?"}/${field.placeholder ?? "-"}/item=${item?.id ?? "-"}`;
    });
    warnings.push(
      `仍有 ${unnamed.length} 个字段未能识别名称：${details.join("；")}`,
    );

    // 仍然拿不到真实名称时，用「区块 · 第几段 · 字段序号」代替，
    // 不让界面出现无上下文的“未命名字段”；映射会保持人工。
    if (sections.length > 0) {
      for (const section of sections) {
        for (const block of section.blocks) {
          block.fields.forEach((field, index) => {
            if (field.label.startsWith("未命名字段")) {
              field.label = `${section.title} · ${block.label} · 字段 ${index + 1}`;
            }
          });
        }
      }
    } else {
      fields.forEach((field, index) => {
        if (field.label.startsWith("未命名字段")) {
          field.label = `表单字段 ${index + 1}`;
        }
      });
    }
  }

  return {
    fields,
    sections,
    add_actions: uniqueAddActions(scanAddActions(document)),
    url: location.href,
    title: document.title || "网申表单",
    warnings,
  };
}

async function waitFor<T>(
  read: () => T | null,
  timeoutMs: number,
  intervalMs = 120,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await sleep(intervalMs);
  }
  return read();
}

function normalizeChoice(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，,。./|·、;；:：()（）[\]【】"'“”]/g, "");
}

/** 页面弹出的下拉选项。UD / Atsx / Ant / 原生 listbox 都覆盖。 */
function selectOptions(): HTMLElement[] {
  const selectors = [
    "[role='option']",
    ".ud__select__option",
    ".ud__select-option",
    "[class*='select-option']",
    "[class*='selectOption']",
    ".atsx-select-dropdown-menu-item",
    ".ant-select-item-option",
    "[class*='dropdown'] [class*='option']",
    "[class*='dropdown'] li",
    "[class*='select'] [role='option']",
    "[class*='select'] [class*='item']",
    "[class*='popup'] [class*='option']",
    "[class*='menu'] [class*='item']",
    "[class*='listbox'] [role='option']",
  ];
  const seen = new Set<HTMLElement>();
  const options: HTMLElement[] = [];
  for (const selector of selectors) {
    for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      if (seen.has(element) || !isElementVisible(element)) continue;
      const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 60) continue;
      seen.add(element);
      options.push(element);
    }
  }
  return options;
}

function matchOption(options: HTMLElement[], value: string): HTMLElement | null {
  const target = normalizeChoice(value);
  if (!target) return null;
  const exact = options.find(
    (option) => normalizeChoice(option.textContent ?? "") === target,
  );
  if (exact) return exact;
  return (
    options.find((option) => {
      const text = normalizeChoice(option.textContent ?? "");
      return text.length >= 2 && (target.includes(text) || text.includes(target));
    }) ?? null
  );
}

function dispatchClick(element: HTMLElement): void {
  element.scrollIntoView({ block: "center" });
  const rect = element.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  if (typeof PointerEvent !== "undefined") {
    element.dispatchEvent(new PointerEvent("pointerdown", init));
  }
  element.dispatchEvent(new MouseEvent("mousedown", init));
  if (typeof PointerEvent !== "undefined") {
    element.dispatchEvent(new PointerEvent("pointerup", init));
  }
  element.dispatchEvent(new MouseEvent("mouseup", init));
  element.click();
}

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const prototype =
    element.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function readCustomValue(root: HTMLElement): string | null {
  const control =
    root.querySelector<HTMLElement>(".ud-formily-item-control, .atsx-form-item-control") ??
    root;
  const text = (control.textContent ?? "").replace(/\s+/g, " ").trim();
  const inputValues = Array.from(control.querySelectorAll<HTMLInputElement>("input"))
    .map((input) => input.value?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
  const combined = `${text} ${inputValues}`.trim();
  return combined || null;
}

async function fillCustomSelect(
  root: HTMLElement,
  value: string,
): Promise<{ ok: boolean; current: string | null; message?: string }> {
  const trigger =
    root.querySelector<HTMLElement>(
      ".ud__select__selector, .atsx-select-selection, .ant-select-selection",
    ) ??
    root.querySelector<HTMLElement>(
      "[role='combobox'], input.ud__native-input, input.atsx-select-search__field",
    ) ??
    root.querySelector<HTMLElement>(".ud__select, .atsx-select, .ant-select") ??
    root.querySelector<HTMLElement>("input, textarea");

  if (!trigger) {
    return { ok: false, current: readCustomValue(root), message: "未找到下拉控件" };
  }

  dispatchClick(trigger);
  await sleep(300);

  const name = `${root.id} ${root.getAttribute("data-form-field-name") ?? ""}`;
  const isCity = /city/i.test(name);
  const multi =
    isCity || Boolean(root.querySelector("[class*='multiple'], [class*='Multiple']"));

  // 可搜索下拉：把值写进搜索框，让页面自己去查选项；城市等会级联的字段不输入。
  const search = root.querySelector<HTMLInputElement>(
    "input[role='combobox'], input.ud__native-input, input.atsx-select-search__field, input[type='search']",
  );
  if (!multi && !isCity && search && !search.readOnly) {
    setNativeValue(search, value);
    await sleep(300);
  }

  let options = (await waitFor(
    () => (selectOptions().length ? selectOptions() : null),
    1_500,
  )) ?? [];
  if (options.length === 0) {
    // 有些只读下拉第一次点击只聚焦，再点一次才展开。
    dispatchClick(trigger);
    options =
      (await waitFor(() => (selectOptions().length ? selectOptions() : null), 1_600)) ?? [];
  }
  if (options.length === 0) {
    return { ok: false, current: readCustomValue(root), message: "没有找到下拉选项" };
  }

  const target = normalizeChoice(value);
  const matches = multi
    ? options
        .filter((option) => {
          const text = normalizeChoice(option.textContent ?? "");
          return text.length >= 2 && target.includes(text);
        })
        .slice(0, 3)
    : [matchOption(options, value)].filter(
        (option): option is HTMLElement => Boolean(option),
      );

  if (matches.length === 0) {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    return { ok: false, current: readCustomValue(root), message: "选项中没有匹配值" };
  }

  for (const option of matches) {
    dispatchClick(option);
    await sleep(250);
  }

  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  await sleep(200);

  const current = readCustomValue(root);
  const ok = Boolean(current && normalizeChoice(current).includes(target));
  return {
    ok,
    current,
    ...(ok ? {} : { message: "已选择，但回读值不完全一致" }),
  };
}

function customDateValue(root: HTMLElement): string | null {
  const values = Array.from(root.querySelectorAll<HTMLInputElement>("input"))
    .map((input) => input.value.trim())
    .filter(Boolean);
  return values.length ? values.join(" ~ ") : readCustomValue(root);
}

function lastDayOfMonth(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) return yearMonth;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = new Date(year, month, 0).getDate();
  return `${yearMonth}-${String(day).padStart(2, "0")}`;
}

async function fillCustomDate(
  root: HTMLElement,
  value: string,
): Promise<{ ok: boolean; current: string | null; message?: string }> {
  const parts = value
    .split(/\s*(?:~|～|至|到)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const inputs = Array.from(root.querySelectorAll<HTMLInputElement>("input")).filter(
    (input) => input.type !== "hidden",
  );
  if (inputs.length === 0) {
    return { ok: false, current: readCustomValue(root), message: "日期控件需要本人选择" };
  }

  const targets = inputs.length === 1 ? [value] : parts;
  const write = (values: string[]): boolean => {
    let wroteReadOnly = false;
    inputs.forEach((input, index) => {
      const part = values[index] ?? (values.length === 1 ? values[0] : null);
      if (!part) return;
      const wasReadOnly = input.readOnly;
      if (wasReadOnly) {
        wroteReadOnly = true;
        input.readOnly = false;
      }
      input.dispatchEvent(new Event("focus", { bubbles: true }));
      setNativeValue(input, part);
      input.dispatchEvent(new Event("blur", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
      if (wasReadOnly) input.readOnly = true;
    });
    return wroteReadOnly;
  };
  const check = (values: string[]): boolean => {
    const inputValues = inputs.map((input) => input.value.trim()).filter(Boolean);
    return (
      values.length > 0 &&
      values.every((part, index) => {
        const input = inputValues[index] ?? "";
        const month = part.slice(0, 7);
        return (
          input.includes(part) ||
          part.includes(input) ||
          (month.length === 7 && input.includes(month))
        );
      })
    );
  };

  let wroteReadOnly = write(targets);
  await sleep(300);
  let current = customDateValue(root);
  let ok = check(targets);

  // 有些日期组件只接受完整日期：YYYY-MM 再尝试 YYYY-MM-01 / 月末。
  if (!ok && parts.length > 1 && parts.every((part) => /^\d{4}-\d{2}$/.test(part))) {
    const fallback = parts.map((part, index) =>
      index === 0 ? `${part}-01` : lastDayOfMonth(part),
    );
    wroteReadOnly = write(fallback) || wroteReadOnly;
    await sleep(300);
    current = customDateValue(root);
    ok = check(fallback) || check(parts);
  }

  return {
    ok,
    current,
    ...(ok
      ? {}
      : {
          message: wroteReadOnly
            ? "日期控件为只读，已尝试写入；如未生效请手动选择"
            : "日期写入后回读不一致，请手动确认",
        }),
  };
}

function readFieldValue(item: FormFillItem): string | null {
  if (item.control === "custom") {
    const root = document.querySelector<HTMLElement>(item.selector);
    if (!root) return null;
    return item.type === "date" ? customDateValue(root) : readCustomValue(root);
  }
  const elements = Array.from(document.querySelectorAll<HTMLElement>(item.selector));
  if (elements.length === 0) return null;

  if (item.type === "radio" || item.type === "checkbox") {
    const checked = (elements as HTMLInputElement[]).find((input) => input.checked);
    if (!checked) return null;
    return (checked.closest("label")?.textContent ?? checked.value).trim();
  }

  if (item.type === "select") {
    const select = elements[0] as HTMLSelectElement;
    return (select.selectedOptions[0]?.textContent ?? select.value ?? "").trim() || null;
  }

  const element = elements[0] as HTMLInputElement | HTMLTextAreaElement;
  return element.value || null;
}

function buildFillResult(results: FormFillResult["results"]): FormFillResult {
  return {
    results,
    verified: results.filter((result) => result.status === "verified").length,
    failed: results.filter((result) => result.status === "failed").length,
    manual: results.filter((result) => result.status === "manual").length,
    skipped: results.filter((result) => result.status === "skipped").length,
    generated_at: new Date().toISOString(),
  };
}

async function fillForm(items: FormFillItem[]): Promise<FormFillResult> {
  const results: FormFillResult["results"] = [];

  for (const item of items) {
    try {
      if (item.control === "custom") {
        const root = document.querySelector<HTMLElement>(item.selector);
        if (!root) {
          results.push({
            field_id: item.field_id,
            status: "failed",
            value: null,
            message: "未找到控件",
          });
          continue;
        }

        const outcome =
          item.type === "select"
            ? await fillCustomSelect(root, item.value)
            : item.type === "date"
              ? await fillCustomDate(root, item.value)
              : {
                  ok: false,
                  current: null as string | null,
                  message: "暂不支持该自定义控件",
                };

        results.push({
          field_id: item.field_id,
          status: outcome.ok ? "verified" : outcome.current ? "filled" : "manual",
          value: outcome.current,
          ...(outcome.message ? { message: outcome.message } : {}),
        });
        continue;
      }

      const elements = Array.from(document.querySelectorAll<HTMLElement>(item.selector));
      if (elements.length === 0) {
        results.push({
          field_id: item.field_id,
          status: "failed",
          value: null,
          message: "未找到控件",
        });
        continue;
      }

      if (item.type === "radio" || item.type === "checkbox") {
        const inputs = elements as HTMLInputElement[];
        const target = inputs.find((input) => {
          const label = (input.closest("label")?.textContent ?? "").trim();
          return (
            input.value === item.value ||
            label === item.value ||
            label.includes(item.value)
          );
        });
        if (!target) {
          results.push({
            field_id: item.field_id,
            status: "failed",
            value: null,
            message: "没有匹配的选项",
          });
          continue;
        }
        if (item.type === "checkbox" ? !target.checked : true) target.click();
      } else if (item.type === "select") {
        const select = elements[0] as HTMLSelectElement;
        const option = Array.from(select.options).find(
          (candidate) =>
            (candidate.textContent ?? "").trim() === item.value ||
            candidate.value === item.value,
        );
        if (!option) {
          results.push({
            field_id: item.field_id,
            status: "failed",
            value: null,
            message: "没有匹配的选项",
          });
          continue;
        }
        const setter = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          "value",
        )?.set;
        setter?.call(select, option.value);
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        const element = elements[0] as HTMLInputElement | HTMLTextAreaElement;
        const prototype =
          element.tagName === "TEXTAREA"
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        setter?.call(element, item.value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const current = readFieldValue(item);
      const expected = item.value.trim();
      const normalized = (current ?? "").trim();
      const verified = normalized === expected || normalized.includes(expected);
      results.push({
        field_id: item.field_id,
        status: verified ? "verified" : "filled",
        value: current,
        ...(verified ? {} : { message: "已填写，但回读值不完全一致" }),
      });
    } catch (error) {
      results.push({
        field_id: item.field_id,
        status: "failed",
        value: null,
        message: String(error).slice(0, 200),
      });
    }
  }

  return buildFillResult(results);
}

function readBackForm(items: FormFillItem[]): FormFillResult {
  return buildFillResult(
    items.map((item) => {
      const current = readFieldValue(item);
      const expected = item.value.trim();
      const normalized = (current ?? "").trim();
      const verified = normalized === expected || normalized.includes(expected);
      return {
        field_id: item.field_id,
        status: verified ? "verified" : "failed",
        value: current,
        ...(verified ? {} : { message: "回读值与计划不一致" }),
      };
    }),
  );
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message_, _sender, sendResponse) => {
  switch (message_?.type) {
    case "fitproof:page-info":
      sendResponse(getPageInfo());
      return true;
    case "fitproof:job-detail": {
      const jobId = extractJobId(new URL(location.href));
      const detail =
        latestJobDetail ??
        (jobId ? parseJobDetailDocument(document, jobId, location.href) : null);
      sendResponse({ job: detail });
      return true;
    }
    case "fitproof:open-apply": {
      // 投递页 URL 由站内组件生成（/resume/<applicationId>/apply 等），
      // 不能由扩展拼接；点击页面真实「投递」按钮，让站点走自己的流程。
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>("button, a"),
      );
      const button =
        document.querySelector<HTMLElement>("button.apply-block-applyBtn") ??
        candidates.find(
          (element) =>
            !element.hasAttribute("disabled") &&
            /投递|立即申请|申请职位|网申/.test(element.textContent ?? ""),
        ) ??
        null;

      if (!button || button.hasAttribute("disabled")) {
        sendResponse({ ok: false, error: "NOT_FOUND" });
        return true;
      }

      button.scrollIntoView({ block: "center" });
      button.click();
      sendResponse({ ok: true });
      return true;
    }
    case "fitproof:form-scan":
      sendResponse(scanForm());
      return true;
    case "fitproof:form-describe":
      sendResponse(describeForm());
      return true;
    case "fitproof:form-fill": {
      const fields = (message_ as { fields?: FormFillItem[] }).fields ?? [];
      void fillForm(fields).then((result) => sendResponse(result));
      return true;
    }
    case "fitproof:form-add-section": {
      const selector = (message_ as { selector?: string }).selector;
      const button = selector
        ? document.querySelector<HTMLElement>(selector)
        : null;
      if (!button) {
        sendResponse({ ok: false, error: "NOT_FOUND" });
        return true;
      }
      // 点击站点自己的「添加」按钮，等待新区块渲染后重新扫描。
      button.scrollIntoView({ block: "center" });
      button.click();
      window.setTimeout(() => sendResponse(scanForm()), 1_000);
      return true;
    }
    case "fitproof:form-readback": {
      const fields = (message_ as { fields?: FormFillItem[] }).fields ?? [];
      sendResponse(readBackForm(fields));
      return true;
    }
    case "fitproof:collect-start":
      void startCollection(Boolean(message_.reset));
      sendResponse(snapshot());
      return true;
    case "fitproof:collect-pause":
      pauseCollection();
      sendResponse(snapshot());
      return true;
    case "fitproof:collect-resume":
      resumeCollection();
      sendResponse(snapshot());
      return true;
    case "fitproof:collect-stop":
      stopCollection();
      sendResponse(snapshot());
      return true;
    case "fitproof:collect-status":
      sendResponse(snapshot());
      return true;
    case "fitproof:collect-jobs":
      sendResponse({ state: toState(), jobs: [...jobs.values()] });
      return true;
    case "fitproof:collect-reset":
      void resetCollection();
      sendResponse(snapshot());
      return true;
    default:
      return false;
  }
  });
}

// 整页跳转后自动恢复采集；只对岗位列表页生效。
function resumeAfterNavigation(): void {
  if (sessionStorage.getItem(COLLECTING_FLAG) !== "1") return;
  const info = getPageInfo();
  if (info.pageType === "job_list") {
    void startCollection();
  } else {
    sessionStorage.removeItem(COLLECTING_FLAG);
  }
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", resumeAfterNavigation, { once: true });
} else {
  resumeAfterNavigation();
}

console.info("FitProof content script ready", getPageInfo().host);

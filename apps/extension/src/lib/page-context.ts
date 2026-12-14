export type PageType = "job_list" | "job_detail" | "application_form" | "unknown";

export type AdapterId = "bytedance_campus" | "generic";

export interface PageInfo {
  title: string;
  url: string;
  host: string;
  pageType: PageType;
  adapter: AdapterId;
  matched: boolean;
  jobId?: string;
  company?: string;
}

export function safeUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function extractJobId(url: URL): string | undefined {
  // 投递页可能是 /resume/<jobId>/apply?jobId=...；优先取查询参数。
  const query = url.searchParams.get("jobId") ?? url.searchParams.get("job_id");
  if (query && /^\d{4,}$/.test(query)) return query;

  // 真实投递表单：/resume/<jobId>/apply
  const resumeMatch = url.pathname.match(/\/resume\/(\d{6,})(?:\/|$)/);
  if (resumeMatch?.[1]) return resumeMatch[1];

  // 兼容 /detail、/apply 以及后续可能出现的子路径。
  const match = url.pathname.match(/\/position\/(\d{6,})(?:\/|$)/);
  return match?.[1];
}

export function detectByteDancePageType(url: URL): PageType {
  const path = url.pathname;
  if (/\/apply|\/application/.test(path)) return "application_form";
  if (/\/campus\/position\/\d{6,}\/detail/.test(path)) return "job_detail";
  if (/\/campus\/position\/?$/.test(path)) return "job_list";
  return "unknown";
}

export function detectPageType(input: {
  url: string;
  hasForm: boolean;
  hasJobPosting: boolean;
}): PageType {
  const url = safeUrl(input.url);
  if (!url) return "unknown";
  if (url.hostname === "jobs.bytedance.com") {
    return detectByteDancePageType(url);
  }
  if (input.hasForm) return "application_form";
  if (input.hasJobPosting) return "job_detail";
  return "unknown";
}

export function adapterForHost(host: string): AdapterId {
  return host === "jobs.bytedance.com" ? "bytedance_campus" : "generic";
}

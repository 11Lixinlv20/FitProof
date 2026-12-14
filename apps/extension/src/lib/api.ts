import {
  FITPROOF_API_URL,
  type JdAnalyzeRequest,
  type JdAnalyzeResponse,
  type JobRecommendRequest,
  type JobRecommendResponse,
  type MaterialGenerateRequest,
  type MaterialGenerateResponse,
  type ParseJob,
  type ProfileParseRequest,
  type ProfileStructureRequest,
  type ProviderPreset,
  type ProviderTestResponse,
  type StructuredProfile,
  type FormUnderstandRequest,
  type FormUnderstandResponse,
  type FormMatchRequest,
  type FormMatchResponse,
  type VisionOcrRequest,
  type VisionOcrResponse,
} from "@fitproof/contracts";

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  /** 本地 API 返回的错误码，例如 JOB_NOT_FOUND / INVALID_REQUEST。 */
  code?: string;
}

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
  } | null;
}

async function request<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 5_000,
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${FITPROOF_API_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      let code: string | undefined;
      try {
        const body = (await response.json()) as ApiErrorBody;
        code = body.error?.code;
        if (body.error?.message) message = body.error.message;
      } catch {
        // 非 JSON 错误体；保留 HTTP 状态码。
      }
      return { ok: false, error: message, code };
    }
    const body = (await response.json()) as T;
    return { ok: true, data: body };
  } catch (error) {
    if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
      return {
        ok: false,
        error: `请求超时（${Math.round(timeoutMs / 1000)} 秒）。模型响应较慢，请重试。`,
        code: "REQUEST_TIMEOUT",
      };
    }
    return {
      ok: false,
      error:
        "无法连接本地 API。请确认 `corepack pnpm --filter @fitproof/api dev` 正在运行。",
      code: "API_UNAVAILABLE",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkHealth(): Promise<ApiResult<{ status: string; version: string }>> {
  return request<{ status: string; version: string }>("/health");
}

export async function fetchProviderPresets(): Promise<ApiResult<ProviderPreset[]>> {
  const result = await request<{ providers: ProviderPreset[] }>("/v1/providers/presets");
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.providers ?? [] };
}

export async function testProvider(payload: {
  providerId: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
}): Promise<ApiResult<ProviderTestResponse>> {
  const result = await request<{ data: ProviderTestResponse; error: null }>(
    "/v1/providers/test",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.data };
}

/** 提交解析任务，立即返回 202 + jobId；随后用 getProfileParseJob 轮询。 */
export async function startProfileParse(
  payload: ProfileParseRequest,
): Promise<ApiResult<{ job: ParseJob }>> {
  const result = await request<{ data: { job: ParseJob }; error: null }>(
    "/v1/profile/parse",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    15_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

export async function getProfileParseJob(jobId: string): Promise<ApiResult<{ job: ParseJob }>> {
  const result = await request<{ data: { job: ParseJob }; error: null }>(
    `/v1/profile/parse/${encodeURIComponent(jobId)}`,
    {},
    15_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

export async function cancelProfileParseJob(
  jobId: string,
): Promise<ApiResult<{ job: ParseJob }>> {
  const result = await request<{ data: { job: ParseJob }; error: null }>(
    `/v1/profile/parse/${encodeURIComponent(jobId)}/cancel`,
    { method: "POST" },
    15_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** AI 语义推荐：服务端先关键词粗筛，再让模型对 30 个候选打分。 */
export async function recommendJobs(
  payload: JobRecommendRequest,
): Promise<ApiResult<JobRecommendResponse>> {
  const result = await request<{ data: JobRecommendResponse; error: null }>(
    "/v1/jobs/recommend",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** JD 反向解析 + 四态证据匹配 + 追问。 */
export async function analyzeJob(
  payload: JdAnalyzeRequest,
): Promise<ApiResult<JdAnalyzeResponse>> {
  const result = await request<{ data: JdAnalyzeResponse; error: null }>(
    "/v1/jd/analyze",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** 生成岗位定制简历 diff、开放题草稿与预览数据。 */
export async function generateMaterial(
  payload: MaterialGenerateRequest,
): Promise<ApiResult<MaterialGenerateResponse>> {
  const result = await request<{ data: MaterialGenerateResponse; error: null }>(
    "/v1/material/generate",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** 把已确认事实整理成结构化教育/实习/工作/项目/作品。 */
export async function structureProfile(
  payload: ProfileStructureRequest,
): Promise<ApiResult<StructuredProfile>> {
  const result = await request<{ data: StructuredProfile; error: null }>(
    "/v1/profile/structure",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** 通用表单语义识别：只发送字段描述，不发送填写值。 */
export async function understandForm(
  payload: FormUnderstandRequest,
): Promise<ApiResult<FormUnderstandResponse>> {
  const result = await request<{ data: FormUnderstandResponse; error: null }>(
    "/v1/form/understand",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    150_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** 带来源的字段匹配：模型只能从候选资料里选值。 */
export async function matchFormFields(
  payload: FormMatchRequest,
): Promise<ApiResult<FormMatchResponse>> {
  const result = await request<{ data: FormMatchResponse; error: null }>(
    "/v1/form/match",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

/** 本地 OCR 失败时，把单页图片交给视觉模型逐字转录。 */
export async function visionOcr(
  payload: VisionOcrRequest,
): Promise<ApiResult<VisionOcrResponse>> {
  const result = await request<{ data: VisionOcrResponse; error: null }>(
    "/v1/vision/ocr",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    180_000,
  );
  if (!result.ok) return { ok: false, error: result.error, code: result.code };
  return { ok: true, data: result.data?.data };
}

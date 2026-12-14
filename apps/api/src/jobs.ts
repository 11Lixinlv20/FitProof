import { randomUUID } from "node:crypto";
import type {
  ParseJob,
  ParseJobError,
  ParseJobStage,
  ParseJobStatus,
  SourceBlock,
} from "@fitproof/contracts";
import { parseResume, type ParseResult } from "./profile.js";

/** 任务完成后保留多久，供前端刷新后取回结果。 */
const JOB_TTL_MS = 30 * 60 * 1000;
/** 单次解析的硬超时；真实简历可能生成 60–80 条候选，留足时间。 */
const JOB_TIMEOUT_MS = 360_000;
/** 内存中最多保留的任务数；超出时优先淘汰已结束的任务。 */
const MAX_JOBS = 20;

export interface JobRecord {
  job_id: string;
  document_id: string;
  status: ParseJobStatus;
  stage: ParseJobStage;
  progress: number;
  result: ParseResult | null;
  error: ParseJobError | null;
  cancel_requested: boolean;
  created_at: string;
  updated_at: string;
  controller: AbortController;
  finished_at: number | null;
  timer: NodeJS.Timeout | null;
}

function isTerminal(status: ParseJobStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

/**
 * 任务状态可能被 cancel() 在 await 期间改写；通过函数读取，
 * 避免 TypeScript 把状态收窄成赋值时的字面量。
 */
function currentStatus(job: JobRecord): ParseJobStatus {
  return job.status;
}

export class ParseJobStore {
  private readonly jobs = new Map<string, JobRecord>();

  create(documentId: string): JobRecord {
    this.prune();
    const now = new Date().toISOString();
    const job: JobRecord = {
      job_id: randomUUID(),
      document_id: documentId,
      status: "queued",
      stage: "queued",
      progress: 0,
      result: null,
      error: null,
      cancel_requested: false,
      created_at: now,
      updated_at: now,
      controller: new AbortController(),
      finished_at: null,
      timer: null,
    };
    this.jobs.set(job.job_id, job);
    return job;
  }

  get(jobId: string): JobRecord | null {
    this.prune();
    return this.jobs.get(jobId) ?? null;
  }

  touch(job: JobRecord): void {
    job.updated_at = new Date().toISOString();
  }

  cancel(jobId: string): JobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (isTerminal(job.status)) return job;

    job.cancel_requested = true;
    job.status = "cancelled";
    job.error = { code: "CANCELLED", message: "解析已取消。" };
    job.finished_at = Date.now();
    this.touch(job);
    job.controller.abort(new Error("cancelled"));
    return job;
  }

  toPublic(job: JobRecord): ParseJob {
    return {
      job_id: job.job_id,
      document_id: job.document_id,
      status: job.status,
      stage: job.stage,
      progress: Math.max(0, Math.min(1, job.progress)),
      result: job.result,
      error: job.error,
      cancel_requested: job.cancel_requested,
      created_at: job.created_at,
      updated_at: job.updated_at,
    };
  }

  /** 清理过期任务，避免内存无限增长。 */
  private prune(): void {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finished_at !== null && now - job.finished_at > JOB_TTL_MS) {
        this.jobs.delete(id);
      }
    }
    if (this.jobs.size <= MAX_JOBS) return;

    const finished = [...this.jobs.values()]
      .filter((job) => job.finished_at !== null)
      .sort((left, right) => (left.finished_at ?? 0) - (right.finished_at ?? 0));
    for (const job of finished) {
      if (this.jobs.size <= MAX_JOBS) break;
      this.jobs.delete(job.job_id);
    }
  }
}

/**
 * 执行一次解析任务。函数本身不抛错：所有失败都写入 job.error，
 * 由前端轮询看到终态。
 */
export async function runParseJob(
  store: ParseJobStore,
  job: JobRecord,
  blocks: SourceBlock[],
): Promise<void> {
  if (job.status === "cancelled") return;

  job.status = "running";
  job.stage = "preparing";
  job.progress = 0.05;
  store.touch(job);

  const timeout = setTimeout(() => {
    if (isTerminal(job.status)) return;
    job.error = {
      code: "PROVIDER_TIMEOUT",
      message: "模型解析超时（360 秒），已中止本次请求。可以重试。",
    };
    job.controller.abort(new Error("timeout"));
  }, JOB_TIMEOUT_MS);
  timeout.unref?.();
  job.timer = timeout;

  try {
    job.stage = "calling_model";
    job.progress = 0.2;
    store.touch(job);

    const result = await parseResume(job.document_id, blocks, {
      signal: job.controller.signal,
    });

    if (currentStatus(job) === "cancelled") return;

    job.stage = "validating";
    job.progress = 0.9;
    store.touch(job);

    if (job.error?.code === "PROVIDER_TIMEOUT") {
      job.status = "failed";
      return;
    }

    job.result = result;
    job.status = "succeeded";
    job.progress = 1;
  } catch (error) {
    if (currentStatus(job) === "cancelled") return;
    job.status = "failed";
    job.error = job.error ?? {
      code: "PARSE_FAILED",
      message: error instanceof Error ? error.message : "解析失败，请重试。",
    };
  } finally {
    job.timer = null;
    clearTimeout(timeout);
    if (!isTerminal(currentStatus(job))) {
      job.status = "failed";
      job.error = job.error ?? { code: "PARSE_FAILED", message: "解析失败，请重试。" };
    }
    job.finished_at = Date.now();
    store.touch(job);
  }
}

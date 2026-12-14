import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ParseJobStore, runParseJob } from "./jobs.js";

const previousEnv = { ...process.env };

beforeAll(() => {
  process.env.FITPROOF_PROVIDER = "mock";
});

afterAll(() => {
  process.env = previousEnv;
});

describe("ParseJobStore", () => {
  it("creates queued jobs and exposes a serializable state", () => {
    const store = new ParseJobStore();
    const job = store.create("doc-1");
    expect(job.status).toBe("queued");
    expect(job.stage).toBe("queued");

    const publicJob = store.toPublic(job);
    expect(publicJob.document_id).toBe("doc-1");
    expect(publicJob.result).toBeNull();
    expect(publicJob.error).toBeNull();
    expect("controller" in publicJob).toBe(false);
  });

  it("cancels a running job and aborts the signal", () => {
    const store = new ParseJobStore();
    const job = store.create("doc-2");
    job.status = "running";

    const cancelled = store.cancel(job.job_id);
    expect(cancelled?.status).toBe("cancelled");
    expect(cancelled?.cancel_requested).toBe(true);
    expect(cancelled?.error?.code).toBe("CANCELLED");
    expect(job.controller.signal.aborted).toBe(true);
  });

  it("does not downgrade a finished job", () => {
    const store = new ParseJobStore();
    const job = store.create("doc-3");
    job.status = "succeeded";

    store.cancel(job.job_id);
    expect(job.status).toBe("succeeded");
    expect(job.cancel_requested).toBe(false);
  });

  it("returns null for an unknown job", () => {
    const store = new ParseJobStore();
    expect(store.get("missing")).toBeNull();
    expect(store.cancel("missing")).toBeNull();
  });
});

describe("runParseJob", () => {
  it("stores the parse result and finishes at 100%", async () => {
    const store = new ParseJobStore();
    const job = store.create("doc-run");

    await runParseJob(store, job, [{ block_id: "b1", page: 1, text: "教育背景：市场营销本科" }]);

    expect(job.status).toBe("succeeded");
    expect(job.stage).toBe("validating");
    expect(job.progress).toBe(1);
    expect(job.result?.candidates.length).toBeGreaterThan(0);
    expect(store.toPublic(job).result).not.toBeNull();
  });

  it("marks the job cancelled when cancelled mid-flight", async () => {
    const store = new ParseJobStore();
    const job = store.create("doc-cancel");

    const running = runParseJob(store, job, [
      { block_id: "b1", page: 1, text: "教育背景：市场营销本科" },
    ]);
    store.cancel(job.job_id);
    await running;

    expect(job.status).toBe("cancelled");
    expect(job.result).toBeNull();
  });
});

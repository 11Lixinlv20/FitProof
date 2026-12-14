import { pathToFileURL } from "node:url";
import { loadEnvFile } from "node:process";
import cors from "@fastify/cors";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
} from "fastify";
import {
  capabilitiesResponseSchema,
  healthResponseSchema,
  jdAnalyzeRequestSchema,
  jdAnalyzeResponseSchema,
  jobRecommendRequestSchema,
  jobRecommendResponseSchema,
  materialGenerateRequestSchema,
  materialGenerateResponseSchema,
  formUnderstandRequestSchema,
  formUnderstandResponseSchema,
  formMatchRequestSchema,
  formMatchResponseSchema,
  visionOcrRequestSchema,
  visionOcrResponseSchema,
  profileParseRequestSchema,
  profileStructureRequestSchema,
  structuredProfileSchema,
  providerTestRequestSchema,
  providerTestResponseSchema,
  type CapabilitiesResponse,
  type HealthResponse,
} from "@fitproof/contracts";
import { PROVIDER_PRESETS } from "./providers.js";
import { ProviderTestError, testProviderConnection } from "./provider-test.js";
import { ParseJobStore, runParseJob } from "./jobs.js";
import { recommendJobs } from "./recommend.js";
import { analyzeJob } from "./jd.js";
import { generateMaterial } from "./material.js";
import { structureProfile } from "./structure.js";
import { understandForm } from "./understand.js";
import { matchFormFields } from "./match.js";
import { visionOcr } from "./vision-ocr.js";

if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
  try {
    loadEnvFile(new URL("../.env", import.meta.url));
  } catch {
    // .env is optional; mock provider is used when no key is configured.
  }
}

export const API_VERSION = "0.1.0";
export const API_HOST = "127.0.0.1";
export const API_PORT = 4318;

const CAPABILITIES: CapabilitiesResponse = {
  stage: "M5",
  features: [
    { id: "vault", label: "本地加密经历库", enabled: true },
    { id: "provider_adapters", label: "供应商适配器与预设", enabled: true },
    { id: "resume_import", label: "简历导入与事实确认", enabled: true, note: "M1" },
    {
      id: "structured_profile",
      label: "教育/实习/项目结构化画像",
      enabled: true,
      note: "M5.5",
    },
    {
      id: "vision_ocr",
      label: "图片/扫描件视觉 OCR 兜底",
      enabled: true,
      note: "M1.6",
    },
    { id: "async_parse", label: "异步解析任务与轮询", enabled: true, note: "M1.5" },
    { id: "job_collection", label: "字节校招岗位采集", enabled: true, note: "M2" },
    {
      id: "job_recommendation",
      label: "Top 10 推荐（AI 语义排序）",
      enabled: true,
      note: "M2",
    },
    { id: "jd_parse", label: "JD 反向解析", enabled: true, note: "M3" },
    { id: "four_state_match", label: "四态证据匹配", enabled: true, note: "M3" },
    { id: "follow_up", label: "缺口追问补证", enabled: true, note: "M3" },
    { id: "resume_diff", label: "岗位简历 diff 与开放题", enabled: true, note: "M4" },
    { id: "resume_preview", label: "HTML 预览与打印 PDF", enabled: true, note: "M4" },
    { id: "form_scan", label: "网申表单扫描与字段映射", enabled: true, note: "M5" },
    {
      id: "form_understand",
      label: "通用表单字段语义识别（模型）",
      enabled: true,
      note: "M5.6",
    },
    {
      id: "form_match",
      label: "按画像/经历/事实匹配表单字段（带来源）",
      enabled: true,
      note: "M5.7",
    },
    { id: "form_fill", label: "批准后填写与逐字段回读", enabled: true, note: "M5" },
    { id: "application_record", label: "投递记录", enabled: false, note: "P1" },
  ],
  providers: PROVIDER_PRESETS,
};

function jobNotFound(reply: FastifyReply) {
  return reply.status(404).send({
    data: null,
    error: {
      code: "JOB_NOT_FOUND",
      message: "解析任务不存在或已过期，请重新解析。",
    },
  });
}

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: "info",
    },
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      if (
        !origin ||
        origin.startsWith("chrome-extension://") ||
        origin.startsWith("http://localhost") ||
        origin.startsWith("http://127.0.0.1")
      ) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin not allowed"), false);
    },
    methods: ["GET", "POST", "OPTIONS"],
  });

  app.get("/health", async () => {
    const response: HealthResponse = {
      status: "ok",
      service: "fitproof-api",
      version: API_VERSION,
      time: new Date().toISOString(),
    };
    return healthResponseSchema.parse(response);
  });

  app.get("/v1/system/capabilities", async () => capabilitiesResponseSchema.parse(CAPABILITIES));

  app.get("/v1/providers/presets", async () => ({
    providers: PROVIDER_PRESETS,
  }));

  app.post("/v1/providers/test", async (request, reply) => {
    const parsed = providerTestRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Provider configuration is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    try {
      const response = await testProviderConnection(parsed.data);
      return {
        data: providerTestResponseSchema.parse(response),
        error: null,
      };
    } catch (error) {
      if (error instanceof ProviderTestError) {
        return reply.status(error.statusCode).send({
          data: null,
          error: {
            code: "PROVIDER_TEST_FAILED",
            message: error.message,
          },
        });
      }
      throw error;
    }
  });

  const jobs = new ParseJobStore();

  app.post("/v1/profile/parse", async (request, reply) => {
    const parsed = profileParseRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Resume parse request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      {
        document_id: parsed.data.document_id,
        blocks: parsed.data.source_blocks.length,
        chars: parsed.data.source_blocks.reduce((total, block) => total + block.text.length, 0),
      },
      "profile parse job created",
    );

    const job = jobs.create(parsed.data.document_id);
    // 任务在后台执行；HTTP 立即返回 jobId，前端轮询进度。
    void runParseJob(jobs, job, parsed.data.source_blocks);

    return reply.status(202).send({
      data: { job: jobs.toPublic(job) },
      error: null,
    });
  });

  app.get<{ Params: { jobId: string } }>("/v1/profile/parse/:jobId", async (request, reply) => {
    const job = jobs.get(request.params.jobId);
    if (!job) return jobNotFound(reply);
    return { data: { job: jobs.toPublic(job) }, error: null };
  });

  app.post<{ Params: { jobId: string } }>(
    "/v1/profile/parse/:jobId/cancel",
    async (request, reply) => {
      const job = jobs.cancel(request.params.jobId);
      if (!job) return jobNotFound(reply);
      request.log.info({ job_id: job.job_id }, "profile parse job cancelled");
      return { data: { job: jobs.toPublic(job) }, error: null };
    },
  );

  app.post("/v1/jobs/recommend", async (request, reply) => {
    const parsed = jobRecommendRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Job recommendation request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      { jobs: parsed.data.jobs.length, limit: parsed.data.limit },
      "job recommend request",
    );

    const result = await recommendJobs(parsed.data);

    request.log.info(
      { mode: result.mode, degraded: result.degraded, items: result.items.length },
      "job recommend result",
    );

    return { data: jobRecommendResponseSchema.parse(result), error: null };
  });

  app.post("/v1/jd/analyze", async (request, reply) => {
    const parsed = jdAnalyzeRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "JD analyze request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      {
        job_id: parsed.data.job.job_id,
        facts: parsed.data.facts.length,
        answers: parsed.data.follow_up_answers.length,
      },
      "jd analyze request",
    );

    const result = await analyzeJob(parsed.data);

    request.log.info(
      {
        mode: result.mode,
        degraded: result.degraded,
        requirements: result.requirements.length,
        matched: result.matches.filter((match) => match.state === "matched").length,
      },
      "jd analyze result",
    );

    return { data: jdAnalyzeResponseSchema.parse(result), error: null };
  });

  app.post("/v1/material/generate", async (request, reply) => {
    const parsed = materialGenerateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Material generate request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      {
        job_id: parsed.data.job.job_id,
        facts: parsed.data.facts.length,
        requirements: parsed.data.analysis.requirements.length,
      },
      "material generate request",
    );

    const result = await generateMaterial(parsed.data);

    request.log.info(
      {
        mode: result.mode,
        degraded: result.degraded,
        diff: result.diff.length,
        questions: result.open_questions.length,
        gaps: result.gaps.length,
      },
      "material generate result",
    );

    return { data: materialGenerateResponseSchema.parse(result), error: null };
  });

  app.post("/v1/profile/structure", async (request, reply) => {
    const parsed = profileStructureRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Profile structure request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      { facts: parsed.data.facts.length },
      "profile structure request",
    );

    const result = await structureProfile(parsed.data);

    request.log.info(
      {
        mode: result.mode,
        degraded: result.degraded,
        education: result.education.length,
        experiences: result.experiences.length,
      },
      "profile structure result",
    );

    return { data: structuredProfileSchema.parse(result), error: null };
  });

  app.post("/v1/form/understand", async (request, reply) => {
    const parsed = formUnderstandRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Form understand request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      { fields: parsed.data.fields.length },
      "form understand request",
    );

    const result = await understandForm(parsed.data);

    request.log.info(
      {
        mode: result.mode,
        sections: result.sections.length,
        fields: result.fields.length,
      },
      "form understand result",
    );

    return { data: formUnderstandResponseSchema.parse(result), error: null };
  });

  app.post("/v1/form/match", async (request, reply) => {
    const parsed = formMatchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Form match request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info(
      {
        fields: parsed.data.fields.length,
        sources: parsed.data.sources.length,
      },
      "form match request",
    );

    const result = await matchFormFields(parsed.data);

    request.log.info(
      { mode: result.mode, matches: result.matches.length },
      "form match result",
    );

    return { data: formMatchResponseSchema.parse(result), error: null };
  });

  app.post("/v1/vision/ocr", async (request, reply) => {
    const parsed = visionOcrRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        data: null,
        error: {
          code: "INVALID_REQUEST",
          message: "Vision OCR request is invalid.",
          details: parsed.error.flatten(),
        },
      });
    }

    request.log.info({ page: parsed.data.page }, "vision ocr request");

    try {
      const result = await visionOcr(parsed.data);
      request.log.info(
        { page: result.page, chars: result.text.length },
        "vision ocr result",
      );
      return { data: visionOcrResponseSchema.parse(result), error: null };
    } catch (error) {
      const message =
        error instanceof Error ? error.message.slice(0, 300) : "视觉识别失败。";
      return reply.status(503).send({
        data: null,
        error: { code: "VISION_FAILED", message },
      });
    }
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    app.log.error({ err: error }, "request failed");
    return reply.status(error.statusCode ?? 500).send({
      data: null,
      error: {
        code: "INTERNAL_ERROR",
        message: "Unexpected server error.",
      },
    });
  });

  return app;
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
const isMain = import.meta.url === entry;

if (isMain) {
  const app = await buildServer();
  try {
    await app.listen({ host: API_HOST, port: API_PORT });
    app.log.info(`FitProof API listening on http://${API_HOST}:${API_PORT}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

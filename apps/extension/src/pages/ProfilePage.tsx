import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  FactCandidate,
  ParseJob,
  ParseJobStage,
  ProfileParseResponse,
  StructuredExperienceKind,
  StructuredProfile,
} from "@fitproof/contracts";
import { groupCandidatesByCategory } from "@fitproof/domain";
import { useApp } from "../lib/app-context";
import {
  cancelProfileParseJob,
  getProfileParseJob,
  startProfileParse,
  structureProfile,
} from "../lib/api";
import {
  createDocumentMeta,
  extractResume,
  hashBlocks,
  type ResumeDocumentMeta,
} from "../lib/pdf";
import {
  clearProfile,
  confirmCandidates,
  loadCandidates,
  loadDocument,
  loadProfile,
  saveCandidates,
  saveDocument,
  type ParsedCandidates,
  type ProfileSummary,
} from "../lib/profile";
import {
  clearStructuredProfile,
  loadStructuredProfile,
  saveStructuredProfile,
} from "../lib/structured-profile";
import {
  Card,
  Icon,
  PageHeader,
  ProgressBar,
  SectionTitle,
  StatusPill,
} from "../components/ui";

const CATEGORY_LABELS: Record<FactCandidate["category"], string> = {
  basic: "基本信息",
  education: "教育",
  experience: "经历",
  project: "项目",
  skill: "技能",
  preference: "意向",
  other: "其他",
};

const CATEGORY_ORDER: FactCandidate["category"][] = [
  "basic",
  "education",
  "experience",
  "project",
  "skill",
  "preference",
  "other",
];

const EXPERIENCE_KIND_LABELS: Record<StructuredExperienceKind, string> = {
  internship: "实习",
  work: "工作",
  project: "项目",
  works: "作品",
};

const JOB_STORAGE_KEY = "fitproof:profile-parse-job";
const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_FAILURES = 3;

const STAGE_LABELS: Record<ParseJobStage, string> = {
  queued: "排队中",
  preparing: "准备文本",
  calling_model: "调用模型",
  validating: "校验引用",
};

interface StoredJob {
  job_id: string;
  document_id: string;
}

function readStoredJob(): StoredJob | null {
  try {
    const raw = window.localStorage.getItem(JOB_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredJob>;
    return value.job_id && value.document_id
      ? { job_id: value.job_id, document_id: value.document_id }
      : null;
  } catch {
    return null;
  }
}

function writeStoredJob(value: StoredJob | null): void {
  try {
    if (value) {
      window.localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(value));
    } else {
      window.localStorage.removeItem(JOB_STORAGE_KEY);
    }
  } catch {
    // localStorage 可能被浏览器策略禁用；任务仍可在当前页面内完成。
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function QuoteContext({ text, start, end }: { text: string; start: number; end: number }) {
  return (
    <div className="candidate-quote">
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </div>
  );
}

export function ProfilePage() {
  const {
    vaultStatus,
    profileName,
    createVault,
    unlockVault,
    lockVault,
    resetVault,
    refreshProfile,
    notify,
  } = useApp();
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [documentMeta, setDocumentMeta] = useState<ResumeDocumentMeta | null>(null);
  const [parsed, setParsed] = useState<ParsedCandidates | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [structure, setStructure] = useState<StructuredProfile | null>(null);
  const [structureBusy, setStructureBusy] = useState(false);
  const [structureError, setStructureError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"extract" | "parse" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extractNote, setExtractNote] = useState<string | null>(null);
  const [visionFallback, setVisionFallback] = useState(true);
  const [job, setJob] = useState<ParseJob | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [query, setQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const runTokenRef = useRef(0);

  const isCreating = vaultStatus === "missing";
  const isLocked = vaultStatus === "locked";
  const isUnlocked = vaultStatus === "unlocked";

  useEffect(
    () => () => {
      runTokenRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!job || (job.status !== "queued" && job.status !== "running")) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [job?.status]);

  async function applyParseResult(result: ProfileParseResponse): Promise<void> {
    const next: ParsedCandidates = {
      ...result,
      parsed_at: new Date().toISOString(),
    };
    await saveCandidates(next);
    writeStoredJob(null);
    setParsed(next);
    setProfile(null);
    setEdits({});
    setSelected(new Set(next.candidates.map((candidate) => candidate.candidate_id)));
    setJob(null);
    setBusy(null);
    notify(
      next.degraded
        ? `解析完成 · 本地规则（${next.candidates.length} 条候选）`
        : `解析完成 · ${next.candidates.length} 条候选`,
      "success",
    );
  }

  async function pollJob(jobId: string, token: number): Promise<void> {
    let failures = 0;
    while (runTokenRef.current === token) {
      await sleep(POLL_INTERVAL_MS);
      if (runTokenRef.current !== token) return;

      const result = await getProfileParseJob(jobId);
      if (runTokenRef.current !== token) return;

      if (!result.ok || !result.data) {
        if (result.code === "JOB_NOT_FOUND") {
          writeStoredJob(null);
          setJob(null);
          setBusy(null);
          setError("解析任务已失效（本地 API 可能重启过）。已导入文档仍保留，请重新解析。");
          return;
        }
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) {
          setBusy(null);
          setError(`轮询解析进度失败：${result.error ?? "未知错误"}`);
          return;
        }
        continue;
      }

      failures = 0;
      const next = result.data.job;
      setJob(next);

      if (next.status === "succeeded" && next.result) {
        try {
          await applyParseResult(next.result);
        } catch (saveError) {
          writeStoredJob(null);
          setJob(null);
          setBusy(null);
          setError(
            saveError instanceof Error
              ? `解析完成但保存失败：${saveError.message}`
              : "解析完成但保存失败，请重试。",
          );
        }
        return;
      }
      if (next.status === "failed") {
        writeStoredJob(null);
        setJob(null);
        setBusy(null);
        setError(next.error?.message ?? "模型解析失败，请重试。");
        return;
      }
      if (next.status === "cancelled") {
        writeStoredJob(null);
        setJob(null);
        setBusy(null);
        setError("解析已取消。已导入文档仍然保留，可点「重新解析」。");
        return;
      }
    }
  }

  useEffect(() => {
    if (vaultStatus !== "unlocked") return;
    if (busy !== null || job !== null) return;
    const stored = readStoredJob();
    if (!stored) return;

    let cancelled = false;
    void (async () => {
      const result = await getProfileParseJob(stored.job_id);
      if (cancelled) return;
      if (!result.ok || !result.data) {
        writeStoredJob(null);
        if (result.code === "JOB_NOT_FOUND") {
          setError("上次解析任务已失效，请重新解析。");
        }
        return;
      }
      const next = result.data.job;
      if (next.status === "queued" || next.status === "running") {
        const token = ++runTokenRef.current;
        setBusy("parse");
        setJob(next);
        void pollJob(next.job_id, token);
        return;
      }
      if (next.status === "succeeded" && next.result) {
        try {
          await applyParseResult(next.result);
        } catch (saveError) {
          writeStoredJob(null);
          setJob(null);
          setBusy(null);
          setError(
            saveError instanceof Error
              ? `解析完成但保存失败：${saveError.message}`
              : "解析完成但保存失败，请重试。",
          );
        }
        return;
      }
      writeStoredJob(null);
    })();

    return () => {
      cancelled = true;
    };
    // job/busy 只用于避免重复恢复；轮询会自行更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultStatus]);

  useEffect(() => {
    if (vaultStatus !== "unlocked") {
      if (vaultStatus === "missing") {
        setDocumentMeta(null);
        setParsed(null);
        setProfile(null);
        setSelected(new Set());
      }
      return;
    }
    let cancelled = false;
    void (async () => {
      const [doc, candidates, summary, structured] = await Promise.all([
        loadDocument(),
        loadCandidates(),
        loadProfile(),
        loadStructuredProfile(),
      ]);
      if (cancelled) return;
      setDocumentMeta(doc);
      setParsed(candidates);
      setProfile(summary);
      setStructure(structured);
      setSelected(new Set(candidates?.candidates.map((candidate) => candidate.candidate_id) ?? []));
    })();
    return () => {
      cancelled = true;
    };
  }, [vaultStatus]);

  const filteredCandidates = useMemo(() => {
    const all = parsed?.candidates ?? [];
    const keyword = query.trim().toLowerCase();
    if (!keyword) return all;
    return all.filter((candidate) =>
      [candidate.label, candidate.value, candidate.quote]
        .join("\n")
        .toLowerCase()
        .includes(keyword),
    );
  }, [parsed, query]);

  const groups = useMemo(
    () => groupCandidatesByCategory(filteredCandidates),
    [filteredCandidates],
  );

  // 真实简历常有 70+ 条候选；默认折叠大分组，避免一次铺满页面。
  useEffect(() => {
    if (!parsed) {
      setCollapsedGroups(new Set());
      return;
    }
    const next = new Set<string>();
    for (const [category, items] of Object.entries(
      groupCandidatesByCategory(parsed.candidates),
    )) {
      if ((items?.length ?? 0) > 8) next.add(category);
    }
    setCollapsedGroups(next);
  }, [parsed]);

  const allCollapsed =
    Object.keys(groups).length > 0 &&
    Object.keys(groups).every(
      (category) => collapsedGroups.has(category) || (groups[category as FactCandidate["category"]]?.length ?? 0) === 0,
    );
  const isMockProvider = parsed?.warnings.includes("MOCK_PROVIDER") ?? false;
  const jobRunning = job?.status === "queued" || job?.status === "running";
  const elapsedSeconds = job
    ? Math.max(0, Math.floor((now - new Date(job.created_at).getTime()) / 1_000))
    : 0;

  const selectedCount = selected.size;
  const totalCandidates = parsed?.candidates.length ?? 0;

  async function handleVaultSubmit(event: FormEvent) {
    event.preventDefault();
    setVaultError(null);
    if (isCreating && passphrase !== confirmPassphrase) {
      setVaultError("两次口令不一致。");
      return;
    }
    if (passphrase.length < 8) {
      setVaultError("口令至少 8 位。");
      return;
    }
    setVaultBusy(true);
    try {
      if (isCreating) {
        await createVault(passphrase);
      } else {
        await unlockVault(passphrase);
      }
      setPassphrase("");
      setConfirmPassphrase("");
    } catch (submitError) {
      setVaultError(submitError instanceof Error ? submitError.message : "操作失败，请重试。");
    } finally {
      setVaultBusy(false);
    }
  }

  async function runParse(meta: ResumeDocumentMeta) {
    const token = ++runTokenRef.current;
    setBusy("parse");
    setError(null);
    setJob(null);
    setDocumentMeta(meta);
    try {
      const started = await startProfileParse({
        document_id: meta.document_id,
        source_blocks: meta.blocks,
        authorization: {
          provider: "deepseek",
          model: "deepseek-chat",
          scope: "profile_parse",
        },
      });
      if (runTokenRef.current !== token) return;
      if (!started.ok || !started.data?.job) {
        throw new Error(started.error ?? "解析任务提交失败，请检查本地 API。");
      }

      const created = started.data.job;
      setJob(created);
      writeStoredJob({ job_id: created.job_id, document_id: created.document_id });
      await pollJob(created.job_id, token);
    } catch (parseError) {
      if (runTokenRef.current !== token) return;
      writeStoredJob(null);
      setJob(null);
      setBusy(null);
      setError(parseError instanceof Error ? parseError.message : "解析失败。");
    }
  }

  async function handleCancelParse() {
    if (!job) return;
    const result = await cancelProfileParseJob(job.job_id);
    if (!result.ok) {
      setError(result.error ?? "取消解析失败。");
      return;
    }
    if (result.data?.job) setJob(result.data.job);
    notify("已请求取消解析", "info");
  }

  async function handleExtractAndParse() {
    if (!isUnlocked) {
      setError("请先在左侧创建或解锁资料库。");
      return;
    }
    if (!file) {
      setError("请先选择 PDF / TXT 简历。");
      return;
    }
    setBusy("extract");
    setError(null);
    setExtractNote(null);
    try {
      const blocks = await extractResume(
        file,
        ({ status, progress }) => {
          setExtractNote(
            progress > 0
              ? `${status} · ${Math.round(progress * 100)}%`
              : status,
          );
        },
        { allowVisionFallback: visionFallback },
      );
      setExtractNote(null);
      const hash = await hashBlocks(blocks);
      const meta = createDocumentMeta(file, blocks, hash);
      await saveDocument(meta);
      await runParse(meta);
    } catch (extractError) {
      setError(extractError instanceof Error ? extractError.message : "简历提取失败。");
      setExtractNote(null);
      setBusy(null);
    }
  }

  async function handleReparse() {
    if (!documentMeta) return;
    await runParse(documentMeta);
  }

  async function runStructure(summary: ProfileSummary): Promise<void> {
    const facts = summary.facts
      .filter((fact) => fact.category !== "basic")
      .map((fact) => ({
        fact_id: fact.fact_id,
        category: fact.category,
        label: fact.label,
        value: fact.value,
        quote: fact.quote,
      }));
    if (facts.length === 0) {
      setStructureError("画像里没有可用于整理的非联系方式事实。");
      return;
    }

    setStructureBusy(true);
    setStructureError(null);
    try {
      const result = await structureProfile({ facts });
      if (!result.ok || !result.data) {
        throw new Error(result.error ?? "整理经历失败。");
      }
      await saveStructuredProfile(result.data);
      setStructure(result.data);
      notify(
        `经历已整理 · ${result.data.education.length} 段教育 / ${result.data.experiences.length} 段经历`,
        "success",
      );
    } catch (error) {
      setStructureError(error instanceof Error ? error.message : "整理经历失败。");
    } finally {
      setStructureBusy(false);
    }
  }

  async function handleConfirm() {
    if (selectedCount === 0) {
      setError("请至少确认一条事实。");
      return;
    }
    setBusy("confirm");
    setError(null);
    try {
      const summary = await confirmCandidates([...selected], edits);
      setProfile(summary);
      await refreshProfile();
      notify(`画像已生成 · ${summary.facts.length} 条已确认事实`, "success");
      // 画像生成后自动做一次结构化整理；失败不阻塞画像本身的保存。
      void runStructure(summary);
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "画像生成失败。");
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteAll() {
    const confirmed = window.confirm(
      "确定删除已导入的简历、候选事实和画像吗？这不会删除资料库口令。",
    );
    if (!confirmed) return;
    try {
      await clearProfile();
      await clearStructuredProfile();
      setFile(null);
      setDocumentMeta(null);
      setParsed(null);
      setProfile(null);
      setStructure(null);
      setStructureError(null);
      setSelected(new Set());
      setEdits({});
      await refreshProfile();
      notify("简历与画像已删除", "warning");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "删除失败。");
    }
  }

  async function handleResetVault() {
    const confirmed = window.confirm(
      "确定删除本地加密资料库吗？这会清除简历、事实、证据和报告，且无法恢复。",
    );
    if (!confirmed) return;
    setVaultBusy(true);
    try {
      await resetVault();
      setFile(null);
      setDocumentMeta(null);
      setParsed(null);
      setProfile(null);
      setSelected(new Set());
      setEdits({});
    } finally {
      setVaultBusy(false);
    }
  }

  function toggleCandidate(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (!parsed) return;
    if (selectedCount === totalCandidates) {
      setSelected(new Set());
    } else {
      setSelected(new Set(parsed.candidates.map((candidate) => candidate.candidate_id)));
    }
  }

  function toggleGroup(category: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  function toggleAllGroups() {
    const categories = Object.keys(groups).filter(
      (category) =>
        (groups[category as FactCandidate["category"]]?.length ?? 0) > 0,
    );
    setCollapsedGroups(allCollapsed ? new Set() : new Set(categories));
  }

  return (
    <>
      <PageHeader
        eyebrow="M1.5 · 简历与事实"
        title="导入一份简历，逐条确认你的经历证据。"
        description="简历只在本机提取文本；候选事实必须由你逐条确认后才写入画像。未配置真实模型 key 时，本地 API 使用规则解析（mock）。"
        actions={
          <StatusPill tone={isUnlocked ? "success" : isLocked ? "warning" : "neutral"}>
            {isUnlocked ? "资料库已解锁" : isLocked ? "需要解锁" : "尚未创建"}
          </StatusPill>
        }
      />

      <div className="grid-2">
        <section className="vault-card">
          <div className="vault-card__head">
            <span className="vault-card__icon">
              <Icon name={isUnlocked ? "unlock" : "lock"} size={19} />
            </span>
            <StatusPill tone={isUnlocked ? "success" : isLocked ? "warning" : "neutral"}>
              {isUnlocked ? "AES-GCM 已解锁" : isLocked ? "已锁定" : "本地优先"}
            </StatusPill>
          </div>
          <h3>
            {isUnlocked
              ? `已解锁 · ${profileName ?? "个人画像"}`
              : isLocked
                ? "资料库已锁定"
                : "建立本地加密资料库"}
          </h3>
          <p>
            口令经 PBKDF2 派生密钥，简历文本、候选事实和画像以 AES-GCM
            加密写入 IndexedDB。口令只在本机内存中使用，忘记后无法恢复。
          </p>

          {!isUnlocked && vaultStatus !== "loading" && (
            <form className="vault-card__form" onSubmit={handleVaultSubmit}>
              <input
                className="input"
                type="password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                placeholder={isCreating ? "设置至少 8 位口令" : "输入口令解锁"}
                autoComplete="new-password"
              />
              {isCreating && (
                <input
                  className="input"
                  type="password"
                  value={confirmPassphrase}
                  onChange={(event) => setConfirmPassphrase(event.target.value)}
                  placeholder="再次输入口令"
                  autoComplete="new-password"
                />
              )}
              {vaultError && (
                <div className="note" style={{ background: "rgba(250, 238, 238, 0.12)", color: "#ffb4b4" }}>
                  <Icon name="alert" size={13} />
                  {vaultError}
                </div>
              )}
              <button className="btn btn--lime" type="submit" disabled={vaultBusy}>
                {vaultBusy ? "处理中…" : isCreating ? "创建并解锁" : "解锁资料库"}
                <Icon name="arrow-right" size={14} />
              </button>
            </form>
          )}

          {isUnlocked && (
            <>
              <div className="vault-card__meta">
                <span>AES-GCM 256</span>
                <span>PBKDF2 SHA-256</span>
                <span>15 分钟自动锁定</span>
              </div>
              <div className="vault-card__actions">
                <button className="btn btn--secondary btn--sm" type="button" onClick={lockVault}>
                  <Icon name="lock" size={13} />
                  立即锁定
                </button>
                <button className="btn btn--ghost btn--sm" type="button" onClick={handleResetVault} disabled={vaultBusy}>
                  <Icon name="trash" size={13} />
                  删除本地资料
                </button>
              </div>
            </>
          )}
        </section>

        <Card>
          <SectionTitle
            icon="upload"
            title="导入简历"
            description="支持文本 PDF / TXT / PNG / JPG；扫描件与图片走本地 OCR，文件只在本机处理。"
            badge={<StatusPill tone={isUnlocked ? "success" : "warning"}>M1.5</StatusPill>}
          />
          <label className="dropzone">
            <input
              type="file"
              accept=".pdf,.txt,.png,.jpg,.jpeg,.webp,.bmp,text/plain,application/pdf,image/*"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setError(null);
              }}
            />
            <span className="dropzone__icon">
              <Icon name="file" size={20} />
            </span>
            <strong>{file ? file.name : "点击选择简历文件"}</strong>
            <span>{file ? `${(file.size / 1024).toFixed(1)} KB · 本地提取/OCR` : "PDF / TXT / 图片 · 原文件只在本机解析"}</span>
          </label>
          <label className="row" style={{ gap: 6, marginTop: 8 }}>
            <input
              type="checkbox"
              checked={visionFallback}
              onChange={(event) => setVisionFallback(event.target.checked)}
            />
            <span className="small muted">
              本地 OCR 失败时使用模型视觉识别（会把简历图片发送给模型）
            </span>
          </label>

          {extractNote && (
            <p className="small muted" style={{ marginTop: 8 }}>
              {extractNote}
            </p>
          )}
          <div className="row" style={{ marginTop: 12 }}>
            <button
              className="btn btn--primary"
              type="button"
              onClick={() => void handleExtractAndParse()}
              disabled={!file || !isUnlocked || busy !== null}
            >
              {busy === "extract" ? "提取/OCR 中…" : busy === "parse" ? "解析中…" : "提取并解析"}
              <Icon name="spark" size={14} />
            </button>
            {documentMeta && (
              <button className="btn btn--secondary" type="button" onClick={() => void handleReparse()} disabled={busy !== null}>
                重新解析
              </button>
            )}
          </div>

          {job && (
            <div className="parse-job">
              <ProgressBar
                value={job.progress * 100}
                label={`解析任务 · ${STAGE_LABELS[job.stage]}`}
                tone="green"
              />
              <div className="row row--between" style={{ marginTop: 8 }}>
                <span className="small muted">
                  {jobRunning
                    ? `已用时 ${elapsedSeconds} 秒 · 可随时取消`
                    : "解析已结束"}
                </span>
                <button
                  className="btn btn--ghost btn--sm"
                  type="button"
                  onClick={() => void handleCancelParse()}
                  disabled={!jobRunning}
                >
                  取消解析
                </button>
              </div>
            </div>
          )}

          {documentMeta && (
            <div className="profile-doc">
              <div className="row row--between">
                <span className="small">当前文档</span>
                <span className="tag">{documentMeta.name}</span>
              </div>
              <div className="row row--between">
                <span className="small">页数 / 摘要</span>
                <span className="tag">
                  {documentMeta.pages} 页 · {documentMeta.hash.slice(0, 10)}
                </span>
              </div>
              <div className="row row--between">
                <span className="small">导入时间</span>
                <span className="tag">{new Date(documentMeta.created_at).toLocaleString()}</span>
              </div>
              <button className="btn btn--ghost btn--sm" type="button" onClick={() => void handleDeleteAll()}>
                <Icon name="trash" size={13} />
                删除并重新导入
              </button>
            </div>
          )}

          <div className="note" style={{ marginTop: 10 }}>
            <Icon name="spark" size={13} />
            真实模型解析通常需要 1–3 分钟（完整简历候选较多）；失败不会丢失已导入文档，可点「重新解析」重试。
          </div>

          <div className="note" style={{ marginTop: 10 }}>
            <Icon name="shield" size={13} />
            M1 会将当前文档文本发送到本地 API 做结构化抽取；未配置真实模型 key 时走本地规则。发送前不包含其他文档或无关页面。
          </div>

          {error && (
            <div className="note" style={{ marginTop: 10, background: "var(--redbg)", color: "var(--red)" }}>
              <Icon name="alert" size={13} />
              {error}
            </div>
          )}
        </Card>
      </div>

      {parsed && (
        <Card style={{ marginTop: 16 }}>
          <SectionTitle
            icon="check"
            title="待确认事实"
            description="勾选要写入画像的事实；可编辑值，原文引用保持不变。"
            badge={
              <StatusPill tone={parsed.degraded ? "warning" : "info"}>
                {parsed.degraded
                  ? isMockProvider
                    ? "本地规则 / mock"
                    : "模型解析失败"
                  : "模型解析"}
              </StatusPill>
            }
          />

          <div className="row row--between" style={{ marginBottom: 10 }}>
            <span className="small muted">
              已选 {selectedCount} / {totalCandidates} 条
            </span>
            <div className="row">
              <button className="btn btn--ghost btn--sm" type="button" onClick={toggleAllGroups}>
                {allCollapsed ? "展开全部" : "折叠全部"}
              </button>
              <button className="btn btn--ghost btn--sm" type="button" onClick={toggleAll}>
                {selectedCount === totalCandidates ? "取消全选" : "全选"}
              </button>
            </div>
          </div>

          <input
            className="input candidate-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索事实（标签 / 值 / 原文）"
            aria-label="搜索候选事实"
          />

          {parsed.degraded && (
            <div className="note note--amber" style={{ marginBottom: 10 }}>
              <Icon name="alert" size={13} />
              {isMockProvider
                ? "当前使用本地规则解析；配置真实模型 key 后可切换为结构化 LLM 解析。所有候选仍需你确认。"
                : `真实模型解析失败：${parsed.warnings.join(" · ") || "未知错误"}。可重试；不会回退 mock。`}
            </div>
          )}

          <div className="candidate-groups">
            {CATEGORY_ORDER.filter((category) => groups[category]?.length).map((category) => {
              const collapsed = collapsedGroups.has(category) && !query.trim();
              return (
                <div className="candidate-group" key={category}>
                  <button
                    className="candidate-group__title candidate-group__title--button"
                    type="button"
                    onClick={() => toggleGroup(category)}
                    aria-expanded={!collapsed}
                  >
                    <span>{CATEGORY_LABELS[category]}</span>
                    <span className="tag">
                      {groups[category]?.length ?? 0} 条 · {collapsed ? "展开" : "折叠"}
                    </span>
                  </button>
                  {!collapsed &&
                    (groups[category] ?? []).map((candidate) => {
                      const block = documentMeta?.blocks.find(
                        (item) => item.block_id === candidate.block_id,
                      );
                      const value = edits[candidate.candidate_id] ?? candidate.value;
                      const edited = value.trim() !== candidate.value;
                      return (
                        <div
                          className={`candidate ${selected.has(candidate.candidate_id) ? "candidate--selected" : ""}`}
                          key={candidate.candidate_id}
                        >
                          <input
                            type="checkbox"
                            checked={selected.has(candidate.candidate_id)}
                            onChange={() => toggleCandidate(candidate.candidate_id)}
                            aria-label={`确认 ${candidate.label}`}
                          />
                          <div className="candidate__main">
                            <div className="candidate__head">
                              <span className="candidate__label">{candidate.label}</span>
                              <span className="tag">{CATEGORY_LABELS[candidate.category]}</span>
                              {edited && <span className="tag">已修改</span>}
                              <span className="candidate__confidence">
                                {Math.round(candidate.confidence * 100)}%
                              </span>
                            </div>
                            <input
                              className="input candidate__value"
                              value={value}
                              onChange={(event) =>
                                setEdits((current) => ({
                                  ...current,
                                  [candidate.candidate_id]: event.target.value,
                                }))
                              }
                            />
                            {block && (
                              <QuoteContext text={block.text} start={candidate.start} end={candidate.end} />
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>

          <div className="row row--between" style={{ marginTop: 12 }}>
            <span className="small muted">确认后写入加密资料库；未确认的候选不会参与后续匹配。</span>
            <button
              className="btn btn--primary"
              type="button"
              onClick={() => void handleConfirm()}
              disabled={selectedCount === 0 || busy !== null}
            >
              {busy === "confirm" ? "生成中…" : "确认选中并生成画像"}
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        </Card>
      )}

      {profile && (
        <Card style={{ marginTop: 16 }} className="card--green">
          <SectionTitle
            icon="user"
            title="个人画像"
            description="已确认事实的汇总；后续岗位匹配只使用这里的内容。"
            badge={<StatusPill tone="success">{profile.facts.length} 条事实</StatusPill>}
          />
          <div className="profile-grid">
            <div className="profile-cell">
              <span>姓名</span>
              <strong>{profile.name ?? "未填写"}</strong>
            </div>
            <div className="profile-cell">
              <span>学历</span>
              <strong>
                {[profile.degree, profile.major].filter(Boolean).join(" · ") || "未填写"}
              </strong>
            </div>
            <div className="profile-cell">
              <span>学校</span>
              <strong>{profile.school ?? "未填写"}</strong>
            </div>
            <div className="profile-cell">
              <span>毕业年份</span>
              <strong>{profile.graduation_year ?? "未填写"}</strong>
            </div>
          </div>
          <div className="profile-contact">
            <div>
              <span>技能</span>
              <strong>{profile.skills.join("、") || "未填写"}</strong>
            </div>
            {profile.contact.phone && (
              <div>
                <span>电话</span>
                <strong>{profile.contact.phone}</strong>
              </div>
            )}
            {profile.contact.email && (
              <div>
                <span>邮箱</span>
                <strong>{profile.contact.email}</strong>
              </div>
            )}
            {profile.contact.idNumber && (
              <div>
                <span>身份证号</span>
                <strong>{profile.contact.idNumber}</strong>
              </div>
            )}
            {profile.contact.address && (
              <div>
                <span>住址</span>
                <strong>{profile.contact.address}</strong>
              </div>
            )}
            {profile.contact.politicalStatus && (
              <div>
                <span>政治面貌</span>
                <strong>{profile.contact.politicalStatus}</strong>
              </div>
            )}
          </div>
          <div className="profile-lists">
            <div>
              <h4>教育</h4>
              {profile.education.length ? (
                profile.education.map((item) => <p key={item}>{item}</p>)
              ) : (
                <p className="muted">暂无已确认教育信息</p>
              )}
            </div>
            <div>
              <h4>经历</h4>
              {profile.experiences.length ? (
                profile.experiences.map((item) => <p key={item}>{item}</p>)
              ) : (
                <p className="muted">暂无已确认经历</p>
              )}
            </div>
            <div>
              <h4>项目</h4>
              {profile.projects.length ? (
                profile.projects.map((item) => <p key={item}>{item}</p>)
              ) : (
                <p className="muted">暂无已确认项目</p>
              )}
            </div>
            <div>
              <h4>求职意向</h4>
              {profile.preferences.length ? (
                profile.preferences.map((item) => <p key={item}>{item}</p>)
              ) : (
                <p className="muted">暂无已确认意向</p>
              )}
            </div>
            <div>
              <h4>其他</h4>
              {profile.other.length ? (
                profile.other.map((item) => <p key={item}>{item}</p>)
              ) : (
                <p className="muted">暂无其他信息</p>
              )}
            </div>
          </div>
          <div className="row row--between" style={{ marginTop: 12 }}>
            <span className="small muted">更新于 {new Date(profile.updated_at).toLocaleString()}</span>
            <button className="btn btn--secondary btn--sm" type="button" onClick={() => void handleDeleteAll()}>
              重新导入
            </button>
          </div>
        </Card>
      )}

      {profile && (
        <Card style={{ marginTop: 16 }}>
          <SectionTitle
            icon="layers"
            title="结构化经历"
            description="把已确认事实整理成可逐段填写的教育 / 实习 / 工作 / 项目 / 作品；侧边栏填写网申时按段使用。"
            badge={
              structureBusy ? (
                <StatusPill tone="neutral">整理中</StatusPill>
              ) : structure ? (
                <StatusPill tone="success">
                  {structure.education.length} 段教育 · {structure.experiences.length} 段经历
                </StatusPill>
              ) : (
                <StatusPill tone="neutral">未整理</StatusPill>
              )
            }
          />
          {structureBusy && (
            <div className="parse-job">
              <ProgressBar value={65} label="模型整理教育 / 实习 / 项目经历" tone="green" />
              <p className="small muted" style={{ marginTop: 8 }}>
                约 10–60 秒；只引用已确认事实，失败不会影响画像本身。
              </p>
            </div>
          )}
          {structureError && (
            <p className="small" style={{ color: "var(--red)" }}>
              {structureError}
            </p>
          )}
          {structure && (
            <div className="profile-lists">
              <div>
                <h4>教育经历</h4>
                {structure.education.length ? (
                  structure.education.map((entry) => (
                    <p key={entry.entry_id}>
                      {[
                        entry.school,
                        entry.degree,
                        entry.major,
                        entry.college,
                        entry.lab,
                        entry.field,
                        entry.mentor ? `导师 ${entry.mentor}` : null,
                        entry.start || entry.end
                          ? `${entry.start ?? "?"} – ${entry.end ?? "至今"}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") ||
                        entry.summary ||
                        "未命名教育经历"}
                    </p>
                  ))
                ) : (
                  <p className="muted">未识别到教育经历</p>
                )}
              </div>
              <div>
                <h4>实习 / 工作 / 项目 / 作品</h4>
                {structure.experiences.length ? (
                  structure.experiences.map((entry) => (
                    <p key={entry.entry_id}>
                      {[
                        EXPERIENCE_KIND_LABELS[entry.kind],
                        entry.organization,
                        entry.title,
                        entry.start || entry.end
                          ? `${entry.start ?? "?"} – ${entry.end ?? "至今"}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") ||
                        entry.description ||
                        "未命名经历"}
                    </p>
                  ))
                ) : (
                  <p className="muted">未识别到经历</p>
                )}
              </div>
            </div>
          )}
          <div className="row row--between" style={{ marginTop: 12 }}>
            <span className="small muted">
              {structure?.degraded
                ? "规则整理（模型不可用）"
                : structure
                  ? "模型整理，只引用已确认事实"
                  : "画像生成后会自动整理"}
            </span>
            <button
              className="btn btn--secondary btn--sm"
              type="button"
              disabled={structureBusy}
              onClick={() => void runStructure(profile)}
            >
              {structureBusy ? "整理中…" : structure ? "重新整理" : "整理经历"}
            </button>
          </div>
        </Card>
      )}

      {!parsed && !profile && (
        <Card style={{ marginTop: 16 }}>
          <SectionTitle
            icon="layers"
            title="M1 流程"
            description="导入 → 解析 → 逐条确认 → 生成画像。"
          />
          <div className="checklist">
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="check" size={12} />
              </span>
              <span>本地提取 PDF / TXT 文本，按页建立来源块。</span>
            </div>
            <div className="checklist__item checklist__item--pending">
              <span className="checklist__icon">
                <Icon name="spark" size={12} />
              </span>
              <span>本地 API 结构化抽取候选事实；每条带原文引用与偏移。</span>
            </div>
            <div className="checklist__item checklist__item--pending">
              <span className="checklist__icon">
                <Icon name="check" size={12} />
              </span>
              <span>用户逐条确认/编辑后写入加密资料库，生成个人画像。</span>
            </div>
          </div>
          <ProgressBar value={0} label="M1 进度" tone="green" />
        </Card>
      )}
    </>
  );
}

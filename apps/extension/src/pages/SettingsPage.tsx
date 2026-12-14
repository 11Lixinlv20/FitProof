import { useEffect, useMemo, useState } from "react";
import { FITPROOF_API_URL, type ProviderPreset } from "@fitproof/contracts";
import { useApp } from "../lib/app-context";
import { testProvider } from "../lib/api";
import { FALLBACK_PRESETS } from "../lib/presets";
import { vault } from "../lib/vault";
import { Card, Field, Icon, PageHeader, SectionTitle, StatusPill } from "../components/ui";

export function SettingsPage() {
  const {
    providerPresets,
    apiOnline,
    refreshHealth,
    vaultStatus,
    notify,
    resetVault,
  } = useApp();
  const presets = providerPresets.length > 0 ? providerPresets : FALLBACK_PRESETS;
  const initialPreset = presets.find((preset) => preset.id === "anthropic") ?? presets[0];
  const [providerId, setProviderId] = useState(initialPreset?.id ?? "anthropic");
  const [model, setModel] = useState(initialPreset?.defaultModel ?? "claude-opus-5-5");
  const [apiKey, setApiKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [testOk, setTestOk] = useState<boolean | null>(null);

  const selectedPreset = useMemo(
    () => presets.find((preset) => preset.id === providerId) ?? presets[0],
    [presets, providerId],
  );

  useEffect(() => {
    if (selectedPreset) {
      setModel(selectedPreset.defaultModel);
      setTestMessage(null);
      setTestOk(null);
    }
  }, [selectedPreset]);

  async function handleTest() {
    if (!selectedPreset) return;
    setTesting(true);
    setTestMessage(null);
    try {
      const result = await testProvider({
        providerId: selectedPreset.id,
        baseUrl: selectedPreset.baseUrl,
        model,
        apiKey: apiKey || undefined,
      });
      if (result.ok && result.data) {
        setTestOk(true);
        setTestMessage(`${result.data.message} · ${result.data.latencyMs}ms`);
        if (typeof chrome !== "undefined" && chrome.storage?.local) {
          await chrome.storage.local.set({
            "fitproof:provider": {
              providerId: selectedPreset.id,
              model,
            },
          });
        }
        notify("Provider 配置格式通过", "success");
      } else {
        setTestOk(false);
        setTestMessage(result.error ?? "连接失败");
        notify("Provider 连接失败", "danger");
      }
    } finally {
      setTesting(false);
    }
  }

  async function handleExport() {
    if (vaultStatus !== "unlocked") {
      notify("请先解锁资料库", "warning");
      return;
    }
    try {
      const backup = await vault.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "fitproof-backup.json";
      anchor.click();
      URL.revokeObjectURL(url);
      notify("加密备份已导出", "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "导出失败", "danger");
    }
  }

  async function handleReset() {
    const confirmed = window.confirm(
      "确定删除本地加密资料库吗？这会清除简历、事实、证据和报告，且无法恢复。",
    );
    if (!confirmed) return;
    await resetVault();
  }

  return (
    <>
      <PageHeader
        eyebrow="设置"
        title="本地 API、供应商与隐私。"
        description="工作台只管理资产；岗位采集、诊断、材料、填写都在当前求职页面的侧边栏里。模型 key 只存在本地 API 加密配置中，扩展保存 provider/model，不保存 key。"
        actions={
          <StatusPill tone={apiOnline ? "success" : "danger"}>
            {apiOnline ? "本地 API 已连接" : "本地 API 未启动"}
          </StatusPill>
        }
      />

      <div className="grid-2">
        <Card>
          <SectionTitle
            icon="server"
            title="本地 API"
            description="只监听 127.0.0.1，扩展通过 localhost 调用。"
            badge={<StatusPill tone={apiOnline ? "success" : "danger"}>{apiOnline ? "在线" : "离线"}</StatusPill>}
          />
          <div className="stack stack--sm">
            <div className="row row--between">
              <span className="small">地址</span>
              <span className="mono">{FITPROOF_API_URL}</span>
            </div>
            <div className="row row--between">
              <span className="small">健康检查</span>
              <span className="tag">GET /health</span>
            </div>
            <div className="row row--between">
              <span className="small">阶段</span>
              <span className="tag">M1 · 简历与事实</span>
            </div>
          </div>
          <button className="btn btn--secondary btn--sm" type="button" style={{ marginTop: 12 }} onClick={refreshHealth}>
            <Icon name="refresh" size={13} />
            重新检查
          </button>
          <div className="note" style={{ marginTop: 12 }}>
            <Icon name="server" size={13} />
            启动命令：<span className="mono">corepack pnpm --filter @fitproof/api dev</span>
          </div>
        </Card>

        <Card>
          <SectionTitle
            icon="key"
            title="供应商接入"
            description="M1 真实解析读取本地 API 的 .env；此页只测试配置格式。"
            badge={<StatusPill tone="info">M1 配置</StatusPill>}
          />
          <div className="provider-grid">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`provider-option ${preset.id === providerId ? "provider-option--active" : ""}`}
                onClick={() => setProviderId(preset.id)}
              >
                <strong>{preset.name}</strong>
                <span>{preset.protocol}</span>
                <div className="provider-caps">
                  <span>{preset.capabilities.contextWindow}</span>
                  {preset.capabilities.jsonMode && <span>JSON</span>}
                  {preset.capabilities.toolUse && <span>Tools</span>}
                </div>
              </button>
            ))}
          </div>

          <div className="stack stack--sm" style={{ marginTop: 14 }}>
            <Field label="模型">
              <select className="select" value={model} onChange={(event) => setModel(event.target.value)}>
                {(selectedPreset?.models ?? []).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="API Key"
              hint="未填写 key 时使用本地 API 的 apps/api/.env 配置做真实连接测试；扩展不保存 key。"
            >
              <input
                className="input"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-…（可留空，M0 只校验格式）"
                autoComplete="off"
              />
            </Field>
            <div className="row row--between">
              <button className="btn btn--primary btn--sm" type="button" onClick={handleTest} disabled={testing}>
                {testing ? "测试中…" : "测试连接"}
              </button>
              {testOk !== null && (
                <StatusPill tone={testOk ? "success" : "danger"}>
                  {testOk ? "配置通过" : "配置失败"}
                </StatusPill>
              )}
            </div>
            {testMessage && (
              <div className={`note ${testOk ? "note--green" : ""}`}>
                <Icon name={testOk ? "check" : "alert"} size={13} />
                {testMessage}
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="grid-2" style={{ marginTop: 16 }}>
        <Card>
          <SectionTitle
            icon="database"
            title="本地资料库"
            description="加密备份、删除与锁定。"
            badge={
              <StatusPill tone={vaultStatus === "unlocked" ? "success" : "warning"}>
                {vaultStatus === "unlocked" ? "已解锁" : vaultStatus === "locked" ? "已锁定" : "未创建"}
              </StatusPill>
            }
          />
          <div className="stack stack--sm">
            <div className="row row--between">
              <span className="small">加密</span>
              <span className="tag">AES-GCM 256 · PBKDF2</span>
            </div>
            <div className="row row--between">
              <span className="small">存储</span>
              <span className="tag">IndexedDB · 本地</span>
            </div>
            <div className="row row--between">
              <span className="small">自动锁定</span>
              <span className="tag">15 分钟（M1 接入）</span>
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn--secondary btn--sm" type="button" onClick={handleExport}>
              <Icon name="download" size={13} />
              导出加密备份
            </button>
            <button className="btn btn--danger btn--sm" type="button" onClick={handleReset}>
              <Icon name="trash" size={13} />
              删除全部资料
            </button>
          </div>
        </Card>

        <Card className="card--green">
          <SectionTitle
            icon="shield"
            title="隐私与边界"
            description="本地优先、最小必要、可查看/可删除。"
          />
          <div className="checklist">
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="check" size={12} />
              </span>
              <span>简历/事实/证据/答案/报告本地加密；岗位公开数据明文。</span>
            </div>
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="check" size={12} />
              </span>
              <span>不自动提交、不绕过登录/验证码；提交由本人完成。</span>
            </div>
            <div className="checklist__item checklist__item--pending">
              <span className="checklist__icon">
                <Icon name="clock" size={12} />
              </span>
              <span>模型 key 存储：M3 接入本地 API 加密配置；扩展不保存。</span>
            </div>
          </div>
        </Card>
      </div>

      <Card style={{ marginTop: 16 }}>
        <SectionTitle
          icon="spark"
          title="关于 FitProof"
          description="MVP 规格：D:\\飞扬\\FitProof_MVP_规格_v1.md"
          badge={<StatusPill tone="info">v0.1.0 · M0</StatusPill>}
        />
        <div className="row row--between">
          <span className="small">已适配站点</span>
          <span className="tag">字节校招 · M2 首个 case</span>
        </div>
        <div className="row row--between">
          <span className="small">通用模式</span>
          <span className="tag">JSON-LD / DOM / 粘贴 JD</span>
        </div>
        <div className="row row--between">
          <span className="small">侧边栏</span>
          <span className="tag">当前页上下文步骤流</span>
        </div>
      </Card>
    </>
  );
}

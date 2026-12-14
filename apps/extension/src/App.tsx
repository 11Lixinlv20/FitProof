import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProviderPreset } from "@fitproof/contracts";
import { AppContext, type PageId, type VaultStatus } from "./lib/app-context";
import { checkHealth, fetchProviderPresets } from "./lib/api";
import { openWorkbench as openWorkbenchPage } from "./lib/chrome";
import { FALLBACK_PRESETS } from "./lib/presets";
import { loadProfile, type ProfileSummary } from "./lib/profile";
import { vault } from "./lib/vault";
import { Icon, Logo, StatusPill, Toast, type IconName, type Tone } from "./components/ui";
import { OverviewPage } from "./pages/OverviewPage";
import { ProfilePage } from "./pages/ProfilePage";
import { RecordsPage } from "./pages/RecordsPage";
import { SettingsPage } from "./pages/SettingsPage";
import "./styles/app.css";

interface NavItem {
  id: PageId;
  label: string;
  icon: IconName;
  badge?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "overview", label: "概览", icon: "grid" },
  { id: "profile", label: "个人画像", icon: "user" },
  { id: "records", label: "投递记录", icon: "clock", badge: "P1" },
  { id: "settings", label: "设置", icon: "settings" },
];

const PAGE_LABELS: Record<PageId, string> = {
  overview: "概览",
  profile: "个人画像",
  records: "投递记录",
  settings: "设置",
};

interface ToastState {
  message: string;
  tone: Tone;
}

export default function App() {
  const [activePage, setActivePage] = useState<PageId>("overview");
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>("loading");
  const [profileName, setProfileName] = useState<string | null>(null);
  const [profileSummary, setProfileSummary] = useState<ProfileSummary | null>(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [providerPresets, setProviderPresets] = useState<ProviderPreset[]>(FALLBACK_PRESETS);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: Tone = "success") => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 3_400);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const exists = await vault.exists();
        if (!cancelled) setVaultStatus(exists ? "locked" : "missing");
      } catch {
        if (!cancelled) setVaultStatus("missing");
      }

      const health = await checkHealth();
      if (!cancelled) setApiOnline(health.ok);

      const presets = await fetchProviderPresets();
      if (!cancelled && presets.ok && presets.data?.length) {
        setProviderPresets(presets.data);
      }
    })();

    return () => {
      cancelled = true;
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const navigate = useCallback((page: PageId) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const createVault = useCallback(
    async (passphrase: string) => {
      await vault.create(passphrase);
      setProfileName(null);
      setProfileSummary(null);
      setVaultStatus("unlocked");
      notify("本地加密资料库已创建", "success");
    },
    [notify],
  );

  const unlockVault = useCallback(
    async (passphrase: string) => {
      await vault.unlock(passphrase);
      const profile = await loadProfile();
      setProfileSummary(profile);
      setProfileName(profile?.name ?? null);
      setVaultStatus("unlocked");
      notify("资料库已解锁", "success");
    },
    [notify],
  );

  const refreshProfile = useCallback(async () => {
    if (!vault.isUnlocked) return;
    const profile = await loadProfile();
    setProfileSummary(profile);
    setProfileName(profile?.name ?? null);
  }, []);

  const lockVault = useCallback(() => {
    vault.lock();
    setVaultStatus("locked");
    notify("资料库已锁定", "info");
  }, [notify]);

  const resetVault = useCallback(async () => {
    await vault.clear();
    setProfileName(null);
    setProfileSummary(null);
    setVaultStatus("missing");
    notify("本地资料已删除", "warning");
  }, [notify]);

  const refreshHealth = useCallback(async () => {
    const result = await checkHealth();
    setApiOnline(result.ok);
    notify(result.ok ? "本地 API 已连接" : "本地 API 未启动", result.ok ? "success" : "danger");
  }, [notify]);

  const contextValue = useMemo(
    () => ({
      activePage,
      vaultStatus,
      profileName,
      profileSummary,
      apiOnline,
      providerPresets,
      navigate,
      notify,
      createVault,
      unlockVault,
      lockVault,
      resetVault,
      refreshHealth,
      refreshProfile,
      openWorkbench: openWorkbenchPage,
    }),
    [
      activePage,
      vaultStatus,
      profileName,
      profileSummary,
      apiOnline,
      providerPresets,
      navigate,
      notify,
      createVault,
      unlockVault,
      lockVault,
      resetVault,
      refreshHealth,
      refreshProfile,
    ],
  );

  const page = (() => {
    switch (activePage) {
      case "profile":
        return <ProfilePage />;
      case "records":
        return <RecordsPage />;
      case "settings":
        return <SettingsPage />;
      case "overview":
      default:
        return <OverviewPage />;
    }
  })();

  return (
    <AppContext.Provider value={contextValue}>
      <div className="app-shell">
        <aside className="sidebar">
          <Logo />

          <div>
            <p className="sidebar__section-label">Workspace</p>
            <nav className="sidebar__nav" aria-label="工作台导航">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${activePage === item.id ? "nav-item--active" : ""}`}
                  onClick={() => navigate(item.id)}
                  aria-current={activePage === item.id ? "page" : undefined}
                >
                  <span className="nav-item__icon">
                    <Icon name={item.icon} size={16} />
                  </span>
                  <span className="nav-item__label">{item.label}</span>
                  {item.badge && <span className="nav-item__badge">{item.badge}</span>}
                </button>
              ))}
            </nav>
          </div>

          <div className="sidebar__spacer" />

          <div className="sidebar-status">
            <div className="sidebar-status__row">
              <span>本地 API</span>
              <span className="sidebar-status__value">
                <span className={`sidebar-status__dot ${apiOnline ? "" : "sidebar-status__dot--off"}`} />
                {apiOnline ? "在线" : "离线"}
              </span>
            </div>
            <div className="sidebar-status__row">
              <span>资料库</span>
              <span className="sidebar-status__value">
                {vaultStatus === "unlocked" ? "已解锁" : vaultStatus === "locked" ? "已锁定" : "未创建"}
              </span>
            </div>
            <div className="sidebar-status__row">
              <span>阶段</span>
              <span className="sidebar-status__value">M5</span>
            </div>
          </div>

          <div className="sidebar-footer">
            FitProof v0.1.0
            <br />
            本地加密 · 不自动提交
          </div>
        </aside>

        <main className="main">
          <div className="topbar">
            <div className="breadcrumb">
              <span>FitProof</span>
              <Icon name="chevron-right" size={12} />
              <strong>{PAGE_LABELS[activePage]}</strong>
            </div>
            <div className="topbar__actions">
              <StatusPill tone={apiOnline ? "success" : "danger"}>
                {apiOnline ? "本地 API 已连接" : "本地 API 未启动"}
              </StatusPill>
              <StatusPill tone={vaultStatus === "unlocked" ? "success" : "warning"} dot={false}>
                {vaultStatus === "unlocked" ? "加密资料库已解锁" : "加密资料库"}
              </StatusPill>
            </div>
          </div>

          <div className="content" key={activePage}>
            {page}
          </div>
        </main>
      </div>

      {toast && (
        <Toast
          message={toast.message}
          tone={toast.tone}
          onClose={() => {
            setToast(null);
            if (toastTimer.current) window.clearTimeout(toastTimer.current);
          }}
        />
      )}
    </AppContext.Provider>
  );
}

import { useApp } from "../lib/app-context";
import { openSidePanel } from "../lib/chrome";
import {
  Card,
  Icon,
  PageHeader,
  ProgressBar,
  SectionTitle,
  StatusPill,
} from "../components/ui";

const WORKFLOW = [
  {
    num: "01",
    title: "采集",
    description: "在当前岗位列表页采集本页岗位。",
    status: "侧边栏 · M2",
  },
  {
    num: "02",
    title: "诊断",
    description: "JD 反向解析 + 四态证据匹配。",
    status: "侧边栏 · M3",
  },
  {
    num: "03",
    title: "材料",
    description: "岗位简历 diff + 开放题草稿。",
    status: "侧边栏 · M4",
  },
  {
    num: "04",
    title: "填写",
    description: "表单扫描、填写、回读；本人提交。",
    status: "侧边栏 · M5",
  },
];

const CHECKLIST = [
  { label: "MV3 扩展可加载（工作台 + 侧边栏）", done: true },
  { label: "本地加密资料库（AES-GCM + PBKDF2）", done: true },
  { label: "本地 API 健康检查与 Provider 预设", done: true },
  { label: "简历导入 / 解析 / 事实确认 / 画像（M1）", done: true },
  { label: "字节校招采集 / 诊断 / 材料 / 填写真实逻辑", done: false },
];

export function OverviewPage() {
  const { navigate, vaultStatus, apiOnline, profileName, profileSummary, notify } = useApp();
  const profileReady = vaultStatus === "unlocked";

  async function handleOpenSidePanel() {
    const opened = await openSidePanel();
    if (!opened) {
      notify("请点击浏览器工具栏的 FitProof 图标打开侧边栏", "info");
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="M0 · 资产库"
        title="工作台只放资产，求职动作在侧边栏。"
        description="FitProof 的工作台负责个人画像、投递记录和设置；岗位采集、诊断、材料、填写都在当前求职页面的侧边栏里完成。"
        actions={
          <>
            <button className="btn btn--secondary" type="button" onClick={() => navigate("profile")}>
              <Icon name="user" size={15} />
              个人画像
            </button>
            <button className="btn btn--primary" type="button" onClick={() => void handleOpenSidePanel()}>
              <Icon name="external" size={15} />
              打开侧边栏
            </button>
          </>
        }
      />

      <section className="hero">
        <div className="hero__copy">
          <p className="eyebrow">Asset library · not the job site</p>
          <h2 className="hero__title">
            资料在这里，
            <br />
            求职动作在<em>侧边栏</em>。
          </h2>
          <p className="hero__description">
            工作台只管理「我是谁」：简历、经历、证据、偏好和投递记录。打开任意求职页面，侧边栏会识别当前页，按「采集 → 诊断 → 材料 → 填写」推进。
          </p>
          <div className="hero__actions">
            <button className="btn btn--primary btn--lg" type="button" onClick={() => navigate("profile")}>
              完善个人画像
              <Icon name="arrow-right" size={15} />
            </button>
            <button className="btn btn--secondary btn--lg" type="button" onClick={() => void handleOpenSidePanel()}>
              <Icon name="external" size={15} />
              打开侧边栏
            </button>
          </div>
          <div className="hero__chips">
            <span className="hero__chip">
              <Icon name="shield" size={12} /> 本地加密
            </span>
            <span className="hero__chip">
              <Icon name="layers" size={12} /> 四态证据
            </span>
            <span className="hero__chip">
              <Icon name="check" size={12} /> 不自动提交
            </span>
            <span className="hero__chip">
              <Icon name="briefcase" size={12} /> 站点无关
            </span>
          </div>
        </div>

        <div className="hero__panel">
          <div className="hero__panel-card">
            <div className="hero__panel-label">
              <span>本地 API</span>
              <StatusPill tone={apiOnline ? "success" : "danger"}>
                {apiOnline ? "已连接" : "未启动"}
              </StatusPill>
            </div>
            <p className="hero__panel-value">127.0.0.1:4318</p>
            <p className="hero__panel-note">Provider 预设与 mock 连接测试已就绪</p>
          </div>
          <div className="hero__panel-card">
            <div className="hero__panel-label">
              <span>加密资料库</span>
              <StatusPill tone={profileReady ? "success" : "warning"}>
                {profileReady ? "已解锁" : vaultStatus === "locked" ? "已锁定" : "未创建"}
              </StatusPill>
            </div>
            <p className="hero__panel-value">{profileReady ? profileName ?? "个人画像" : "等待创建"}</p>
            <p className="hero__panel-note">AES-GCM · PBKDF2 · 15 分钟自动锁定</p>
          </div>
          <div className="hero__panel-card">
            <div className="hero__panel-label">
              <span>当前阶段</span>
              <StatusPill tone="info">M1</StatusPill>
            </div>
            <p className="hero__panel-value">简历导入 / 事实确认 / 个人画像</p>
            <p className="hero__panel-note">下一步：M2 岗位采集与 Top 10</p>
          </div>
        </div>
      </section>

      <div className="stat-grid">
        <div className="stat-card stat-card--accent">
          <div className="stat-card__label">
            <Icon name="file" size={13} /> 简历
          </div>
          <div className="stat-card__value">{profileSummary ? 1 : 0}</div>
          <div className="stat-card__note">
            {profileSummary ? "已建立加密画像" : "导入后可开始诊断"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">
            <Icon name="check" size={13} /> 已确认事实
          </div>
          <div className="stat-card__value">{profileSummary?.facts.length ?? 0}</div>
          <div className="stat-card__note">
            {profileSummary ? "可用于岗位匹配" : "M1 接入简历解析与确认"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">
            <Icon name="clock" size={13} /> 投递记录
          </div>
          <div className="stat-card__value">
            0 <small>P1</small>
          </div>
          <div className="stat-card__note">MVP 外，P1 提供</div>
        </div>
        <div className="stat-card">
          <div className="stat-card__label">
            <Icon name="database" size={13} /> 资料库
          </div>
          <div className="stat-card__value" style={{ fontSize: 18 }}>
            {profileReady ? "已解锁" : vaultStatus === "locked" ? "已锁定" : "未创建"}
          </div>
          <div className="stat-card__note">本地加密 · 可备份/删除</div>
        </div>
      </div>

      <Card style={{ marginTop: 16 }}>
        <SectionTitle
          icon="briefcase"
          title="侧边栏是求职现场"
          description="打开任意求职页面，侧边栏识别当前页后按步骤推进；工作台不承担岗位动作。"
          badge={<StatusPill tone="info">A · 上下文步骤流</StatusPill>}
        />
        <div className="workflow">
          {WORKFLOW.map((step, index) => (
            <div
              className={`workflow-step ${index === 0 ? "workflow-step--active" : ""}`}
              key={step.num}
            >
              <span className="workflow-step__num">{step.num}</span>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              <span className="workflow-step__status">{step.status}</span>
            </div>
          ))}
        </div>
        <div className="row row--between" style={{ marginTop: 12 }}>
          <span className="small muted">
            侧边栏会识别「岗位列表 / 职位详情 / 网申表单 / 未识别」四种页面。
          </span>
          <button className="btn btn--secondary btn--sm" type="button" onClick={() => void handleOpenSidePanel()}>
            打开侧边栏
            <Icon name="arrow-right" size={13} />
          </button>
        </div>
      </Card>

      <div className="grid-2" style={{ marginTop: 16 }}>
        <Card className="card--green">
          <SectionTitle
            icon="target"
            title="工作台只放三件事"
            description="资产与记录留在工作台，求职动作回到当前页。"
          />
          <div className="checklist">
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="user" size={12} />
              </span>
              <span>个人画像：简历、事实、证据、偏好</span>
            </div>
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="clock" size={12} />
              </span>
              <span>投递记录：岗位、状态、填写报告（P1）</span>
            </div>
            <div className="checklist__item checklist__item--done">
              <span className="checklist__icon">
                <Icon name="settings" size={12} />
              </span>
              <span>设置：Provider、隐私、已适配站点</span>
            </div>
          </div>
          <div className="note" style={{ marginTop: 10 }}>
            <Icon name="eye" size={13} />
            岗位推荐、诊断报告、材料定制、网申填写都不在工作台导航里。
          </div>
        </Card>

        <Card>
          <SectionTitle
            icon="check"
            title="M1 验收"
            description="当前 A 壳与简历链路可验证的工程能力。"
            badge={<StatusPill tone="success">4 / 5</StatusPill>}
          />
          <div className="checklist">
            {CHECKLIST.map((item) => (
              <div
                className={`checklist__item ${item.done ? "checklist__item--done" : "checklist__item--pending"}`}
                key={item.label}
              >
                <span className="checklist__icon">
                  <Icon name={item.done ? "check" : "clock"} size={12} />
                </span>
                <span>{item.label}</span>
              </div>
            ))}
          </div>
          <ProgressBar value={80} label="M0 完成度" tone="green" />
        </Card>
      </div>

      <Card style={{ marginTop: 16 }}>
        <SectionTitle
          icon="shield"
          title="隐私是基础设计"
          description="简历包含身份、联系方式、教育和工作经历。"
          badge={<StatusPill tone="success">本地优先</StatusPill>}
        />
        <div className="grid-3">
          <div className="note note--green">
            <Icon name="lock" size={14} />
            简历、事实、证据、答案、报告加密存储在本地设备。
          </div>
          <div className="note">
            <Icon name="eye" size={14} />
            敏感字段默认不参与模型分析；发送范围先展示、再授权。
          </div>
          <div className="note">
            <Icon name="check" size={14} />
            不自动提交、不绕过登录/验证码；提交动作始终由本人完成。
          </div>
        </div>
      </Card>
    </>
  );
}

# FitProof 开发进度快照

> 快照日期：2026-12-12  
> 当前阶段：**M5 已完成（网申表单扫描 + 字段映射 + 批准填写 + 回读）**，下一步 **P1**  
> 本文是接手入口：先读本文，再读 [M5 验收报告](docs/M5_REPORT.md)、[M4 验收报告](docs/M4_REPORT.md)、[M3 验收报告](docs/M3_REPORT.md)、[M2 验收报告](docs/M2_REPORT.md)、[M1.5 验收报告](docs/M1_5_REPORT.md)、[M1 验收报告](docs/M1_REPORT.md)、[M0 验收报告](docs/M0_REPORT.md)、[MVP 规格](../FitProof_MVP_规格_v1.md)。

---

## 1. 项目一句话

FitProof 是「先诊断、再投递」的 AI 求职助手：

- **工作台（全屏）**：只管理资产与记录——概览、个人画像、投递记录（P1）、设置。
- **侧边栏（当前页）**：求职现场工作流——识别当前页、采集岗位、Top 10 推荐、JD 反向解析、四态匹配、追问、简历/开放题、表单填写与回读。
- **字节校招是第一个 adapter**，不是产品门面；UI 不出现“打开字节校招”这类站点 CTA。
- 核心原则：**证据可追溯、不虚构、不把“没写”当“不会”、提交由本人确认、不自动提交、不绕过登录/验证码。**

---

## 2. 当前状态

| 阶段 | 状态 | 说明 |
|---|---|---|
| M0 | ✅ 完成 | A 壳、工作台 + 侧边栏、加密资料库、Provider 预设 |
| M1 | ✅ 完成 | 简历导入、PDF/TXT 提取、事实确认、个人画像、真实 Anthropic 解析 |
| M1.5 | ✅ 完成 | 异步任务 + 轮询、取消/超时/刷新恢复、侧边栏 per-tab 状态、侧边栏解锁、候选分组搜索 |
| M2 | ✅ 完成 | 字节校招岗位自动采集、接口捕获 + DOM 兜底、**AI 语义 Top 10 推荐**、加密存储推荐结果 |
| M3 | ✅ 完成 | JD 反向解析、四态证据匹配、缺口追问补证、真实职位详情 |
| M4 | ✅ 完成 | 岗位简历 diff、开放题草稿、HTML 预览 + 浏览器打印 PDF |
| M5 | ✅ 完成 | 网申表单扫描、字段映射、批准填写、逐字段回读；不自动提交 |
| P1 | ⏳ 下一步 | 投递记录、状态跟踪、复盘 |

### 已验证

- `corepack pnpm check`：**117 项测试通过**
  - local-store 11
  - domain 34（含岗位硬过滤/职能族/打分/排序/去重、表单映射、结构化经历映射、事实兜底）
  - extension 32（含字节 API 结构兼容/DOM 卡片、表单标签判定、模型结果合并、happy-dom 表单 fixture、来源匹配合并、优化覆盖）
  - API 40（含任务存储/执行器/404/取消幂等、AI 推荐/JD 诊断/材料生成、结构化画像、通用表单识别、带来源字段匹配、视觉 OCR）
- TypeScript / 构建通过。
- Chromium 加载扩展通过；工作台、侧边栏、Provider 真实连接、加密资料库均可用。
- 真实简历（用户 PDF）经 Anthropic structured outputs：**72 条候选，`degraded: false`，`warnings: []`，约 61 秒**；画像字段齐全。
- M1.5 真实异步任务：合成简历 2 条候选，约 6 秒；取消后 `cancelled` 且无结果。
- M2 真实浏览器（Playwright + 路由 fixture）：**24 个岗位 / 2 页 / 去重 24 / AI 语义 Top 10**；头部 88、88、82 分。
- M3 真实职位详情 + 真实模型：**13 条要求 / 四态齐全 / 覆盖 15% / 5 个追问**；回答后重新匹配，部分要求状态变化。
- M4 真实职位详情 + 真实模型：**9 条简历 diff / 3 个开放题**；预览页姓名/章节/打印按钮正常；截图见 `docs/assets/m4-*.png`。
- M5 表单映射：domain 测试（原生字段、选项匹配、敏感字段、开放题、填充项、统计）通过；真实站点字段标签改用 Formily `data-form-field-i18n-name` / `.ud-formily-item-label`，真实登录态复扫待确认。
- 设置页 Provider 测试：真实连接成功，约 2.59 秒，使用本地 `.env` 配置。

### 当前服务状态

- 本地 API / Vite preview 已停止；接手时需自行启动。
- 扩展构建产物：`apps/extension/dist`
- 交付 ZIP：`FitProof_M5_extension.zip`（M4/M3/M2/M1.5/M1 ZIP 保留为历史版本）

---

## 3. 核心架构决策

### 3.1 IA：工作台 vs 侧边栏（A 方案）

| 表面 | 职责 |
|---|---|
| 工作台（options page） | 概览、个人画像、投递记录（P1）、设置 |
| 侧边栏（side panel） | 当前页上下文步骤流：采集 / 推荐 / 诊断 / 材料 / 网申 |
| 全屏浮层 | **不采用**；复杂内容全部在侧边栏内用步骤流 + 折叠卡片 + 行内展开 |

- 岗位推荐、诊断报告、材料定制、网申填写**不在工作台导航里**。
- 侧边栏按页面类型切换步骤：
  - `job_list` → 采集 / 推荐
  - `job_detail` → 诊断 / 材料 / 网申
  - `application_form` → 扫描 / 填写 / 回读
  - `unknown` → 通用读取 / 粘贴 JD

### 3.2 站点适配

- 通用 `pageContext` + adapter；UI 只显示“已识别 · 岗位列表 / 职位详情 / 网申表单”或“通用模式”。
- 字节校招：content script 声明 + 页面主世界抓包（fetch/XHR）+ DOM 兜底；通用页面：`activeTab` + `scripting.executeScript` 按需注入。
- 抓包脚本 `page-hook.ts` 通过 `content_scripts.world: "MAIN"` 在 `document_start` 注入，只捕获岗位列表 API 响应，不修改响应。
- 真实列表 API：`POST /api/v1/search/job/posts`，响应 `data.job_post_list[]`（`id/title/description/requirement/city_list/publish_time`）。
- 真实职位详情 API：`GET /api/v1/job/posts/<id>`，响应 `data.job_post_detail`；DOM 兜底 `.job-title` / `.block-title`。
- 真实 DOM：岗位链接 `<a data-id="<job_id>" href="/campus/position/<job_id>/detail">`；标题 `.positionItem-title-text`、地点 `.positionItem-subTitle`、JD `.positionItem-jobDesc`。
- 自动翻页：`button[aria-label="next|下一页"]`、`li[title="下一页"]`、`.ant-pagination-next`、文本「下一页」；最多 30 页 / 300 个岗位；首次采集前最多等 8 秒让列表渲染。
- 适配层集中在 `apps/extension/src/lib/bytedance.ts`；站点改版只改这里。
- 侧边栏作为普通标签打开时，`getActiveTab` 会跳过扩展页，回退到最近访问的普通标签页。
- 不申请 `<all_urls>`；不自动提交；登录/验证码由本人完成。

### 3.3 本地优先与隐私

- 简历、事实、证据、候选、画像、报告：AES-GCM 256 + PBKDF2（310,000 次）加密写入 IndexedDB。
- 公开岗位数据可明文；模型 key 只存在本地 API `.env`，扩展不保存 key。
- 用户已明确：**简历上出现的姓名、电话、邮箱、身份证号、住址、政治面貌等都可以抽取/填写**；只抽原文，不推断、不补造。
- 不自动提交；登录/验证码由本人完成。

### 3.4 模型与 Provider

- **Anthropic**：官方 `@anthropic-ai/sdk` + `messages.parse` + Zod structured outputs。
  - 默认模型 `claude-opus-5-5`；当前 360 网关实际模型为 `deepseek/deepseek-v4.1-flash`。
- **OpenAI-compatible**：OpenAI / OpenRouter / DeepSeek / Ollama，JSON mode + 校验。
- **Mock**：无 key 时使用本地启发式解析，`degraded: true`。
- 配置来源：`apps/api/.env` 的 `FITPROOF_PROVIDER / FITPROOF_API_KEY / FITPROOF_BASE_URL / FITPROOF_MODEL`。
- 设置页“测试连接”会真实调用 Provider；API Key 留空时使用 `.env` 配置。
- **岗位推荐**：`POST /v1/jobs/recommend` 先用关键词/职能族粗筛 30 个候选，再让模型结合画像与 JD 打 0–100 分；Anthropic 走 structured outputs，OpenAI-compatible 走 JSON mode；失败回退关键词。
- 真实模型失败时**不再回退 mock 冒充结果**，返回 warning + 空候选。
- 超时：客户端单次 HTTP 15 秒；任务硬超时 360 秒；Anthropic SDK 300 秒（`maxRetries: 0`）；空输出自动重试 1 次。
- 输出上限：`max_tokens: 32_000`，prompt 限制最多 60 条候选；真实简历约 30–60 秒。

### 3.5 长任务策略：异步任务 + 轮询

- `POST /v1/profile/parse` 只创建任务，立即返回 `202 + jobId`；真正解析在 API 进程后台执行。
- `GET /v1/profile/parse/:jobId` 返回 `status / stage / progress / result / error`；前端每 1 秒轮询。
- `POST /v1/profile/parse/:jobId/cancel` 立即标记 `cancelled`，并 abort 底层模型请求。
- 阶段：`queued → preparing → calling_model → validating → succeeded | failed | cancelled`。
- 超时：任务硬超时 360 秒；客户端单次 HTTP 15 秒；连续 3 次轮询失败才报错。
- 页面刷新恢复：当前 jobId 写入 `localStorage`（`fitproof:profile-parse-job`），重新打开工作台自动恢复轮询。
- 任务保留：内存 30 分钟 / 最多 20 个；API 重启后旧 jobId 返回 404，UI 提示重新解析。
- 失败不会回退 mock 冒充结果；已导入文档始终保留，可重试。

### 3.6 数据模型

加密资料库 key：

| Key | 内容 |
|---|---|
| `profile:resume-document` | `ResumeDocumentMeta`：document_id、文件名、MIME、大小、hash、页数、blocks |
| `profile:candidates` | `ParsedCandidates`：document_id、candidates、degraded、warnings、parsed_at |
| `profile:facts` | `ConfirmedFact[]` |
| `profile:summary` | `ProfileSummary` |
| `profile:structure` | `StructuredProfile`：教育条目 + 实习/工作/项目/作品条目；每条带 `evidence_ids` |

`ProfileSummary` 字段：`name / degree / major / school / graduation_year / contact{phone,email,idNumber,address,politicalStatus} / education / experiences / projects / skills / preferences / other / facts / updated_at`。

候选事实 `FactCandidate` 字段：`candidate_id / category / label / value / quote / block_id / start / end / confidence / entity_key / source / status`。

非加密的本地状态：

| 存储 | Key | 内容 |
|---|---|---|
| `localStorage`（工作台） | `fitproof:profile-parse-job` | `{ job_id, document_id }`，用于刷新后恢复轮询 |
| `chrome.storage.session`（侧边栏） | `fitproof:sidepanel:tab:<tabId>` | `{ tabId, url, pageType, activeStep, jdText, updated_at }` |
| `chrome.storage.local`（content script） | `fitproof:collect:bytedance_campus` | `{ adapter, jobs, updated_at }`，断点恢复用 |
| `chrome.storage.local`（侧边栏） | `fitproof:jobs:bytedance_campus` | `{ adapter, jobs, updated_at }`，公开岗位明文 |
| 加密资料库 | `match:recommendations` | `RecommendationSet`（items + mode + warnings），匹配结果加密 |
| 加密资料库 | `match:analysis:<jobId>` | `JdAnalyzeResponse`：要求、四态匹配、追问、覆盖度 |
| 加密资料库 | `match:evidence:<jobId>` | `FollowUpAnswer[]`：追问回答，作为已确认证据 |
| 加密资料库 | `material:<jobId>` | `MaterialGenerateResponse`：简历 diff、开放题、定制简历、缺口 |
| `chrome.storage.session` | `fitproof:preview:<token>` | 预览页数据（定制简历 + 岗位），短期有效 |

---

## 4. 已完成功能明细

### M0

- pnpm workspace：`apps/extension`、`apps/api`、`packages/contracts`、`packages/domain`、`packages/local-store`。
- MV3 扩展：工作台（options）、侧边栏（side panel）、service worker、content script、图标。
- 工作台：概览 / 个人画像 / 投递记录（P1）/ 设置。
- 侧边栏 A 壳：页面识别、上下文步骤流、紧凑卡片、预览模式。
- 设计 token：`#f6f8f6 / #176b4b / #d8f06b / #101f1a`、Inter + PingFang SC。
- 本地 API：`/health`、`/v1/system/capabilities`、`/v1/providers/presets`、`/v1/providers/test`。
- 本地加密资料库：创建/解锁/锁定/改口令/备份/清空。

### M1

- 简历导入：PDF（pdfjs-dist 本地按页提取）/ TXT；10 MB 限制；扫描件明确报错。
- 文档 hash + 按页 `SourceBlock`；加密写入资料库。
- `POST /v1/profile/parse`：
  - Mock 规则解析（无 key）；
  - Anthropic SDK structured outputs；
  - OpenAI-compatible JSON mode；
  - 引用二次校验 `text.slice(start,end) === quote`；
  - block_id 修复（模型可能返回 `id page=1`）；
  - 姓名兜底（首行 2–4 位中文姓名，排除“个人简历/求职简历”等）；
  - 候选上限 100。
- 事实确认 UI：按类别分组、勾选/全选、编辑值、原文高亮、置信度、来源标记。
- 画像汇总：姓名/学历/专业/学校/毕业年份/技能/电话/邮箱/身份证/住址/政治面貌 + 教育/经历/项目/意向/其他列表。
- 概览统计读取真实画像事实数。
- 设置页 Provider 真实连接测试。
- 错误文案：超时可读、API 未启动可读、真实模型失败不回退 mock。
- 测试：39 项（见上）。

### M1.5

- 解析改为异步任务：`POST` 202 + `GET` 轮询 + `POST` 取消；阶段 `preparing / calling_model / validating`。
- 任务执行器：150 秒硬超时、AbortSignal 取消、30 分钟 TTL、最多 20 个任务。
- 页面刷新恢复：`fitproof:profile-parse-job` + 自动恢复轮询；API 重启返回 404 时提示重试。
- 工作台进度卡：阶段、百分比、已用秒数、取消按钮。
- 侧边栏 per-tab 状态：`chrome.storage.session` 按 tabId 保存步骤与 JD 草稿，切换标签页恢复。
- 侧边栏轻量解锁：锁定态直接输入口令；未创建时引导打开工作台。
- 候选事实分组：按类别折叠/展开、全部折叠、关键词搜索（标签/值/原文）。
- 测试：47 项（见上）；新增 `jobs.test.ts`。真实异步任务与 Playwright 浏览器验收通过。

### M2

- 字节校招岗位采集：页面主世界抓包（fetch/XHR）+ DOM 卡片兜底。
- 自动翻页：下一页控件探测、等待新内容、最多 30 页 / 300 个岗位。
- 容错：翻页重试 2 次；401/验证码暂停；403/429/5xx 记录警告并跳过；连续 3 页空停止。
- 去重：按 `job_id` 合并，接口 JD/要求优先于 DOM 卡片文本。
- 采集范围：当前页面筛选条件（招聘项目 / 职位类别 / 工作地点等）；扩展不提供自己的筛选 UI。
- 重新采集：**先回到第 1 页**（点页码 1，缺失时连续点上一页，最多 30 次），再清空本地旧结果重采；整页跳转的断点恢复仍会合并本地岗位。
- 断点恢复：采集结果增量写入 `chrome.storage.local`，整页跳转后自动恢复。
- 进度/暂停/继续/取消：侧边栏实时轮询与操作按钮。
- **AI 语义推荐**：关键词 + 职能族 + 城市偏好先粗筛 30 个候选，再由模型结合画像与 JD 打 0–100 分，取 Top 10；模型失败自动回退关键词。
- 推荐隐私：只发送学历/专业/学校/毕业年份/教育/技能/经历/项目/意向/其他，不发送姓名、电话、邮箱、证件号、住址。
- 推荐可信度：画像没有技能/经历/项目/意向证据时不返回推荐；关键词回退时最低阈值 45。
- 展示字段：岗位名称 / 匹配度 / 地点 / 发布时间 / 投递截止时间；点击打开详情页。
- 数据分离：公开岗位明文；`RecommendationSet`（含 mode/warnings）写入加密资料库。
- 测试：75 项（见上）；Playwright fixture：24 个岗位 / 2 页 / AI 语义 Top 10（产品运营 88 分）通过；真实 PDF 60 条候选 / 49 秒通过。

### M3

- JD 反向解析：6–15 条要求，硬性/核心/优先/推断 + JD 原文引用。
- 四态证据匹配：已匹配 / 证据不足 / 待确认 / 不匹配；`matched` 必须有已确认事实，否则降级。
- 追问补证：对证据不足/待确认生成 1–6 个具体问题；回答加密写入 `match:evidence:<jobId>` 并重新匹配。
- 真实职位详情：捕获 `GET /api/v1/job/posts/<id>`，DOM 兜底。
- 无 key / 模型失败：规则兜底，`mode=heuristic`，UI 标注。
- 侧边栏「诊断」：要求卡片、四态徽章、JD 原文、证据、覆盖度、追问输入、重新诊断。
- 隐私：只发送学历/专业/学校/毕业年份/教育/技能/经历/项目/意向/其他，不发送联系方式。
- 测试：78 项（见上）；真实详情页 13 条要求 / 5 个追问 / 回答后重新匹配通过。

### M4

- 岗位简历 diff：基于已确认事实生成 before/after 定制表达，逐条带证据 ID。
- 开放题草稿：3 个常见问题（自我介绍/为什么申请/职业规划），可编辑、复制。
- 不虚构：只使用已确认事实；缺口单独列出，不写进简历；核心职责无经历不刷屏。
- HTML 预览：`preview.html` + A4 版式；「预览 / 打印 PDF」打开独立预览页。
- 浏览器打印 PDF：预览页「打印 / 保存 PDF」调用浏览器打印，不依赖服务端 PDF。
- 加密存储：材料写入 `material:<jobId>`；预览数据写 `chrome.storage.session`（随机 token）。
- 测试：81 项（见上）；真实详情页 9 条 diff / 3 个开放题 / 预览页正常。

### M5

- 表单扫描：原生 input/textarea/select/radio/checkbox；标签、必填、选项、当前值、稳定选择器。
- 字段映射：姓名/电话/邮箱/学历/学校/专业/毕业年份/政治面貌/技能/经历/项目/意向/开放题。
- 批准流程：逐字段可编辑、勾选批准；默认只批准高置信字段；审核/人工字段单独提示。
- 填写：原型 setter + input/change 事件，兼容 React 受控组件；radio/select 按选项点击；**从不点击提交**。
- 回读：逐字段比较计划值，标记已回读/失败/人工/未批准；支持复制报告。
- 自定义控件/iframe/文件上传：标记人工或警告，不伪装成已填写。
- 测试：117 项（见上）；真实登录态表单 E2E 进行中：字段标签已修复；自定义下拉（UD/Atsx/Ant）按页面实际选项匹配并点击；「添加/新增」动态区块会在侧边栏列出，点击后自动展开并重扫；日期控件仍标记人工。

---

## 5. 关键文件路径

### 5.1 根目录

| 路径 | 作用 |
|---|---|
| `package.json` | workspace 脚本；所有脚本用 `corepack pnpm` |
| `pnpm-workspace.yaml` | workspace 包 |
| `tsconfig.base.json` | 共享 TS 配置 |
| `README.md` | 运行说明、`.env` 配置、Provider 表 |
| `PROGRESS.md` | 本文件 |
| `FitProof_M5_extension.zip` | 最新扩展交付包 |
| `../FitProof_MVP_规格_v1.md` | 产品/MVP 规格（上一级目录） |
| `../FitProof_产品方案_v3.html` | 产品原型（上一级目录） |

### 5.2 扩展

| 路径 | 作用 |
|---|---|
| `apps/extension/public/manifest.json` | MV3 清单；side panel / options / content script / host permissions |
| `apps/extension/index.html` | 工作台入口 |
| `apps/extension/sidepanel.html` | 侧边栏入口（`sidepanel-entry.tsx`） |
| `apps/extension/src/App.tsx` | 工作台壳、导航、全局状态、Vault/Provider 初始化 |
| `apps/extension/src/SidePanelView.tsx` | 侧边栏 A 壳：页面识别、步骤流、采集/诊断/材料/网申预览 |
| `apps/extension/src/pages/ProfilePage.tsx` | M1 主界面：资料库、导入、候选确认、画像 |
| `apps/extension/src/pages/OverviewPage.tsx` | 概览：资产/事实/记录/资料库状态 |
| `apps/extension/src/pages/SettingsPage.tsx` | 本地 API、Provider、隐私、已适配站点 |
| `apps/extension/src/pages/RecordsPage.tsx` | 投递记录 P1 占位 |
| `apps/extension/src/lib/api.ts` | 本地 API 客户端；任务提交/轮询/取消、15 秒超时、错误体解析 |
| `apps/extension/src/lib/sidepanel-state.ts` | 侧边栏 per-tab 状态（`chrome.storage.session` + localStorage 回退） |
| `apps/extension/src/lib/profile.ts` | 资料库读写、候选确认、画像保存 |
| `apps/extension/src/lib/profile-summary.ts` | 纯函数画像聚合（可单测，不依赖 vault） |
| `apps/extension/src/lib/pdf.ts` | PDF/TXT/图片提取、扫描页 OCR、hash、文档元数据 |
| `apps/extension/src/lib/ocr.ts` | 本地 tesseract.js worker：中文/英文 OCR、进度回调 |
| `apps/extension/public/ocr/*` | tesseract worker/core/language 本地资源（约 36MB） |
| `apps/extension/src/lib/page-context.ts` | 页面类型/adapter 判定 |
| `apps/extension/src/lib/bytedance.ts` | 字节校招适配层：API 结构兼容、DOM 卡片解析、翻页控件 |
| `apps/extension/src/lib/job-store.ts` | 公开岗位存储 + 加密推荐结果读写 |
| `apps/extension/src/lib/analysis-store.ts` | 加密诊断报告 + 追问回答读写 |
| `apps/extension/src/lib/material-store.ts` | 加密材料 + 预览会话存储 |
| `apps/extension/src/lib/structured-profile.ts` | 结构化画像加密存储（`profile:structure`） |
| `apps/extension/src/lib/form-understand.ts` | 模型字段识别结果合并：本地标签优先、强分区保留 |
| `apps/extension/src/lib/form-sources.ts` | 画像/结构化经历/事实/材料 → 带 source_id 的候选值 |
| `apps/extension/src/lib/form-match.ts` | 带来源匹配结果合并：只补空值/人工字段 |
| `apps/extension/src/lib/vision.ts` | 视觉兜底客户端：图片压缩到 1600px/JPEG 并调用 API |
| `apps/extension/src/pages/ResumePreview.tsx` | A4 简历预览 + 浏览器打印 |
| `apps/extension/preview.html` | 预览页入口 |
| `apps/extension/src/lib/chrome.ts` | active tab、页面探测、打开工作台/侧边栏 |
| `apps/extension/src/lib/vault.ts` | `EncryptedVault` 单例 |
| `apps/extension/src/content/index.ts` | 采集状态机、抓包消息、自动翻页、断点恢复；表单扫描/填写/回读 |
| `apps/extension/src/page-hook.ts` | 主世界 fetch/XHR 抓包（只读响应） |
| `apps/extension/src/background/index.ts` | side panel 行为、消息 |
| `apps/extension/src/components/ui.tsx` | Icon/Logo/Card/StatusPill/ProgressBar 等 |
| `apps/extension/src/styles/tokens.css` | 设计 token |
| `apps/extension/src/styles/app.css` | 工作台样式 |
| `apps/extension/src/styles/sidepanel.css` | 侧边栏 A 样式 |
| `apps/extension/scripts/build-extension.mjs` | Vite 后 esbuild background/content + manifest |
| `apps/extension/scripts/generate-icons.mjs` | 生成扩展图标 |

### 5.3 本地 API

| 路径 | 作用 |
|---|---|
| `apps/api/src/index.ts` | Fastify 入口；health/capabilities/providers/profile 路由；异步任务路由；`.env` 加载 |
| `apps/api/src/jobs.ts` | 解析任务存储与执行器：阶段、进度、取消、150 秒超时、TTL |
| `apps/api/src/profile.ts` | 简历解析：mock / Anthropic / OpenAI-compatible；引用校验、block_id 修复、姓名兜底、AbortSignal |
| `apps/api/src/recommend.ts` | AI 语义推荐：粗筛 30 候选、模型打分、关键词回退 |
| `apps/api/src/jd.ts` | JD 反向解析 + 四态证据匹配 + 追问；规则兜底 |
| `apps/api/src/material.ts` | 岗位简历 diff + 开放题 + 定制简历；规则兜底 |
| `apps/api/src/structure.ts` | 结构化画像：已确认事实 → 教育/实习/工作/项目/作品；模型 + 规则兜底 |
| `apps/api/src/understand.ts` | 通用表单字段语义识别：只接收字段描述，返回标签/kind/分区 |
| `apps/api/src/match.ts` | 带来源字段匹配：模型只从候选资料选值，服务端校验来源/选项 |
| `apps/api/src/vision-ocr.ts` | 视觉 OCR 兜底：单页图片 → 模型逐字转录 |
| `apps/api/src/provider-test.ts` | Provider 真实连接测试（models / 降级 ping） |
| `apps/api/src/providers.ts` | Provider 预设（DeepSeek/OpenAI/Anthropic/OpenRouter/custom） |
| `apps/api/src/index.test.ts` | API 路由/异步任务/Provider 测试 |
| `apps/api/src/jobs.test.ts` | 任务存储、取消、执行器测试 |
| `apps/api/src/recommend.test.ts` | AI 推荐：模型排序、未知 id 丢弃、无 key 回退、画像不足 |
| `apps/api/src/jd.test.ts` | JD 诊断：要求/四态/追问、无证据降级、无 key 兜底 |
| `apps/api/src/material.test.ts` | 材料生成：diff/开放题/gaps、未知证据过滤、无 key 兜底 |
| `apps/api/src/profile.anthropic.test.ts` | 本地 mock Anthropic Messages 集成测试 |
| `apps/api/scripts/smoke-anthropic.ts` | 合成简历 smoke |
| `apps/api/scripts/smoke-structure.ts` | 结构化画像 smoke（合成事实，只输出字段名/数量） |
| `apps/api/scripts/smoke-understand.ts` | 通用表单识别 smoke（合成字段描述，只输出标签/分区） |
| `apps/api/scripts/smoke-match.ts` | 带来源字段匹配 smoke（合成字段/来源，只输出匹配与来源） |
| `apps/api/scripts/smoke-optimize.ts` | 按 JD 优化主观字段 smoke（合成实习描述 + JD） |
| `apps/extension/scripts/diagnose-date-picker.js` | 日期控件 DOM 诊断（只读/日历 popup/单元格结构） |
| `apps/api/scripts/smoke-real-resume.ts` | 真实文本 smoke（只输出数量/类别，不输出 PII） |
| `apps/api/.env.example` | `.env` 模板（`FITPROOF_*`） |
| `apps/api/.env` | 本地私密配置；**gitignored，不在仓库** |

### 5.4 共享包

| 路径 | 作用 |
|---|---|
| `packages/contracts/src/index.ts` | zod schema/类型：Provider、Profile parse、FactCandidate、SourceBlock、四态 |
| `packages/domain/src/index.ts` | 四态标签、评分、日期、quote 定位/校验、分组 |
| `packages/domain/src/jobs.ts` | 岗位硬过滤、关键词打分、排序、去重 |
| `packages/domain/src/forms.ts` | 网申字段映射、选项匹配、填充项、统计 |
| `packages/local-store/src/crypto.ts` | PBKDF2 + AES-GCM |
| `packages/local-store/src/vault.ts` | Dexie 加密库；`listByPrefix`、备份/恢复、改口令、清空 |
| `packages/*/src/*.test.ts` | 单元测试 |

### 5.5 文档

| 路径 | 作用 |
|---|---|
| `docs/M0_REPORT.md` | M0 验收报告 + 截图 |
| `docs/M1_REPORT.md` | M1 验收报告 + 真实简历/Anthropic 结果 |
| `docs/M1_5_REPORT.md` | M1.5 验收报告：异步任务契约、取消/恢复、浏览器验证 |
| `docs/M2_REPORT.md` | M2 验收报告：采集架构、推荐算法、fixture 验证 |
| `docs/M3_REPORT.md` | M3 验收报告：JD 契约、四态定义、追问闭环、真实详情验证 |
| `docs/M4_REPORT.md` | M4 验收报告：材料契约、diff/开放题、HTML 预览与打印 |
| `docs/M5_REPORT.md` | M5 验收报告：表单扫描/映射/批准填写/回读、手工验收步骤 |
| `docs/assets/*.png` | 合成数据截图（M0/M1/M1.5/M2） |
| `FitProof_M5_extension.zip` | 最新构建包（M5） |

> 工作目录中的**真实简历 PDF 含 PII**：不要提交、不要复制进仓库、不要截图进报告；测试脚本只输出数量/类别，不输出原文。

---

## 6. 运行与验证

```bash
cd D:\飞扬\fitproof-mvp
corepack pnpm install
corepack pnpm check
```

启动 API：

```bash
corepack pnpm --filter @fitproof/api dev
```

构建扩展：

```bash
corepack pnpm build
```

在 `chrome://extensions` 加载 `apps/extension/dist`。

### 6.1 `.env` 配置

文件：`apps/api/.env`（从 `.env.example` 复制；不要提交）

```dotenv
FITPROOF_PROVIDER=anthropic
FITPROOF_API_KEY=你的 key
FITPROOF_BASE_URL=https://api.360.cn
FITPROOF_MODEL=deepseek/deepseek-v4.1-flash
```

- `FITPROOF_MODEL` **不要带 `[1M]`**；`[1M]` 是 Claude Code 的模型别名标记。
- Claude Code 自身的 `ANTHROPIC_*` 配置放 `C:\Users\<你>\.claude\settings.json` 或项目的 `.claude/settings.local.json`，与 FitProof 的 `FITPROOF_*` **不是同一套**。
- 未配置 key 时自动走 mock（`degraded: true`）。

### 6.2 Smoke

```bash
# 合成简历
corepack pnpm --filter @fitproof/api smoke:anthropic

# 真实文本（只输出数量/类别）
corepack pnpm --filter @fitproof/api exec tsx scripts/smoke-real-resume.ts <path-to-resume.txt>
```

### 6.3 设计预览

侧边栏页面支持：

```text
sidepanel.html?preview=job_list
sidepanel.html?preview=job_detail
sidepanel.html?preview=application_form
sidepanel.html?preview=unknown
```

用于不打开真实招聘页时审阅 A 壳。

---

## 7. 未完成 TODO

### 7.1 M1.5（已完成）

- ✅ **解析改为异步任务 + 轮询**：`POST` 202 + jobId；`GET` 进度/结果；`POST` 取消；150 秒硬超时；刷新恢复。
- ✅ **侧边栏 per-tab 状态**：按 tabId 保存步骤与 JD 草稿，切换标签页恢复。
- ✅ **侧边栏资料库解锁**：锁定态直接输入口令；未创建时引导打开工作台。
- ✅ **候选事实分组**：类别折叠/展开、全部折叠、关键词搜索。

剩余（不阻塞 M2）：

- 真实站点 adapter 接口与接口/DOM 回退：随 M2 字节校招采集一起做。
- Provider 配置 UI 与 `.env` 打通：M3 本地加密配置。
- 事实版本/冲突历史、多文档：M3。
- 15 分钟自动锁定定时器：M3。
- 测试集/基准（20 JD × 10 简历、四态人工抽检）：M3 前补。

### 7.2 M2（已完成）

- ✅ 字节校招岗位采集：接口捕获为主、DOM 兜底、自动翻页、上限 300、重试/暂停/取消、断点恢复、去重。
- ✅ Top 10 推荐：0–100 分、硬过滤、同分按发布时间降序、使用已确认画像。
- ✅ 侧边栏：真实采集进度、推荐列表、点击打开详情、per-tab 状态。
- ✅ 验收：fixture 24 个岗位 / 2 页 / 无重复 / Top 10；真实站点需用户登录后复验。

剩余（M3 前可补）：

- 真实站点复验：记录 DOM/接口选择器与失败兜底。
- 大列表采集性能：300 条岗位的侧边栏渲染可加虚拟列表。
- 断点恢复的跨浏览器重启验证。

### 7.3 M3–M5（已完成）/ P1

- ✅ M3：JD 反向解析（硬性/核心/优先/推断 + 原文）、四态匹配、追问补证。
- ✅ M4：岗位简历 diff、开放题草稿、HTML 预览 + 浏览器打印 PDF。
- ✅ M5：表单扫描、字段映射、批准、填写、回读、报告；不自动提交。
- P1：投递记录、状态跟踪、复盘。

---

## 8. 已知的坑 / 注意事项

### 8.1 Windows / 工具链

- 文件名大小写不敏感：不要同时创建 `SidePanel.tsx` 和 `sidepanel.tsx`；当前使用 `SidePanelView.tsx` + `sidepanel-entry.tsx`。
- `pnpm` 未全局安装；统一用 `corepack pnpm ...`。`corepack enable` 可能 EPERM，不要依赖全局 shim。
- API 端口 `4318` 常有残留进程；`TaskStop` 可能只杀 shell，需 `netstat -ano | grep :4318` + `taskkill //F //PID <pid>`。
- 测试与 `.env` 隔离：`apps/api/src/index.ts` 在 `VITEST` / `NODE_ENV=test` 时跳过 `loadEnvFile`；否则测试会调用真实 Provider。
- `profile.anthropic.test.ts` 用本地 mock HTTP server 设置环境变量；不要让它访问真实 360 网关。
- API 测试里 `process.env.FITPROOF_PROVIDER = "mock"` 在 `beforeAll` 设置，避免 env 泄漏。

### 8.2 模型 / Provider

- API 包使用 **zod 4**（Anthropic `zodOutputFormat` 需要）；contracts/local-store 仍是 **zod 3.25**。不要随意统一升级，先跑 typecheck。
- `@anthropic-ai/sdk` 版本 **1.19.0**；`client.messages.parse` + `zodOutputFormat` 已验证。
- 360 网关是 Anthropic 兼容协议；当前模型 `deepseek/deepseek-v4.1-flash`，不要带 `[1M]`。
- 设置页 API Key 留空 → 使用 `.env`；填了 key → 使用填写的 key + 当前 provider/base/model。如果填 360 key 却选 Anthropic 官方 base，会 401。
- `ANTHROPIC_AUTH_TOKEN`（Claude Code）与 `FITPROOF_API_KEY`（FitProof）不是同一套；前者是 Claude Code 路由配置。
- 真实模型 30–90 秒；任务硬超时 360 秒，客户端单次 HTTP 15 秒，轮询间隔 1 秒。`Failed to fetch` 先检查本地 API 是否在运行。
- 真实简历可能输出 60+ 条候选（约 14k output tokens）；`max_tokens` 已提高到 32k，prompt 限制 60 条，避免截断。若看到 `ANTHROPIC_MAX_TOKENS`，是模型输出超限，可重试或减少简历内容。
- 网关偶发返回不可解析 JSON 时会自动重试 1 次；仍失败返回 `ANTHROPIC_EMPTY_OUTPUT`，不会回退 mock。
- 任务在 API 内存中：API 重启后旧 jobId 返回 404；UI 会清掉 `fitproof:profile-parse-job` 并提示重新解析。
- 取消会 abort 底层 Anthropic / OpenAI-compatible 请求；已完成任务再次取消保持原状态（幂等）。
- React StrictMode 会双执行 effect；轮询用 `runTokenRef` 令牌防止重复循环。
- `jobs.ts` 里读取状态必须走 `currentStatus(job)`，否则 TypeScript 会把 `job.status` 收窄成赋值时的字面量并误报不可比较。
- 真实模型失败时不会回退 mock；会返回 `ANTHROPIC_ERROR:*` / `PROVIDER_TIMEOUT` + 空候选。UI 会显示“模型解析失败”，不是“本地规则”。

### 8.3 简历 / PDF / PII

- PDF 使用 `pdfjs-dist` 本地提取；worker 约 1.2 MB。扫描件/无文本 PDF 会按页渲染成 canvas 后用本地 tesseract.js OCR；图片（PNG/JPG/WEBP/BMP）直接 OCR。
- OCR 资源在 `apps/extension/public/ocr`（worker/core + `chi_sim`/`eng` traineddata，约 36MB），构建后随扩展打包；manifest 需要 `wasm-unsafe-eval` CSP，且 `workerBlobURL:false` 以避免 MV3 blob worker 限制。
- OCR 结果仍是文本块，事实确认阶段必须人工核对；低质量图片/表格可能识别错。
- 本地 OCR 失败/无文字时，导入页可勾选“模型视觉兜底”；图片会发送给配置的模型（含简历 PII），可随时关闭。
- 真实简历 PDF 含 PII：不要提交、不要复制进仓库、不要截图进报告；smoke 只输出数量/类别。
- 当前 prompt **允许抽取姓名、电话、邮箱、身份证号、住址、政治面貌等简历字段**（用户明确要求“简历上出现的就是公开信息”）；只抽原文，不推断。
- 模型可能把 block_id 写成 `id page=1`；`resolveBlock` 会修复；新增 prompt 规则要求只填 id 属性。
- 模型可能不给姓名；`ensureNameCandidate` 从首行 2–4 位中文姓名兜底；排除“个人简历/求职简历”等。
- 候选上限 100；真实简历可能 70+ 条，UI 列表很长，M2/M3 需实体分组/折叠。

### 8.4 加密资料库

- `EncryptedVault` 的 Dexie 事务里不能 `await` Web Crypto；先算好密文再写事务。
- `clear()` 清空表而非删除数据库；`clearProfile()` 对 `vault.delete` 的 LOCKED 做了 catch。
- 所有记录绑定 AAD（`record:<id>`）；改 id/密文会解密失败。
- `listByPrefix` 在解锁后可用的前提下过滤；不要在锁定时调用。
- 备份导出/导入是密文 JSON；仍需要口令。
- 自动锁定 15 分钟目前是设计值，**未实现定时器**；M3 补。

### 8.5 侧边栏 / 权限

- content script 只声明 `https://jobs.bytedance.com/*`；`host_permissions` 也包含该域（主世界 hook 注入需要）；通用页面用 `activeTab` + `scripting` 注入。
- 侧边栏 per-tab 状态用 `chrome.storage.session`（内存，浏览器重启清空）；不可用时回退 localStorage。预览模式（`?preview=`）不写入。
- 侧边栏是独立文档，vault 密钥不跨文档共享；工作台已解锁时侧边栏仍显示锁定，需再输入一次口令（或后续做跨上下文解锁）。
- 侧边栏作为普通标签打开时，`getActiveTab` 会跳过扩展页并回退到最近访问的普通标签页；真实 side panel 不受影响。设计预览用 `?preview=`。

### 8.7 采集 / 推荐

- 主世界 hook 只能在采集开始时注入；注入前的请求不会被捕获，首屏靠 DOM 兜底。
- DOM 卡片的 `requirements` 是整张卡文本；`dedupeJobs` 会优先用接口的 JD/要求，避免接口信息被卡片文本覆盖。
- `duplicates` 统计的是“出现过的重复 `job_id` 数量”，不是观测次数。
- 翻页控件选择器在真实站点改版后可能失效；集中在 `apps/extension/src/lib/bytedance.ts` 的 `NEXT_SELECTORS`。
- 真实列表是客户端渲染的：采集启动前最多等 8 秒；首屏 API 由 `document_start` 的主世界 hook 捕获并用于补全发布时间/完整 JD。
- 真实 DOM 卡片标题必须用 `.positionItem-title-text`，不能直接取整张卡片 `textContent`（会超过 60 字被丢弃，导致“当前页 0 条”）。
- 采集从**当前页**开始；点「重新采集」会先回到第 1 页（页码 1 或连续上一页，最多 30 次）。
- 401/验证码会暂停采集；恢复后继续，不会自动登录。
- 岗位公开数据写 `chrome.storage.local`（约 10MB 配额）；300 条 × 8k 字符接近上限，超限需清理。
- 推荐结果写加密资料库；侧边栏需单独解锁后才能生成/读取。
- **AI 语义推荐**：只把粗筛后的 30 个候选发给模型（描述截断 400 字、要求 250 字），约 10–60 秒；API 超时 150 秒、客户端 180 秒。
- 模型失败/超时自动回退关键词，并在 UI 显示「AI 语义排序失败，已回退关键词」；`RecommendationSet.mode` 记录 `ai` / `keyword`。
- 推荐请求**不包含**姓名、电话、邮箱、证件号、住址；只发送学历/专业/学校/毕业年份/教育/技能/经历/项目/意向/其他。

### 8.8 JD 诊断 / 四态

- JD 要求必须带原文引用；服务端校验 `sourceQuote` 是否为 JD 子串，失败记录 `QUOTE_NOT_FOUND` 并回退为要求文本。
- `matched` 必须引用已确认事实；未知 `evidence_ids` 会被丢弃并降级为 `insufficient`（`MATCHED_WITHOUT_EVIDENCE`）。
- 只把 `category != "basic"` 的事实发给模型，避免联系方式进入诊断请求。
- 追问回答以 `answer-N` 作为证据 ID 回传；写入 `match:evidence:<jobId>`，加密存储。
- 否定回答（「没有」「不会」「没做过」）由服务端强制标记为 `not_matched`，不作为正向证据、不计入覆盖度；对应追问消失。
- 模型失败/无 key 会回退规则匹配（`mode=heuristic`），UI 会标注「AI 不可用，已用规则兜底」。
- 诊断约 10–60 秒；API 超时 150 秒、客户端 180 秒。

### 8.9 材料 / 预览

- 材料请求只发送非 `basic` 事实；姓名/电话/邮箱由客户端从本地画像补进预览，模型不接触联系方式。
- `gaps` 只保留硬性/优先条件，以及有部分证据的核心要求；核心职责 `not_matched` 不提示，避免刷屏。
- 预览数据写 `chrome.storage.session` 的随机 token；浏览器重启/清空后 token 失效，重新生成即可。
- 打印使用浏览器 `window.print()`，不生成服务端 PDF；打印样式在 `styles/preview.css` 的 `@page` / `@media print`。
- API 包使用 zod 4，contracts 使用 zod 3；structured outputs 的嵌套 schema 必须在 API 包内用 zod 4 重新声明（参考 `material.ts` 的 `tailoredResumeDraftSchema`）。

### 8.10 表单填写 / 回读

- React 受控输入必须用原型 setter + `input`/`change` 事件，直接赋值不会更新 React state。
- 自定义下拉（Atsx/Ant select）、富文本、文件上传统一标记「人工」，不伪装成已填写。
- iframe 内表单只能扫描当前文档，会给出警告；跨域 iframe 无法访问。
- 日期字段需要完整 `YYYY-MM-DD`；只有年份时标记审核，不硬写。
- select/radio 选项没有完全匹配值时标记审核，避免写入页面不接受的值。
- 扫描/填写/回读的代码集中在 `content/index.ts` 的 `scanForm` / `fillForm` / `readBackForm`；站点改版时优先检查标签与选择器。
- 字段名优先取 Formily 的 `data-form-field-i18n-name`（真实页面为 `.ud-formily-item` + `data-form-field-id/name/i18n-name`），其次 `.ud-formily-item-label` / `.atsx-form-item-label` 内的标签文本，**不能用 placeholder**；找不到时回退 `未命名字段（fieldId/name）`。已验证「内推码 / 姓名 / 手机号码 / 邮箱」不会被「请输入…」覆盖。
- 一个 Formily item 可能包含多个原生 input（区号下拉 + 手机号、开始/结束日期），扫描按 item 去重，优先保留带 `data-form-field-id` 的输入框；内部搜索框不再单独成为字段。
- 自定义下拉（UD Select / Atsx Select / Ant Select）：扫描识别为 `select` + `control=custom`，selector 指向 Formily item 根节点；填写时点击触发元素、等待弹层、按页面实际选项文本匹配并点击，回读 item 内文本验证。选项匹配失败会明确标记失败/人工，不伪装成功。
- 动态区块：扫描识别「添加 / 新增 / Add」按钮，返回 `add_actions`；侧边栏列出按钮，点击后由 content script 点站点按钮、等待渲染并重新扫描，再重建填写计划（不会自动提交）。
- 日期控件（起止时间）仍标记人工；当前画像只有毕业年份，没有结构化起止日期，不硬写。
- 标签兜底顺序：Formily i18n 名称 → `label[for]` / `aria-*` → item 标签 → 包裹 label → 前置 label → **placeholder 去提示词**；仍失败时用最近区块标题补上下文，并输出诊断 warning。
- 映射兜底：固定规则不命中时，用已确认事实的 `label` 做模糊匹配（字段「学院」匹配事实「所在学院」），状态为「待确认」，不直接自动填写。
- 通用站点：先本地提取字段描述（标签候选/附近文本/分区提示/选项，**不含填写值**），模型只做字段命名与分区；本地明确标签优先，字节强分区不被模型重建；模型失败回退本地规则。
- 带来源匹配：模型只从画像/结构化经历/事实/材料候选值里选，value 必须可追溯；下拉校验页面选项，文件/复选不自动匹配；本地已有值不覆盖，只补空值/人工字段。
- AI 优化边界：只优化主观描述/开放题；姓名/学校/公司/职位/日期等事实字段逐字；优化值必须引用来源，且不能出现来源外的数字；结果一律「审核」并标记 AI 优化，用户手改字段不被覆盖。
- 单选/复选组的字段名取 item 问题文本，不取第一个选项的 label；无 `name` 的 checkbox（如「没有实习经历」「隐私政策」）也会扫描，但映射为人工。
- **从不查找或点击提交按钮**；提交动作始终由本人完成。
- 「开始网申」不要拼 URL：真实投递页是 `/resume/<jobId>/apply`，且由站内「投递」按钮在登录/投递限制检查后生成；扩展应点击 `button.apply-block-applyBtn`，让站点走自己的流程。
- `chrome.sidePanel.setPanelBehavior` + `action.onClicked` 已配置；真实点击扩展图标的侧栏打开未做自动化截图。
- 不申请 `<all_urls>`；不自动提交；不绕过登录/验证码。

### 8.6 构建 / 路径

- Vite 多入口：`index.html`、`sidepanel.html`；background/content 由 esbuild 打包；manifest 在 `public/`。
- 根 `typecheck` 会先构建 `contracts/domain/local-store`，再 typecheck；直接 `pnpm -r typecheck` 可能找不到 dist 类型。
- `pdf.worker.min-*.mjs` 由 Vite 输出；MV3 本地 worker 可加载。
- 扩展 ID 为本地加载生成，非固定；换机器/重载可能变化。
- 交付 ZIP 在 `FitProof_M5_extension.zip`；加载解压目录或 dist 均可。
- `page-hook.js` 由 `scripts/build-extension.mjs` 单独打包；新增 content script 依赖时不要漏掉这步。

---

## 9. 接手第一步

1. 读本文、`docs/M5_REPORT.md`、`docs/M4_REPORT.md`、`docs/M3_REPORT.md`、`../FitProof_MVP_规格_v1.md`。
2. `corepack pnpm install && corepack pnpm check`。
3. 启动 `corepack pnpm --filter @fitproof/api dev`；确认 `curl http://127.0.0.1:4318/health`。
4. 在 `chrome://extensions` 重新加载 `apps/extension/dist`。
5. 打开工作台 → 个人画像 → 创建/解锁资料库 → 导入简历 → 提取并解析 → 确认事实 → 生成画像。
6. 设置页 → 测试连接（Key 留空时使用 `.env`）→ 应显示真实连接成功。
7. 工作台 → 个人画像 → 导入简历 → 提取并解析：确认进度卡出现阶段/取消按钮，完成后显示候选；刷新页面后应自动恢复轮询。
8. 侧边栏 → 确认锁定态可输入口令解锁；切换标签页后步骤与 JD 草稿应恢复。
9. 打开字节校招岗位列表 → 侧边栏「采集」→ 自动翻页 → 「推荐」查看 Top 10。
10. 从 **P1：投递记录 + 状态跟踪 + 复盘** 开始；契约见 `packages/contracts` 与第 7.3 节。

---

## 10. 最近变更

- 2026-12-13（视觉 OCR 兜底）：新增 `POST /v1/vision/ocr`。本地 OCR 无文字或失败时，导入页可勾选“本地 OCR 失败时使用模型视觉识别”，把单页图片压到 1600px/JPEG 后交给配置的视觉模型逐字转录；实测当前 360 网关可识别英文图片并返回逐字文本。图片含简历 PII，导入页开关可关闭。

- 2026-12-13（本地 OCR）：简历导入支持 PNG/JPG/WEBP/BMP 与扫描件 PDF。tesseract.js 的 worker/core（SIMD/LSTM）与 `chi_sim` + `eng` 语言包全部本地打包到 `public/ocr`，manifest 增加 `wasm-unsafe-eval`；扫描 PDF 无文本层时按页渲染成 canvas 后 OCR，图片直接 OCR，结果进入现有事实/画像流程。浏览器 worker 实测识别 `HELLO FITPROOF 2026` 成功；OCR 文本会在事实确认阶段供人工核对。

- 2026-12-13（日期控件）：`buildSelector` 深度提高到 10 层，降低重复 item 选错卡片的概率；日期写入支持只读输入临时解除 readOnly、`YYYY-MM` 失败后重试 `YYYY-MM-01 / 月末`、单一范围输入整体写入；新增 `diagnose-date-picker.js`（点击展开日历并输出 popup/日期单元格结构，不含输入值）。

- 2026-12-13（模型匹配整体失败）：模型优化描述时返回超过 10 个 `source_ids`，Zod 校验直接拒绝整个响应，导致“未做额外匹配”。修复：模型输出 schema 放宽（source_ids 最多 50、matches 最多 300、reason/value 放宽），服务端再截断到契约范围（source_ids≤30、value≤4000），避免单个数组超长丢掉全部匹配。

- 2026-12-13（学历/起止时间填写）：扩大自定义下拉选项探测（select/popup/menu/item 等）；日期控件即使只读也会临时解除 readOnly 写入开始/结束并派发 Enter/blur，回读按两个输入值比对；失败时明确提示“只读日期控件/回读不一致”，不伪装成功。

- 2026-12-13（侧边栏扫描按钮消失）：未解锁资料库时扫描会先把 `formScan` 写入状态，导致“扫描”按钮条件 `!formScan` 不成立、但 `formPlan` 未生成，按钮消失。修复：无画像/未解锁时不写入 `formScan`，并改为「没有填写计划」时始终显示扫描按钮，解锁后可直接重扫。

- 2026-12-13（按 JD 优化主观字段）：`/v1/form/match` 增加 `optimize` + `job`。主观描述（职责/经历/项目/科研/开放题）可按 JD 改写，事实字段仍逐字；服务端拒绝事实字段优化、无来源、含来源外数字的改写；优化结果 `status=review` 并标记 `optimized`。侧边栏默认开启「按 JD 优化主观描述」，用户手动编辑的字段不会被覆盖。真实模型 smoke：实习描述按 JD 优化，公司名逐字，3 秒。测试 117 项通过。

- 2026-12-13（实习经历/空分区）：扫描保留没有字段的分区并提示「未扫描到字段；请确认已展开后重新扫描」；侧边栏新增「复制扫描诊断」（只复制分区/字段标签/类型，不含填写值）。新增 fixture：勾选「没有实习经历」后取消，仍能扫描公司名称/职位名称/起止时间/描述。测试 117 项通过。

- 2026-12-13（带来源的字段匹配）：新增 `POST /v1/form/match`。侧边栏把画像、结构化经历、已确认事实、材料草稿整理成带 `source_id` 的候选值（不含姓名/电话/邮箱/证件号），对仍未填/人工字段让模型**只能选值、不能改写**；服务端校验 source 存在、value 可追溯、下拉选项/文件类型，校验失败直接丢弃。真实模型 smoke：学院、起止时间、科研描述 2 秒匹配成功，均带来源。测试 117 项通过。

- 2026-12-13（修复「字段（人工）」根因）：`closestFormItem` 的 `[class*='formily-item']` 会先命中 `.ud-formily-item-control-content-component`，导致没有 `data-*` 的日期/下拉输入取不到 item 上的 `data-form-field-i18n-name`，回退成未命名，再被模型兜底写成「字段」。修复：item 选择器改为 `.ud-formily-item / [id^='formily-item-'] / [class~='formily-item']`；新增按 Formily 字段名映射中文名（start_end_time→起止时间、education_type→学历类型、degree→学历等）；模型合并拒绝裸「字段」。新增 happy-dom fixture 复现真实教育卡片结构（3 项测试），扩展共 28 项测试、全仓 109 项通过。

- 2026-12-13（通用表单识别）：新增 `POST /v1/form/understand` + content `fitproof:form-describe`。本地提取字段描述（标签候选、附近文本、分区提示、选项、必填；**不含填写值**，过滤邮箱/长数字并去掉 URL query），模型只返回字段中文名、kind 与分区；侧边栏在「字段未命名 / 无分区」时自动调用，也可手动「AI 识别字段」。本地明确标签优先；字节等强分区不被模型重建；模型失败回退本地规则。真实模型 smoke：3 个合成字段 1 秒，姓名/手机号码/学校名称与分区正确。测试 117 项通过。

- 2026-12-13（结构化画像 + 区块扫描）：新增 `POST /v1/profile/structure`，把已确认事实整理成教育（学校/学历/专业/学院/实验室/领域方向/导师/起止时间）与实习/工作/项目/作品条目，写入加密 `profile:structure`；工作台画像生成后自动整理，也可手动重跑。扫描返回新增 `sections: section → block → fields`，识别基本信息/教育/实习/工作/项目/作品区块、重复条目与「添加」按钮；侧边栏按区块分组展示，教育/经历每一段使用对应结构化条目映射（含起止时间、学院、导师、公司、岗位、描述）。已按真实 DOM（`applyFormModuleWrapper-*` 分区、`apply-form-array-card-*` 重复卡片、数组字段 `education_list / internship_list / career_list / project_list / works_list`）精确识别；重复 item id 的 selector 已做唯一性处理，避免两段教育填到同一张卡片。仍无法识别名称的字段用「区块 · 第几段 · 字段序号」显示并给出诊断 warning。新增 `diagnose-form-sections.js` 用于真实页面区块结构诊断。真实模型 smoke：合成 2 段教育 + 实习 + 项目，4 秒，`mode=ai`、`degraded=false`。测试 117 项通过。

- 2026-12-12（未命名字段兜底 + 事实映射）：标签新增三层兜底：placeholder 去提示词（「请输入学校名称」→「学校名称」）、最近区块标题补上下文（「教育经历 · 未命名字段」）、`data-form-field-i18n-name` 仍为最高优先级；扫描结果若仍有未命名字段，会追加一条诊断 warning（字段 id/name/标签/item id），便于定位。映射新增已确认事实兜底：固定规则未覆盖的字段（学院/导师/实验室/绩点等）按事实标签模糊匹配，状态为「待确认」。domain 34 项 / extension 21 项测试通过。

- 2026-12-12（侧边栏画像误报）：工作台已生成画像，侧边栏仍提示「请先在工作台导入简历并生成画像」。根因是侧边栏是独立文档，vault 密钥不跨文档共享（扩展重载后需重新解锁），且旧代码把「未解锁」和「没有画像」混为一谈。修复：执行推荐/诊断/材料/扫描前通过 `resolveProfile()` 重新读取画像；侧边栏获得焦点/重新可见时刷新画像；错误文案区分「请先在侧边栏解锁资料库」与「资料库里还没有画像」。

- 2026-12-12（M5 自定义控件）：自定义下拉识别为 `select` + `control=custom`，selector 指向 Formily item；填写时点击触发元素、等待弹层、按页面实际选项文本匹配并点击，回读 item 内文本验证。新增 `add_actions`：识别「添加/新增」按钮，侧边栏可一键展开区块并重新扫描。domain 补充自定义下拉/日期映射测试，共 94 项通过；真实登录态待验证。
- 2026-12-12（修复）：网申表单字段全部显示「未命名字段」。根因是真实页面使用 Formily（`.ud-formily-item` + `data-form-field-i18n-name`），旧选择器只匹配 `.atsx-form-item`。修复：标签优先取 Formily i18n 名称，其次 `.ud-formily-item-label`；按 Formily item 去重内部搜索框（区号/城市/下拉），selector 优先 `data-form-field-id`；单选/复选组不再用选项 label 当字段名；无 `name` 的 checkbox 也纳入扫描。新增 `apps/extension/src/lib/form-label.ts` 与 5 项测试，domain 补充「个人证件/意向城市」映射测试。

- 2026-12-12（修复）：网申扫描把 placeholder「请输入…」当字段名。改为优先取 `.atsx-form-item-label` 内的 `label/span`，不再使用 placeholder；找不到时回退 `未命名字段（name）`。fixture 验证「内推码 / 姓名」标签正确。
- 2026-12-12（修复）：「开始网申」拼错 URL 导致 404。真实投递页是 `/resume/<jobId>/apply`，且必须由站内「投递」按钮触发（登录/投递限制检查）。改为 content script 点击 `button.apply-block-applyBtn`；`extractJobId` 兼容 `/resume/<jobId>/apply`。真实页验证：点击后跳到 `/campus/login?redirect_path=%2Fresume%2F<id>%2Fapply`（未登录），不再 404。
- 2026-12-12（M5）：网申表单扫描 + 字段映射 + 逐字段批准 + 原生填写 + 回读报告；自定义控件/iframe/文件上传标记人工；**从不点击提交**。domain 新增 6 项表单映射测试，共 87 项通过；浏览器端表单 E2E 需按 `docs/M5_REPORT.md` 手工步骤复验；新增 `docs/M5_REPORT.md`。
- 2026-12-11（M4）：新增 `POST /v1/material/generate`。基于已确认事实生成岗位简历 diff、3 个开放题、定制简历与缺口；独立 `preview.html` A4 预览，浏览器打印/另存 PDF；材料加密写入 `material:<jobId>`，预览用 `chrome.storage.session` token。真实详情页：9 条 diff / 3 个开放题 / 预览正常；测试 81 项通过；新增 `docs/M4_REPORT.md` 与截图。
- 2026-12-11（M3）：新增 `POST /v1/jd/analyze`。真实职位详情 API/DOM 提取 JD；模型输出 6–15 条要求（硬性/核心/优先/推断）+ 四态匹配 + 追问；追问回答加密写入 `match:evidence:<jobId>` 并可重新匹配；无 key/失败规则兜底。真实详情页：13 条要求 / 四态齐全 / 5 个追问 / 回答后重新匹配；测试 78 项通过；新增 `docs/M3_REPORT.md` 与截图。
- 2026-12-11（重新采集回到第 1 页）：新增 `goToFirstPage`，优先点 `li[title="1"]`，缺失时连续点 `li[title="上一页"]`（最多 30 次），等待列表/接口变化后再开始；真实页从第 3 页重采实测回到第 1 页（10 → 20 → … → 90 条）。
- 2026-12-11（真实站点采集修复）：「当前页 0 条 / 未找到下一页」根因是真实 DOM 卡片标题结构不同，旧逻辑把整张卡片文本当标题（>60 字被丢弃）。修复：使用 `data-id` + `.positionItem-title-text` / `.positionItem-subTitle` / `.positionItem-jobDesc`；`page-hook.js` 改为 `document_start` 主世界内容脚本，捕获首屏列表 API；启动前最多等 8 秒渲染；0 条时给出明确提示。真实公开页实测：0 秒 10 条、15 秒 80 条、翻页正常。
- 2026-12-11（AI 语义推荐）：新增 `POST /v1/jobs/recommend`。关键词 + 职能族 + 城市偏好粗筛 30 个候选，再由模型结合画像与 JD 打 0–100 分；Anthropic structured outputs / OpenAI JSON mode；失败自动回退关键词。侧边栏显示「AI 语义排序」，只发送非联系方式字段。E2E：24 岗位 → 产品运营 88 分、用户运营 80+，Top 10 全部上海产品/运营岗；测试 75 项通过。
- 2026-12-11（推荐准确度）：新增职能族（产品/运营/市场/数据/工程等）与城市偏好；不同职能族封顶 38、低于阈值 45 不展示；画像无技能/经历/项目/意向证据时不返回推荐。E2E fixture：产品运营 92 分、用户运营 55 分，市场/芯片/数据岗被过滤；测试 72 项通过。
- 2026-12-11（修复）：「重新采集」会沿用上一次结果。根因是 `startCollection` 为断点恢复预加载了 `chrome.storage.local` 的旧岗位，侧边栏也保留了旧 jobs。修复：显式重采传 `{ reset: true }`，清空本地岗位与推荐快照；整页跳转的自动恢复仍合并。E2E：首次 24 条 → 重采 24 条（不是 48），去重归零。
- 2026-12-11（修复）：真实 PDF 解析偶发 0 候选。根因是真实简历输出 65–72 条候选、约 14.5k output tokens，接近原 16k `max_tokens`，网关偶发截断/超时，`parsed_output` 为空。修复：`max_tokens` 32k、SDK 300s、任务 360s、prompt 限制 60 条、空输出重试 1 次、新增 `ANTHROPIC_MAX_TOKENS` 警告；真实 PDF 实测 60 条候选 / 49 秒 / 无警告，UI 正常显示。
- 2026-12-11（M2）：字节校招岗位自动采集（MAIN world 抓包 + DOM 兜底 + 自动翻页 + 重试/暂停/取消 + 断点恢复 + 去重）；Top 10 推荐（学历硬过滤 + 关键词打分 + 同分按发布时间降序）；推荐结果加密存储；`getActiveTab` 跳过扩展页；测试 69 项通过；Playwright fixture 24 岗位 / 2 页 / Top 10 通过；新增 `docs/M2_REPORT.md` 与截图。
- 2026-12-11（M1.5）：解析改为异步任务 + 轮询（202/jobId、GET 进度、取消、150 秒超时、刷新恢复）；新增 `apps/api/src/jobs.ts` 与任务契约；侧边栏 per-tab 状态与轻量解锁；候选事实类别折叠/搜索；测试 47 项通过；真实异步任务（2 条候选 / 约 6 秒）与 Playwright 浏览器验收通过；新增 `docs/M1_5_REPORT.md` 与截图。
- 2026-12-11（M1）：Anthropic 真实解析跑通（72 条候选 / 61 秒）；Provider 测试改真实连接；解析超时调整为 180/150/120 秒；block_id 修复、姓名兜底、画像聚合（学校/联系方式/教育/其他）完成；测试 39 项通过；M1 ZIP 更新。

---

## 11. 完整交接快照（2026-12-12）

> 这一节是给下一个接手者的“当前可运行代码 + 未完成事项 + 下一步计划”。  
> 原则：**不自动提交、不绕过登录/验证码、只使用已确认事实、联系方式不进入模型请求**。

### 11.1 已跑通的核心链路

#### M0：工程骨架

- pnpm workspace：`apps/extension`、`apps/api`、`packages/contracts`、`packages/domain`、`packages/local-store`。
- MV3：工作台（options）、侧边栏（side panel）、service worker、content script、图标。
- 本地 API：`/health`、`/v1/system/capabilities`、`/v1/providers/presets`、`/v1/providers/test`。
- 加密资料库：PBKDF2 + AES-GCM，创建/解锁/锁定/改口令/备份/清空。

关键文件：

```text
apps/extension/manifest.json
apps/extension/src/App.tsx
apps/extension/src/SidePanelView.tsx
apps/extension/src/pages/ProfilePage.tsx
apps/extension/src/pages/OverviewPage.tsx
apps/extension/src/pages/SettingsPage.tsx
apps/extension/src/pages/RecordsPage.tsx
apps/extension/src/components/ui.tsx
apps/extension/src/styles/tokens.css
apps/extension/src/styles/app.css
apps/extension/src/styles/sidepanel.css
packages/local-store/src/crypto.ts
packages/local-store/src/vault.ts
apps/api/src/index.ts
apps/api/src/providers.ts
apps/api/src/provider-test.ts
```

#### M1：简历导入 + 事实确认 + 画像

- PDF（pdfjs-dist 本地按页提取）/ TXT，10 MB 限制，扫描件明确报错。
- 文档 hash + 按页 source block，加密写入资料库。
- 异步解析任务 + 轮询（M1.5 完成）：
  - `POST /v1/profile/parse` → 202 + jobId；
  - `GET /v1/profile/parse/:jobId` → 状态/阶段/进度/结果；
  - `POST /v1/profile/parse/:jobId/cancel` → 取消并 abort 模型请求。
- Anthropic structured outputs / OpenAI-compatible JSON mode / mock 规则。
- 引用二次校验 `text.slice(start,end) === quote`；block_id 修复；姓名兜底。
- 事实确认 UI、画像汇总（姓名/学历/专业/学校/毕业年份/联系方式/技能/教育/经历/项目/意向/其他）。

关键文件：

```text
apps/api/src/profile.ts
apps/api/src/jobs.ts
apps/api/src/jobs.test.ts
apps/api/src/index.test.ts
apps/api/src/profile.anthropic.test.ts
apps/extension/src/lib/api.ts
apps/extension/src/lib/pdf.ts
apps/extension/src/lib/profile.ts
apps/extension/src/lib/profile-summary.ts
apps/extension/src/pages/ProfilePage.tsx
packages/contracts/src/index.ts
packages/domain/src/index.ts
```

#### M1.5：异步任务 + 侧边栏状态

- 任务阶段：`queued → preparing → calling_model → validating → succeeded | failed | cancelled`。
- 150→360 秒任务硬超时；SDK 300 秒；空输出重试 1 次；`ANTHROPIC_MAX_TOKENS` 警告。
- 页面刷新恢复：`fitproof:profile-parse-job`。
- 侧边栏 per-tab 状态：`chrome.storage.session` 的 `fitproof:sidepanel:tab:<tabId>`。
- 侧边栏轻量解锁；候选事实按类别折叠/搜索。

关键文件：

```text
apps/api/src/jobs.ts
apps/extension/src/lib/sidepanel-state.ts
apps/extension/src/pages/ProfilePage.tsx
```

#### M2：字节校招岗位采集 + AI 语义推荐

- 列表页：`POST /api/v1/search/job/posts`；真实 DOM：
  - `a[data-id="<jobId>"]`、`.positionItem-title-text`、`.positionItem-subTitle`、`.positionItem-jobDesc`。
- 主世界抓包：`page-hook.js` 在 `document_start` 注入，捕获首屏 + 翻页 API。
- 自动翻页：`li[title="下一页"]` 等；最多 30 页 / 300 岗位；重试/暂停/取消/断点恢复/去重。
- **重新采集先回到第 1 页**：`goToFirstPage`，点页码 1，缺失时连续点上一页（最多 30 次）。
- AI 语义推荐：
  - 关键词 + 职能族 + 城市偏好粗筛 30 个候选；
  - 模型结合画像与 JD 打 0–100 分；
  - Anthropic structured outputs / OpenAI JSON mode；
  - 失败回退关键词；不发送联系方式。
- 推荐结果写入加密资料库 `match:recommendations`。

关键文件：

```text
apps/extension/src/lib/bytedance.ts
apps/extension/src/page-hook.ts
apps/extension/src/content/index.ts
apps/extension/src/lib/job-store.ts
apps/extension/src/SidePanelView.tsx
packages/domain/src/jobs.ts
packages/domain/src/jobs.test.ts
apps/api/src/recommend.ts
apps/api/src/recommend.test.ts
apps/extension/manifest.json
```

#### M3：JD 反向解析 + 四态证据匹配 + 追问

- 职位详情：`GET /api/v1/job/posts/<id>`，DOM 兜底 `.job-title` / `.block-title`。
- `POST /v1/jd/analyze`：
  - 6–15 条要求，类型：硬性/核心/优先/推断；
  - 每条带 JD 原文引用；
  - 四态：已匹配/证据不足/待确认/不匹配；
  - `matched` 必须有已确认事实，否则降级；
  - 否定回答（没有/不会/没做过）强制 `not_matched`；
  - 1–6 个追问；
  - 无 key/失败规则兜底。
- 追问回答写入 `match:evidence:<jobId>`；诊断报告写入 `match:analysis:<jobId>`。
- 侧边栏「诊断」：要求卡片、四态徽章、JD 原文、证据、覆盖度、追问输入、重新诊断、清除追问回答。

关键文件：

```text
apps/api/src/jd.ts
apps/api/src/jd.test.ts
apps/extension/src/lib/analysis-store.ts
apps/extension/src/SidePanelView.tsx
apps/extension/src/content/index.ts
docs/M3_REPORT.md
```

#### M4：岗位简历 diff + 开放题 + HTML 预览/打印

- `POST /v1/material/generate`：
  - 基于已确认事实生成 before/after diff；
  - 3 个开放题草稿（自我介绍/为什么申请/职业规划）；
  - 定制简历结构（教育/实习/项目/技能/意向）；
  - 缺口列表（硬性/优先 + 有部分证据的核心要求）；
  - 不虚构，只使用事实。
- 材料写入 `material:<jobId>`；预览数据写 `chrome.storage.session` 的 `fitproof:preview:<token>`。
- `preview.html` + `ResumePreview.tsx`：A4 预览，浏览器打印/另存 PDF；工具栏打印时隐藏。
- 侧边栏「材料」：diff、开放题编辑/复制、预览/打印、重新生成。

关键文件：

```text
apps/api/src/material.ts
apps/api/src/material.test.ts
apps/extension/src/lib/material-store.ts
apps/extension/src/pages/ResumePreview.tsx
apps/extension/src/preview-entry.tsx
apps/extension/preview.html
apps/extension/src/styles/preview.css
docs/M4_REPORT.md
```

#### M5：网申表单扫描 + 字段映射 + 批准填写 + 回读

- `POST /v1/jd/analyze` / material 不涉及表单；表单逻辑在扩展本地：
  - `fitproof:form-scan`：扫描 input/textarea/select/radio/checkbox；
  - `fitproof:form-fill`：填写并回读；
  - `fitproof:form-readback`：重新回读；
  - `fitproof:open-apply`：点击页面真实「投递」按钮。
- 标签提取：
  - `label[for]` → `aria-labelledby` → `aria-label` → `.atsx-form-item-label` 内 `label/span` → 前置 label/span → `未命名字段（name）`；
  - **不再使用 placeholder 当字段名**。
- 字段映射（`packages/domain/src/forms.ts`）：
  - 姓名/手机/邮箱/学历/学校/专业/毕业年份/技能/教育/实习/项目/意向 → 可填；
  - 身份证/住址/政治面貌 → 审核；
  - 开放题 → M4 材料草稿，审核；
  - 自定义控件/文件/checkbox → 人工。
- 填写：原型 setter + `input/change`，兼容 React 受控组件；radio/select 按选项点击。
- 回读：逐字段比较计划值，标记已回读/失败/人工/未批准；复制报告。
- **从不查找或点击提交按钮**。
- 「开始网申」不拼 URL：点击 `button.apply-block-applyBtn`，由站点走登录/投递限制/创建投递，跳到 `/resume/<jobId>/apply`。
- `extractJobId` 兼容 `/position/<id>/...` 和 `/resume/<id>/apply`。

关键文件：

```text
apps/extension/src/content/index.ts（scanForm / fillForm / readBackForm / open-apply）
packages/domain/src/forms.ts
packages/domain/src/forms.test.ts
packages/contracts/src/index.ts（FormField / FormFillPlan / FormFillResult）
apps/extension/src/SidePanelView.tsx（application_form 步骤）
apps/extension/src/lib/page-context.ts
docs/M5_REPORT.md
```

### 11.2 当前验证矩阵

| 项 | 结果 |
|---|---|
| `corepack pnpm check` | **117 项测试通过** |
| local-store | 11 |
| domain | 34（岗位评分 + 表单映射 + 结构化经历映射 + 事实兜底） |
| extension | 32（含表单标签判定、模型结果合并、DOM fixture、来源匹配合并、优化覆盖） |
| API | 40（含结构化画像、通用表单识别、带来源字段匹配、视觉 OCR） |
| TypeScript / 构建 | 通过 |
| 真实 PDF 简历 | 60 条候选 / 49 秒 / 无警告 |
| 真实 M2 fixture | 24 岗位 / 2 页 / 去重 24 / AI Top 10（88/88/82） |
| 真实 M3 详情 | 13 条要求 / 四态齐全 / 覆盖 15% / 5 个追问 |
| 真实 M4 材料 | 9 条 diff / 3 个开放题 / 预览页正常 |
| M5 标签结构 | 真实页面确认为 Formily（`data-form-field-i18n-name` / `.ud-formily-item-label`），标签提取已修复 |
| 结构化画像 | 合成数据（2 段教育 + 实习 + 项目）真实模型 4 秒，`mode=ai`、`degraded=false`；学院/实验室/导师/起止时间均正确 |
| 通用表单识别 | 合成字段描述真实模型 1 秒，`mode=ai`；姓名/手机号码/学校名称与基本信息/教育经历分区正确 |
| 带来源匹配 | 合成字段（学院/起止时间/科研描述）真实模型 2 秒，匹配均带 `source_id`；不存在的值被服务端丢弃 |
| 按 JD 优化 | 合成实习描述真实模型 3 秒，`optimized=true`、`status=review`；公司名逐字、未被改写 |
| 本地 OCR | 浏览器内 tesseract worker/core/语言包实测识别 `HELLO FITPROOF 2026` 成功；图片与扫描 PDF 走同一 OCR 链路 |
| 视觉 OCR 兜底 | 当前 360 网关真实识别英文图片成功，返回逐字文本；本地 OCR 失败时自动切换 |
| M5 区块扫描 | 已实现 section→block→fields、重复条目/添加按钮识别；待真实页面诊断校准 |
| M5 自定义下拉 | 已实现按页面实际选项匹配并点击；待真实登录态验证各下拉 |
| M5 动态区块 | 已实现「添加/新增」按钮识别与展开后重扫；待真实登录态验证 |
| M5 开始网申 | 真实页点击后跳登录，`redirect_path=/resume/<id>/apply`，不再 404 |
| M5 浏览器表单 E2E | **进行中**：待真实登录态复扫/批准/填写/回读 |

### 11.3 未完成 TODO

#### P0（下一步必须做）

1. **M5 真实表单 E2E**
   - 登录字节校招，打开 `/resume/<jobId>/apply`；
   - 扫描全部字段，确认标签不是 placeholder；
   - 逐字段批准/编辑，填写，回读；
   - 确认扩展没有点击提交；
   - 记录真实 DOM 选择器，修正 `scanForm` 的标签/容器选择器。
2. **自定义控件**
   - 已支持：UD/Atsx/Ant 下拉（按实际选项文本匹配并点击）、「添加/新增」动态区块展开 + 重扫；
   - 待支持/验证：日期选择器、级联城市、富文本、文件上传；失败时必须标记人工/失败，不伪装成功。
3. **表单计划持久化**
   - 当前扫描/填写结果只在侧边栏内存中；
   - 增加 `form:<jobId>` 加密存储，刷新后恢复计划与回读报告。
4. **P1：投递记录 + 状态跟踪 + 复盘**
   - 数据模型：投递记录（job_id、岗位、公司、地点、投递时间、状态、材料版本、回读报告）；
   - 工作台「投递记录」页：列表、筛选、状态流转；
   - 复盘：匹配度、缺口、材料版本、面试进度；
   - 加密存储；公开岗位字段可明文。

#### P1（质量/硬化）

- **M1.5**：15 分钟自动锁定定时器；事实 revision/冲突；Provider 配置 UI 与 `.env` 打通；解析基准测试集。
- **M2**：真实站点采集复验；300 条岗位虚拟列表；采集报告导出；站点改版兜底。
- **M3**：真实站点四态抽检；证据编辑/删除；追问回答历史；模型失败可观测性。
- **M4**：材料编辑后持久化；导出 `.docx`/PDF；开放题更丰富；材料版本管理。
- **M5**：iframe 表单；日期格式；校验错误提示；提交前二次确认；只读字段。
- **安全**：模型 key 只存在本地 API；扩展不保存 key；联系方式不进入推荐/材料请求；PII 不进日志。
- **发布**：版本号、更新日志、M5 ZIP、Chrome/Edge 加载说明。

### 11.4 下一步计划（建议顺序）

1. **先做 M5 真实表单 E2E**（阻塞项）
   - 用真实登录态页面，把字段标签/控件/回读跑一遍；
   - 修正 `scanForm` 的 Atsx 选择器与自定义控件识别；
   - 补 `form:<jobId>` 持久化。
2. **再做 P1 投递记录**
   - 先做数据模型 + 记录页；
   - 再接 M3/M4 的报告与材料版本；
   - 最后做状态流转与复盘。
3. **然后做硬化**
   - M1.5 自动锁定/Provider UI；
   - M2 虚拟列表/采集报告；
   - M4 导出与材料版本；
   - M5 自定义控件。
4. **最后发布**
   - `corepack pnpm check`；
   - 构建 `FitProof_M5_extension.zip`；
   - 更新 README / PROGRESS / 验收报告。

### 11.5 关键接口与存储

接口：

```text
GET  /health
GET  /v1/system/capabilities
GET  /v1/providers/presets
POST /v1/providers/test
POST /v1/profile/parse               202 + jobId
GET  /v1/profile/parse/:jobId
POST /v1/profile/parse/:jobId/cancel
POST /v1/jobs/recommend
POST /v1/jd/analyze
POST /v1/material/generate
POST /v1/profile/structure
POST /v1/form/understand
POST /v1/form/match
POST /v1/vision/ocr
```

加密资料库 key：

```text
profile:resume-document
profile:candidates
profile:facts
profile:summary
match:recommendations
match:analysis:<jobId>
match:evidence:<jobId>
material:<jobId>
```

明文/会话存储：

```text
localStorage:            fitproof:profile-parse-job
chrome.storage.session:  fitproof:sidepanel:tab:<tabId>
chrome.storage.session:  fitproof:preview:<token>
chrome.storage.session:  fitproof:last-apply-job
chrome.storage.local:    fitproof:collect:bytedance_campus
chrome.storage.local:    fitproof:jobs:bytedance_campus
```

### 11.6 已知风险 / 限制

- 真实站点 DOM/API 会变：列表、详情、表单选择器集中在 `lib/bytedance.ts` / `content/index.ts`。
- 360 网关偶发慢/截断：简历输出 60+ 条时已用 32k `max_tokens`、60 条上限、空输出重试。
- M5 自定义控件/iframe/文件上传目前人工；不要伪装成已填写。
- M5 浏览器 E2E 未完成；不要在没有真实登录态验证前宣称“已通过”。
- 真实简历 PDF 含 PII：不要提交、不要复制进仓库、不要截图进报告；测试脚本只输出数量/类别。
- 推荐/材料/诊断只发送非 `basic` 事实；姓名/电话/邮箱/证件号/住址不进入模型请求。
- 扩展从不自动提交；`开始网申` 只点击站点「投递」按钮，最终提交由本人完成。
- Windows 工具链：统一 `corepack pnpm`；文件名大小写不敏感；API 端口 4318 常有残留进程。
- API 使用 zod 4，contracts 使用 zod 3；structured outputs 的嵌套 schema 在 API 包内用 zod 4 重新声明。

### 11.7 接手第一步

1. 读本文、`docs/M5_REPORT.md`、`docs/M4_REPORT.md`、`docs/M3_REPORT.md`。
2. `corepack pnpm install && corepack pnpm check`。
3. 启动 `corepack pnpm --filter @fitproof/api dev`；确认 `curl http://127.0.0.1:4318/health`。
4. `chrome://extensions` 重新加载 `apps/extension/dist` 或 `FitProof_M5_extension.zip`。
5. 完成简历画像 → 采集/推荐 → 详情诊断 → 材料生成。
6. 登录字节校招，打开 `/resume/<jobId>/apply`，按 `docs/M5_REPORT.md` 手工跑表单扫描/填写/回读。
7. 从 **P1：投递记录 + 状态跟踪 + 复盘** 开始。

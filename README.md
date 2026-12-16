# FitProof--仍在完善开发中

> 先看懂企业怎么筛，再让简历精准匹配。

FitProof 是一个「先诊断、再投递」的 AI 求职助手，由 **Chrome/Edge 扩展（工作台 + 侧边栏）** 和 **本地 API** 组成：

- **工作台**：管理加密资料库、简历导入与事实确认、个人画像、结构化经历、模型配置；
- **侧边栏**：在招聘页面上现场工作——岗位采集与推荐、JD 反向解析与四态证据匹配、岗位材料生成、网申表单扫描/匹配/优化/填写/回读；
- **本地优先**：简历、事实、画像、报告等加密保存在浏览器 IndexedDB；模型 Key 只存在本地 API，不进入扩展。

核心原则：**证据可追溯、不虚构、不把“没写”当“不会”、提交由本人确认、不自动提交、不绕过登录/验证码。**

---

## 功能概览

### 简历与画像

- 导入 PDF（文本版）/ TXT / PNG / JPG / WEBP / BMP，以及扫描件 PDF；
- 扫描件与图片使用**本地 OCR**（tesseract.js，中文 `chi_sim` + 英文 `eng`）；
- 本地 OCR 无文字或失败时，可选使用**模型视觉识别**兜底（图片会发送给配置的模型，可在导入页关闭）；
- 解析结果先作为候选事实，逐条确认后才写入个人画像；
- 基于已确认事实生成**结构化经历**：教育、实习、工作、项目、作品，带起止时间、学院、实验室、导师、公司、职位、描述等。

### 岗位与诊断

- 字节校招岗位列表自动采集（接口捕获 + DOM 兜底 + 自动翻页 + 去重）；
- 结合画像与 JD 的 Top 10 推荐；
- 职位详情 JD 反向解析为硬性/核心/优先/推断要求，带 JD 原文引用；
- 四态证据匹配（已匹配 / 证据不足 / 待确认 / 不匹配）与缺口追问；
- 岗位简历 diff、开放题草稿、A4 预览与浏览器打印 PDF。

### 网申表单

- 扫描页面表单：基础信息、教育经历、实习/工作/项目/作品等分区与重复条目；
- 本地确定性映射 + 带来源的模型匹配：
  - 模型只能从画像/结构化经历/已确认事实/材料草稿里**选值**，服务端校验来源、下拉选项和类型；
  - 事实字段（姓名、学校、公司、职位、日期、证件等）逐字使用，不交给模型改写；
- 可按岗位 JD 优化**主观描述**（职责、经历、项目、科研、开放题等），结果标记「AI 优化」并必须人工审核，不允许新增来源里没有的数字；
- 自定义下拉按页面实际选项匹配点击；「添加/新增」区块可展开并重扫；
- 逐字段批准后填写、逐字段回读；
- **从不查找或点击提交按钮**，提交始终由本人完成。

---

## 环境要求

- Node.js >= 20
- pnpm 10.x（推荐通过 corepack 使用 `corepack pnpm`，无需全局安装 pnpm）
- Chrome / Edge（支持 MV3 与 Side Panel，建议 114+）
- 可选：可用的模型 API Key（Anthropic 或 OpenAI-compatible）

---

## 快速开始

### 1. 克隆并安装

```bash
git clone https://github.com/11Lixinlv20/FitProof.git
cd FitProof
corepack pnpm install
```

### 2. 构建

```bash
corepack pnpm build
```

扩展构建产物在：

```text
apps/extension/dist
```

> 仓库里的 `FitProof_M*_extension.zip` 是历史版本交付包，功能可能落后于当前源码；建议按上面的命令自行构建。

### 3. 启动本地 API

```bash
corepack pnpm --filter @fitproof/api dev
```

默认监听 `http://127.0.0.1:4318`，确认：

```bash
curl http://127.0.0.1:4318/health
```

### 4. 加载扩展到浏览器

Chrome：

1. 打开 `chrome://extensions`
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择项目中的 `apps/extension/dist` 目录（目录里应有 `manifest.json`）

Edge：

1. 打开 `edge://extensions`
2. 打开「开发人员模式」
3. 点击「加载解压缩的扩展」
4. 选择 `apps/extension/dist`

加载后可在扩展菜单中把 FitProof 固定到工具栏。

### 5. 打开工作台

- 在 `chrome://extensions` 中进入 FitProof 的「详细信息」→「扩展程序选项」；
- 或在扩展图标右键 →「选项」。

首次使用：

1. 创建加密资料库（口令至少 8 位，请自行牢记）；
2. 导入简历（PDF / TXT / 图片 / 扫描件）；
3. 提取并解析；
4. 逐条确认事实 → 生成个人画像；
5. 在「结构化经历」中整理/重跑教育、实习、项目等结构化条目。

### 6. 配置模型（可选）

不配置模型 Key 时，部分能力会走本地规则/mock（标注 `degraded`）；要使用真实模型，在 `apps/api` 下创建 `.env`：

```bash
cp apps/api/.env.example apps/api/.env
```

Windows PowerShell 可用：

```powershell
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env
```

填写示例（Anthropic）：

```dotenv
FITPROOF_PROVIDER=anthropic
FITPROOF_API_KEY=你的 key
FITPROOF_BASE_URL=https://api.anthropic.com
FITPROOF_MODEL=claude-opus-5-5
```

其他供应商示例：

| 供应商 | `FITPROOF_PROVIDER` | `FITPROOF_BASE_URL` | `FITPROOF_MODEL` 示例 |
|---|---|---|---|
| Anthropic | `anthropic` | `https://api.anthropic.com` | `claude-opus-5-5` / `claude-sonnet-5-5` |
| OpenAI | `openai-compatible` | `https://api.openai.com/v1` | `gpt-4.1` / `gpt-4.1-mini` |
| OpenRouter | `openai-compatible` | `https://openrouter.ai/api/v1` | `openai/gpt-4.1` |
| DeepSeek | `openai-compatible` | `https://api.deepseek.com/v1` | `deepseek-chat` |
| Ollama（本地） | `openai-compatible` | `http://127.0.0.1:11434/v1` | `qwen2.5:7b`（key 可填 `ollama`） |

- `.env` 已被 `.gitignore` 忽略，不会提交到仓库；
- 修改 `.env` 后需要重启本地 API；
- 可在工作台「设置」中点击「测试连接」验证 Provider；
- 视觉 OCR 兜底需要所选模型支持图片输入。

---

## 使用说明

### 侧边栏（求职现场）

在招聘网站页面点击工具栏的 FitProof 图标打开侧边栏。侧边栏是独立文档，**需要单独输入资料库口令解锁**（工作台的解锁状态不会同步）。

- **岗位列表页**：采集当前筛选条件下的岗位 → 生成推荐；
- **职位详情页**：JD 诊断、四态匹配、追问补证、生成岗位材料与预览；
- **网申表单页**：扫描表单 → 审核/编辑字段 → 批准填写 → 回读报告。

### 网申表单填写流程

1. 侧边栏解锁资料库，进入「扫描」步骤，点击「扫描当前表单」；
2. 检查分区与字段：
   - 字节校招页面按真实 DOM 结构精确识别分区与重复卡片；
   - 其他页面可手动点击「AI 识别字段」，由模型根据字段描述补全名称与分区（只发送字段标签/结构，不发送填写值）；
3. 对空值/人工字段自动执行带来源匹配（也可手动点击「AI 匹配资料」）：
   - 模型只能从画像/结构化经历/已确认事实/材料草稿里选值；
   - 校验失败的值会被丢弃，不会展示；
4. 需要优化主观描述时保持「按 JD 优化主观描述」开启：
   - 事实字段保持原文；主观描述可重写，标记「AI 优化」并进入审核；
   - 手动编辑过的字段不会被覆盖；
5. 逐字段勾选「批准填写」，点击「批准并填写」；
6. 在「回读报告」检查写入结果；
   - 自定义下拉/日期控件不支持写入时会明确报失败或人工，不会伪装成功。

### 隐私与安全

- 资料库使用 PBKDF2 + AES-GCM 加密保存在本地 IndexedDB；
- 本地 API 只监听 `127.0.0.1`，模型 Key 只保存在 `apps/api/.env`；
- 推荐/诊断/材料/字段匹配不发送姓名、电话、邮箱、证件号、住址等联系方式；
- 表单填写值不会发送给模型；字段匹配发送的是画像/经历/事实中的非联系方式资料；
- 仅当开启视觉兜底且本地 OCR 失败时，简历图片才会发送给配置的模型；
- 扩展不处理登录/验证码，不自动提交申请。

---

## 开发与测试

```bash
# 安装依赖
corepack pnpm install

# 类型检查 + 全部测试 + 构建
corepack pnpm check

# 仅测试
corepack pnpm test

# 仅构建扩展
corepack pnpm --filter @fitproof/extension build
```

开发模式：

```bash
# 终端 1：本地 API
corepack pnpm --filter @fitproof/api dev

# 终端 2：扩展 Vite 开发服务器
corepack pnpm --filter @fitproof/extension dev
```

重新构建扩展后，需要在 `chrome://extensions` 中点击刷新图标重新加载，并刷新招聘页面。

### 侧边栏设计预览

不打开真实招聘页时，可在扩展页面打开：

```text
sidepanel.html?preview=job_list
sidepanel.html?preview=job_detail
sidepanel.html?preview=application_form
sidepanel.html?preview=unknown
```

---

## 项目结构

```text
apps/
  extension/          MV3 扩展（React + Vite）
    src/              工作台、侧边栏、content script、background、lib
    public/           manifest、图标、OCR worker/core/语言包
    scripts/          构建与 DOM 诊断脚本
  api/                Fastify 本地 API（TypeScript）
    src/              路由、解析任务、推荐、JD、材料、结构化画像、表单理解/匹配、视觉 OCR
packages/
  contracts/          共享类型与 zod schema
  domain/             评分、四态、表单映射等纯规则
  local-store/        Web Crypto + IndexedDB 加密库
docs/                 各阶段验收报告与截图
PROGRESS.md           开发进度与交接快照
```

---

## 已知限制

- 真实站点 DOM/接口可能改版：字节校招适配集中在 `apps/extension/src/lib/bytedance.ts` 与 `apps/extension/src/content/index.ts`；
- 本地 OCR 依赖图片清晰度，表格/双栏排版可能识别错，请在事实确认阶段核对；
- OCR 资源约 36MB，扩展目录体积相应增加；
- 日期选择器、级联下拉、富文本、文件上传、跨域 iframe 等控件暂不能保证自动填写，会标记人工或失败；
- 模型优化只做措辞重组，不允许新增来源外的数字，但定性表述仍需人工审核；
- 投递记录、状态跟踪与复盘（P1）尚未实现，工作台仅保留入口；
- 推荐/诊断/材料/匹配需要本地 API 与模型（或规则兜底），纯扩展离线时仅能使用本地加密资料库与本地 DOM 扫描能力。

---

## 常见问题

- **提示无法连接本地 API**：确认 `corepack pnpm --filter @fitproof/api dev` 正在运行，并访问 `http://127.0.0.1:4318/health`。
- **端口 4318 被占用**：结束占用该端口的进程，或先停止旧的 API 进程。
- **侧边栏提示未解锁**：侧边栏与工作台不共享解锁状态，需要在侧边栏顶部单独输入口令。
- **扩展改了没生效**：在 `chrome://extensions` 刷新扩展，再刷新招聘页面。
- **模型返回错误/超时**：检查 `apps/api/.env` 的 Provider、Base URL、Model 与 Key，并在工作台「设置」中测试连接。
- **扫描 PDF/图片没有文字**：确认图片清晰；本地 OCR 失败且开启视觉兜底时会尝试模型识别。

---

## 文档

- [开发进度快照](PROGRESS.md)
- [M0 验收报告](docs/M0_REPORT.md)
- [M1 验收报告](docs/M1_REPORT.md)
- [M1.5 验收报告](docs/M1_5_REPORT.md)
- [M2 验收报告](docs/M2_REPORT.md)
- [M3 验收报告](docs/M3_REPORT.md)
- [M4 验收报告](docs/M4_REPORT.md)
- [M5 验收报告](docs/M5_REPORT.md)

# FitProof MVP

> 先看懂企业怎么筛，再让简历精准匹配。

M0 工程骨架：MV3 扩展壳（全屏工作台 + 侧边栏）、本地加密经历库、本地 API（健康检查 / Provider 预设 / Mock 连接测试）、共享契约与领域规则。

> 当前状态：**M5 已完成**（网申表单扫描 + 字段映射 + 批准填写 + 逐字段回读，不自动提交），M4 材料/预览、M3 诊断、M2 采集/AI 语义推荐、M1.5 异步解析与 M1 简历导入/画像保持通过。typecheck、87 项测试、构建、Chromium 加载、Provider 真实连接、加密资料库、真实 PDF 解析（60 条候选 / 49 秒）、真实职位详情诊断（13 条要求 / 5 个追问）、材料生成（9 条 diff / 3 个开放题）与预览均通过。Anthropic 真实解析、推荐、诊断与材料生成已接官方 SDK，使用前按下方 `.env` 配置。详见 [M5 验收报告](docs/M5_REPORT.md)。

## 环境

- Node.js >= 20（本机验证：v24.18.0）
- pnpm 10.26.2（通过 corepack：`corepack pnpm`）
- Chrome / Edge（MV3）

## 安装

```bash
corepack pnpm install
```

## 开发

```bash
# 终端 1：本地 API（127.0.0.1:4318）
corepack pnpm --filter @fitproof/api dev

# 终端 2：扩展 Vite 开发服务器（预览工作台/侧边栏）
corepack pnpm --filter @fitproof/extension dev
```

## 构建扩展

```bash
corepack pnpm build
```

产物：`apps/extension/dist`（另已打包 `FitProof_M5_extension.zip`）。在 `chrome://extensions` 开启开发者模式，点击“加载已解压的扩展程序”，选择该目录。

- 工作台：扩展详情页 → 扩展选项，或在侧边栏点击“打开工作台”。
- 侧边栏：点击扩展图标 → 打开侧边栏；也可在 Chrome 侧边栏菜单中选择 FitProof。
- 设计审阅：打开 `sidepanel.html?preview=job_list`（或 `job_detail` / `application_form` / `unknown`）。
- 当前 M5 已实现简历导入、事实确认、个人画像、异步解析任务、侧边栏 per-tab 状态与轻量解锁、字节校招岗位自动采集与 AI 语义推荐、JD 反向解析与四态证据匹配、追问补证、岗位简历 diff、开放题草稿与 HTML 预览/打印 PDF、网申表单扫描/字段映射/批准填写/逐字段回读；投递记录在 P1 接入。
- 真实模型：本地 API 读取 `FITPROOF_API_KEY` / `FITPROOF_BASE_URL` / `FITPROOF_MODEL`；未配置时使用本地规则解析（degraded）。

## 配置真实模型（可选）

M1 的简历解析默认走本地规则（`degraded=true`）。要接真实模型，在本地 API 目录创建 `.env`：

```powershell
cd D:\飞扬\fitproof-mvp\apps\api
Copy-Item .env.example .env
notepad .env
```

填写（Anthropic 默认）：

```dotenv
FITPROOF_PROVIDER=anthropic
FITPROOF_API_KEY=你的 key
FITPROOF_BASE_URL=https://api.anthropic.com
FITPROOF_MODEL=claude-opus-5-5
```

然后重新启动 API：

```powershell
cd D:\飞扬\fitproof-mvp
corepack pnpm --filter @fitproof/api dev
```

只验证模型解析（不启动扩展）：

```powershell
cd D:\飞扬\fitproof-mvp
corepack pnpm --filter @fitproof/api smoke:anthropic
```

输出里 `degraded: false` 且 `candidate_count > 0` 说明真实模型解析生效；`ANTHROPIC_401` 表示 key 无效，`ANTHROPIC_HTTP_*` 表示模型/权限/限流问题。

可选供应商：

| 供应商 | `FITPROOF_PROVIDER` | `FITPROOF_BASE_URL` | `FITPROOF_MODEL` 示例 |
|---|---|---|---|
| Anthropic | `anthropic` | `https://api.anthropic.com` | `claude-opus-5-5` / `claude-sonnet-5-5` / `claude-haiku-5-5` |
| OpenAI | `openai-compatible` | `https://api.openai.com/v1` | `gpt-4.1` / `gpt-4.1-mini` |
| OpenRouter | `openai-compatible` | `https://openrouter.ai/api/v1` | `openai/gpt-4.1` |
| DeepSeek | `openai-compatible` | `https://api.deepseek.com/v1` | `deepseek-chat` |
| Ollama（本地） | `openai-compatible` | `http://127.0.0.1:11434/v1` | `qwen2.5:7b`（key 可填 `ollama`） |

- **Anthropic** 使用官方 `@anthropic-ai/sdk` + structured outputs；默认模型 `claude-opus-5-5`。
- OpenAI-compatible 走 JSON mode + 校验；失败时返回 warning，不再用 mock 冒充真实解析。
- `.env` 已在 `.gitignore`，不会提交；key 只存在本地 API 进程，不进入扩展。
- 未配置 key 时自动回退 mock，不会阻塞 M1 流程。

## 测试

```bash
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
```

## 文档

- [开发进度快照](PROGRESS.md)
- [M0 验收报告](docs/M0_REPORT.md)
- [M1 验收报告](docs/M1_REPORT.md)
- [M1.5 验收报告](docs/M1_5_REPORT.md)
- [M2 验收报告](docs/M2_REPORT.md)
- [M3 验收报告](docs/M3_REPORT.md)
- [M4 验收报告](docs/M4_REPORT.md)
- [M5 验收报告](docs/M5_REPORT.md)
- [MVP 规格](../../FitProof_MVP_规格_v1.md)

## 目录

```text
apps/
  extension/   MV3 + React + Vite：工作台、侧边栏、service worker、content script
  api/         Fastify + TypeScript：健康检查、Provider 预设/真实连接、异步解析任务
packages/
  contracts/   共享类型与 zod schema
  domain/      四态、评分、日期等纯规则
  local-store/ Web Crypto + IndexedDB 加密库
```

## 安全边界

- 扩展不处理登录、验证码、手机号验证；
- 不自动提交申请；
- 简历/事实/证据/答案/报告本地加密；
- 模型 key 只存在本地 API 加密配置，扩展不保存；
- 本地 API 只监听 `127.0.0.1`。

# M1 验收报告

日期：2026-12-10  
范围：FitProof MVP · 简历导入、事实确认、个人画像（M1）  
依据：[FitProof MVP 规格 v1](../../FitProof_MVP_规格_v1.md)、[M0 报告](M0_REPORT.md)

---

## 1. 交付内容

### 1.1 简历导入

- 支持 **PDF / TXT**；PDF 使用 `pdfjs-dist` 在扩展内本地提取，按页建立来源块。
- 文件限制 10 MB；扫描件/无文本 PDF 明确报错，不伪造解析结果。
- 文档元数据：`document_id`、文件名、MIME、大小、SHA-256 摘要、页数、创建时间、来源块。
- 文档与来源块写入本地加密资料库（IndexedDB + AES-GCM）。

### 1.2 解析 API

- 新增 `POST /v1/profile/parse`：
  - 请求：`document_id`、`source_blocks`、授权范围（provider / model / scope）。
  - 响应：候选事实、`degraded`、`warnings`。
- **Mock 规则解析**：按章节（教育/实习/项目/技能/求职意向）逐行抽取；每条候选带 `block_id`、`start`、`end`、`quote`。
- **真实模型适配**：配置 `FITPROOF_API_KEY`、`FITPROOF_BASE_URL`、`FITPROOF_MODEL` 后走 OpenAI-compatible `/chat/completions`；失败/无 key 自动回退 mock，并标记 `degraded`。
- 服务端二次校验：来源块存在、偏移合法、`text.slice(start,end) === quote`；不合法候选被拒绝。

### 1.3 事实确认与画像

- 工作台「个人画像」流程：
  1. 创建/解锁加密资料库；
  2. 选择 PDF / TXT；
  3. 提取并解析；
  4. 按类别查看候选事实，逐条勾选/编辑；
  5. 确认选中并生成画像。
- 每条候选展示：类别、标签、可编辑值、原文引用（高亮）、置信度、是否已修改。
- 未确认候选不进入画像；编辑值来源标记为 `user`，原文引用保留。
- 画像汇总：姓名、学历/专业、毕业年份、技能、经历、项目、求职意向、事实数量、更新时间。
- 支持删除并重新导入；资料库删除会清除文档、候选、事实和画像。

### 1.4 数据与界面

- 新增本地记录：
  - `profile:resume-document`
  - `profile:candidates`
  - `profile:facts`
  - `profile:summary`
- 工作台概览：简历/已确认事实数量读取真实画像；阶段更新为 M1。
- 设置：阶段 M1；已适配站点/通用模式说明保留。
- 侧边栏：页脚阶段 M1；工作台只管理资产，岗位动作仍在侧边栏。

---

## 2. 验证结果

环境：Node v24.18.0、pnpm 10.26.2（corepack）、Windows 11、Chromium（Playwright 捆绑，headed）、本地 API `127.0.0.1:4318`。

### 2.1 命令

```bash
corepack pnpm check
```

结果：

- TypeScript：5 个 workspace 包全部通过。
- 测试：**39 项通过**（local-store 11、domain 9、API 14、extension 5）。
- 构建：contracts / domain / local-store / API / extension 全部通过。
- 扩展产物包含 `pdf.worker.min-*.mjs`（本地 PDF 提取）。

### 2.2 真实扩展验证

- 创建加密资料库：`AES-GCM 已解锁`。
- **Anthropic SDK 集成**：本地 mock Messages 响应验证了 `messages.parse` + structured outputs + 引用偏移校验链路；随后用用户真实 key 对真实简历完成一次调用。
- **TXT** 导入：解析出 **9 条候选**；确认后画像：
  - 姓名：林禾
  - 学历：本科 · 市场营销
  - 毕业年份：2026
  - 技能：Excel 数据分析、SQL（学习中）
  - 经历：校园活动运营实习 · 2025.06–2025.09；负责两个校园社群的活动招募，跟进报名名单；用 Excel 透视表按来源汇总报名人数，活动报名从 420 人提升到 610 人
  - 项目：校园用户增长活动：负责社群招募与渠道跟踪
  - 求职意向：产品运营 / 用户运营 · 上海
- **PDF** 导入：解析出 **8 条候选**，来源块与引用偏移有效。
- **真实简历（Anthropic）**：经 pdfjs 提取 → Anthropic structured outputs，得到 **72 条候选**，`degraded: false`、`warnings: []`、耗时约 61 秒；画像字段齐全（姓名/学历/学校/毕业年份/技能/电话/邮箱），并生成教育/经历/项目/意向/其他列表。报告中不记录简历原文与 PII。
- 控制台错误：0。

### 2.3 截图

待确认事实（TXT）：

![M1 候选事实](assets/m1-candidates.png)

个人画像：

![M1 个人画像](assets/m1-profile.png)

PDF 导入：

![M1 PDF](assets/m1-pdf.png)

---

## 3. 运行方式

```bash
cd D:\飞扬\fitproof-mvp
corepack pnpm install
corepack pnpm build
```

1. 终端 1：`corepack pnpm --filter @fitproof/api dev`
2. 在 `chrome://extensions` 加载 `apps/extension/dist`。
3. 打开工作台 → 个人画像 → 创建资料库 → 导入 PDF / TXT → 提取并解析 → 勾选/编辑 → 确认选中并生成画像。

配置真实模型（可选）：

```powershell
cd D:\飞扬\fitproof-mvp\apps\api
Copy-Item .env.example .env
notepad .env
```

```dotenv
FITPROOF_PROVIDER=anthropic
FITPROOF_API_KEY=你的 key
FITPROOF_BASE_URL=https://api.anthropic.com
FITPROOF_MODEL=claude-opus-5-5
```

- 配置文件：`D:\飞扬\fitproof-mvp\apps\api\.env`（已 gitignore）。
- **Anthropic**：官方 `@anthropic-ai/sdk` + structured outputs（Zod schema）；默认 `claude-opus-5-5`。
- **OpenAI-compatible**：OpenAI / OpenRouter / DeepSeek / Ollama；JSON mode + 校验。
- 未配置 key 时使用本地规则解析，`degraded=true`。
- 配置了真实 key 但调用失败时，返回 warning 和空候选，不再用 mock 冒充真实解析。
- 修改 `.env` 后重启 API 进程。

只验证解析链路：

```powershell
cd D:\飞扬\fitproof-mvp
corepack pnpm --filter @fitproof/api smoke:anthropic
```

---

## 4. 当前边界

- Mock 规则解析是启发式，适合打通链路；真实简历的复杂版式、跨行项目、量化成果仍需真实 LLM + 人工确认。
- 不支持 OCR；扫描件 PDF 明确报错。
- 当前只支持单份简历文档；多文档/冲突合并留待后续。
- 事实版本历史暂未实现；确认后覆盖当前画像，原始文档与候选仍保留。
- Anthropic 官方 SDK 已接入，并已用用户真实 key 完成一次真实简历调用；真实站点/复杂版式仍需逐项验收。
- 真实简历验收已在用户本机完成一次；仍建议用不同版式简历复验。

---

## 5. 下一步（M2）

| 内容 | 验收 |
|---|---|
| 字节校招岗位采集（接口捕获 + DOM 兜底 + 自动翻页） | ≥100 个岗位；无重复；采集报告 |
| Top 10 推荐（0–100 分，字段：岗位/匹配度/地点/发布时间/截止时间） | 人工抽检 ≥7/10 相关 |
| 采集重试策略 | 网络/5xx、403/429 重试 2 次后跳过；401/验证码暂停；连续 3 页失败停止 |
| 与 M1 画像联动 | 使用已确认事实做硬过滤与排序 |

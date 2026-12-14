# M0 验收报告

日期：2026-12-10  
范围：FitProof MVP 工程骨架（M0，A 方案）  
依据：[FitProof MVP 规格 v1](../../FitProof_MVP_规格_v1.md)、[产品原型 v3.2](../../FitProof_产品方案_v3.html)

---

## 1. IA 决策

2026-12-10 确认采用 **A 方案**：

| 表面 | 职责 | 内容 |
|---|---|---|
| **工作台（全屏）** | 资产库 + 记录 | 概览、个人画像、投递记录（P1）、设置 |
| **侧边栏（当前页）** | 求职现场工作流 | 页面识别、采集、Top 10 推荐、JD 反向解析、四态匹配、追问、岗位简历/开放题、表单扫描/填写/回读 |
| **全屏浮层** | 不采用 | 复杂内容全部在侧边栏内用步骤流 + 折叠卡片承载 |

- 岗位推荐、诊断报告、材料定制、网申填写**不在工作台导航里**。
- 字节校招只是第一个 adapter；UI 只显示“已识别 · 岗位列表 / 职位详情 / 网申表单”或“通用模式”，不出现“打开某站点”。
- 侧边栏按 `tabId` 隔离当前岗位上下文；切换标签页恢复对应步骤。

---

## 2. 交付内容

### 2.1 工程

```text
fitproof-mvp/
  apps/
    extension/   MV3 + React + Vite：工作台、侧边栏、service worker、content script
    api/         Fastify + TypeScript：健康检查、Provider 预设、Mock 连接测试
  packages/
    contracts/   共享 zod schema / 类型
    domain/      四态、评分、日期等纯规则
    local-store/ Web Crypto + IndexedDB 加密库
  docs/          M0 报告与截图
```

### 2.2 工作台（A 方案）

- 导航：概览、个人画像、投递记录（P1）、设置。
- 概览：资产完整度、资料库状态、侧边栏工作流说明；不出现岗位推荐/诊断/材料页。
- 个人画像：本地加密资料库、简历选择、求职偏好。
- 投递记录：P1 占位。
- 设置：本地 API、Provider 预设、Mock 连接测试、已适配站点、隐私边界。

### 2.3 侧边栏（A 方案）

- 页面识别：`job_list` / `job_detail` / `application_form` / `unknown`。
- 上下文步骤流：
  - 岗位列表：采集 → 推荐。
  - 职位详情：诊断 → 材料 → 网申。
  - 网申表单：扫描 → 填写 → 回读。
  - 未识别：通用读取 / 粘贴 JD。
- 复杂内容：四态要求行内展开（JD 原文、证据、追问）、BEFORE/AFTER 切换、字段状态摘要；不做全屏浮层。
- 状态：`sp-*` 紧凑组件；380px 设计基准；Chrome 侧边栏可拖动加宽。
- 预览：`sidepanel.html?preview=job_list|job_detail|application_form|unknown` 用于设计审阅。

### 2.4 本地加密资料库

- AES-GCM 256；PBKDF2 SHA-256（310,000 次）；IndexedDB（Dexie）。
- 创建、解锁、锁定、修改口令、加密备份导出/导入、清空。
- 错误口令/篡改密文被拒绝；工作台可创建资料库并回读演示画像。

### 2.5 本地 API 与 Provider

- 监听 `127.0.0.1:4318`，仅本地。
- 接口：`/health`、`/v1/system/capabilities`、`/v1/providers/presets`、`/v1/providers/test`（M0 mock）。
- 预设：DeepSeek、OpenAI、Anthropic Claude、OpenRouter、自定义（OpenAI 兼容）。
- 设置页可选择供应商/模型、填写 key（M0 不落盘）、测试配置格式。

---

## 3. 验证结果

环境：Node v24.18.0、pnpm 10.26.2（corepack）、Windows 11、Chromium（Playwright 捆绑，headed）。

### 3.1 命令

```bash
corepack pnpm check
```

结果：

- TypeScript：5 个 workspace 包全部通过。
- 测试：**24 项通过**（local-store 10、domain 6、API 4、extension 4）。
- 构建：contracts / domain / local-store / API / extension 全部通过。
- 扩展产物：`apps/extension/dist`（manifest、background、content、工作台、侧边栏、icons）。

### 3.2 扩展加载

- 在 Chromium 中加载 `apps/extension/dist` 成功。
- 工作台标题：`FitProof · 工作台`。
- 本地 API 状态：`本地 API 已连接`。
- Provider 测试：`M0 mock：配置格式通过（未发起真实模型调用）`。
- 资料库：创建口令后显示 `已解锁 · 林禾`，写入/回读成功。
- content script 页面识别：
  - 列表页：`pageType: "job_list"`，`adapter: "bytedance_campus"`，`matched: true`。
  - 详情页：`pageType: "job_detail"`，`jobId` 正确。
- 侧边栏预览：`job_list` / `job_detail` / `application_form` / `unknown` 四种页面均渲染通过。
- 控制台错误：0（预览 favicon 404 除外）。

### 3.3 截图

工作台概览：

![A 工作台](assets/a-workbench.png)

侧边栏 · 岗位列表：

![A 侧边栏列表](assets/a-sidepanel-list.png)

侧边栏 · Top 10 推荐：

![A 侧边栏推荐](assets/a-sidepanel-recommend.png)

侧边栏 · 诊断（四态 + 追问）：

![A 侧边栏诊断](assets/a-sidepanel-diagnose.png)

侧边栏 · 材料定制：

![A 侧边栏材料](assets/a-sidepanel-materials.png)

侧边栏 · 网申入口：

![A 侧边栏网申](assets/a-sidepanel-apply.png)

侧边栏 · 网申表单：

![A 侧边栏表单](assets/a-sidepanel-form.png)

侧边栏 · 未识别页面：

![A 侧边栏通用模式](assets/a-sidepanel-unknown.png)

设置：

![A 设置](assets/a-settings.png)

---

## 4. 运行方式

```bash
cd D:\飞扬\fitproof-mvp
corepack pnpm install
corepack pnpm build
```

1. 终端 1：`corepack pnpm --filter @fitproof/api dev`
2. 打开 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择 `apps/extension/dist`。
3. 点击扩展图标打开侧边栏；扩展详情 → 扩展选项打开工作台。
4. 工作台“个人画像”创建本地口令，验证加密读写。
5. 设计审阅：打开 `sidepanel.html?preview=job_list`（或 `job_detail` / `application_form` / `unknown`）。

---

## 5. 当前边界

- M0 使用 **mock provider**，不发起真实模型调用。
- 岗位采集、JD 反向解析、四态匹配、追问、简历定制、网申填写均为 **A 壳交互**；真实逻辑按 M2–M5 接入。
- 投递记录为 P1 占位。
- 真实站点（登录后的申请表）验收待 M5；当前仅验证公开页面识别与侧边栏壳。
- 侧边栏真实点击扩展图标的打开行为未做自动化截图；页面识别通过 content script 消息验证。

---

## 6. 下一步

| 阶段 | 内容 | 验收 |
|---|---|---|
| M1 | 简历导入、本地 PDF/TXT 提取、事实确认、画像 | 真实简历建立画像；证据可定位 |
| M2 | 岗位采集（接口捕获 + DOM 兜底 + 自动翻页 + Top 10） | ≥100 个岗位；无重复；匹配度可排序 |
| M3 | JD 反向解析、四态匹配、追问补证 | 引用 100% 有效；四态可追溯 |
| M4 | 岗位简历 diff、开放题草稿 | 无虚构；可编辑/导出 |
| M5 | 表单扫描、填写、回读、本人确认 | 支持字段 ≥95%；0 自动提交 |

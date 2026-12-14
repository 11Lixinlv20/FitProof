# FitProof M2 验收报告

> 验收日期：2026-12-11  
> 范围：字节校招岗位自动采集 + Top 10 推荐，接入侧边栏「采集 / 推荐」步骤。  
> 前置：[M0](M0_REPORT.md) · [M1](M1_REPORT.md) · [M1.5](M1_5_REPORT.md)

## 1. 目标与结果

| 目标 | 结果 |
|---|---|
| 自动翻页采集岗位 | ✅ 点击「下一页」并等待新内容；最多 30 页 / 300 个岗位 |
| 接口捕获为主、DOM 兜底 | ✅ 主世界 hook 捕获 fetch/XHR；DOM 卡片解析兜底 |
| 重试与暂停 | ✅ 翻页失败重试 2 次；401/验证码暂停；连续 3 页空停止 |
| 去重 | ✅ 按 `job_id` 去重，接口 JD 优先于 DOM 卡片文本 |
| 进度 / 暂停 / 继续 / 取消 | ✅ 侧边栏实时进度与操作按钮 |
| 断点恢复 | ✅ 采集结果增量写入 `chrome.storage.local`；整页跳转后自动恢复 |
| Top 10 推荐 | ✅ 0–100 分，同分按发布时间降序 |
| 展示字段 | ✅ 岗位名称 / 匹配度 / 地点 / 发布时间 / 投递截止时间 |
| 公开/敏感数据分离 | ✅ 岗位明文；推荐结果写入加密资料库 |

## 2. 采集架构

### 2.1 页面主世界抓包

`apps/extension/src/page-hook.ts` 通过 `chrome.scripting.executeScript({ world: "MAIN" })`
注入页面主世界，包装 `fetch` 与 `XMLHttpRequest`：

- 只捕获 URL 含 `position|job|post|search|recruit` 的响应；
- 跳过静态资源；
- 通过 `window.postMessage({ channel: "fitproof:network" })` 交给 content script；
- 不修改响应、不阻断请求、不读取登录凭据。

### 2.2 Content script 状态机

`apps/extension/src/content/index.ts`：

```text
idle → running → (paused ⇄ running) → completed | failed | cancelled
```

- 每页：DOM 抓取 → 点击「下一页」→ 等待 DOM/接口新内容；首次采集前最多等 8 秒让列表渲染；
- 真实列表 API：`POST https://jobs.bytedance.com/api/v1/search/job/posts`，响应 `data.job_post_list[]`；
- 真实 DOM：`a[data-id="<job_id>"]` + `.positionItem-title-text` / `.positionItem-subTitle` / `.positionItem-jobDesc`；
- 接口响应按 `parseCollectionPayload` 兼容 `data.jobs / data.job_post_list / result.list` 等结构；
- 翻页控件：`button[aria-label="next|下一页"]`、`li[title="下一页"]`、`.ant-pagination-next`、文本「下一页」；
- 连续 3 页空内容 → `failed`；无「下一页」→ `completed`（仅当前页）；
- 采集范围 = 当前页面筛选条件（招聘项目 / 职位类别 / 工作地点等）；扩展不提供自己的筛选 UI；
- **重新采集**先回到第 1 页（点页码 1，缺失时连续点上一页，最多 30 次），再清空旧岗位与推荐快照重采；整页跳转的断点恢复仍合并本地岗位；
- 采集结果每 600ms 防抖写入 `chrome.storage.local`。

### 2.3 消息契约

| 消息 | 返回 |
|---|---|
| `fitproof:collect-start` | `{ state }` |
| `fitproof:collect-status` | `{ state }`（轮询用，不含岗位） |
| `fitproof:collect-jobs` | `{ state, jobs }`（终态拉取一次） |
| `fitproof:collect-pause` / `resume` / `stop` | `{ state }` |
| `fitproof:collect-reset` | `{ state }`，并清空本地岗位 |

## 3. 推荐算法（关键词粗筛 + AI 语义重排）

### 3.1 粗筛（`packages/domain/src/jobs.ts`）

1. **学历硬过滤**：JD 明确「硕士及以上」且画像学历为本科时排除；画像无学历证据时不过滤（没写 ≠ 不会）。
2. **职能族**：从标题优先识别岗位职能（产品 / 运营 / 市场 / 数据 / 工程 / 设计 / 职能等）：
   - 同族 +12；
   - 不同族封顶 38，避免“市场营销专业”把市场岗误判成产品岗。
3. **关键词打分**：技能 +9/项（≤40）、经历/项目 +6/项（≤24）、求职意向 +5/项（≤12）、教育/专业 +4/项（≤8）、技能命中标题 +6。
4. **城市偏好**：命中 +8；画像写了城市但岗位不在其中封顶 55。
5. **画像证据不足**：技能/经历/项目/意向全空时直接返回空推荐。
6. 按粗筛分数取前 **30 个候选**，描述截断 400 字、要求 250 字，控制模型输入。

### 3.2 AI 语义重排（`apps/api/src/recommend.ts`）

```http
POST /v1/jobs/recommend
```

- 请求只包含与岗位相关的画像字段：学历/专业/学校/毕业年份/教育/技能/经历/项目/意向/其他；
  **不发送姓名、电话、邮箱、证件号、住址**。
- 提示词要求模型结合岗位职责与要求，按 0–100 打分：
  - 90–100 高度匹配；70–89 较匹配；50–69 有缺口；0–49 不匹配。
- Anthropic 走 `messages.parse` + structured outputs；OpenAI-compatible 走 JSON mode。
- 服务端校验模型返回的 `job_id`、排序、取 Top 10；模型失败/超时自动回退关键词，`mode=keyword`。
- 推荐结果写入加密资料库 `match:recommendations`。

关键词来源：可控中文职能词典 + 英文 token，保证可解释、可测试；后续可替换为模型抽取。

## 4. 验证记录

### 4.1 自动检查

```bash
corepack pnpm check
```

- typecheck / 构建通过；
- 测试：**75 项通过**
  - local-store 11
  - domain 24（新增 15：学历硬过滤、职能族、关键词、打分、排序、去重）
  - extension 14（新增 9：API 结构兼容、日期、DOM 卡片）
  - API 26（新增 4：`max_tokens` 警告、AI 推荐排序/回退/画像不足）

### 4.2 真实浏览器（Playwright + 加载扩展）

使用 `https://jobs.bytedance.com/**` 路由 fixture：第 1 页 12 个 DOM 岗位，点击「下一页」后请求岗位 API 并渲染第 2 页。

```text
profile ready
fixture cards: 12
vault unlocked
side context: 当前页面 岗位列表
collection started
collect stats: {"meta":"已完成24 个","detail":"第 2 页去重 24公开数据 · 明文","message":"已到最后一页。"}
recommend stats: {"head":"AI 语义排序","warning":null,"count":10,"top":[
  {"title":"产品运营实习生 #13","score":"88分"},
  {"title":"产品运营实习生 #19","score":"88分"},
  {"title":"产品运营实习生 #1","score":"82分"}
]}
recollect stats: {"meta":"已完成24 个","detail":"第 1 页去重 0公开数据 · 明文"}
recollect recommendations: 10
```

- 24 个岗位 / 2 页 / 无重复；
- AI 语义 Top 10 全部为上海产品/运营岗，头部 88/88/82 分；
- **重新采集**：首次 24 条 → 重采 24 条（不是 48），去重归零，推荐重新生成；
- 截图：`docs/assets/m2-collect.png`、`docs/assets/m2-recommend.png`。

### 4.3 真实公开列表页（无需登录）

`https://jobs.bytedance.com/campus/position` 实测：

```text
site anchors: 10 next controls: 1
0s  采集中…10 个  第 1 页
2s  采集中…20 个  第 2 页
...
15s 采集中…80 个  第 8 页
```

- 首屏 10 条立即入库（DOM + 首屏 API）；
- 从第 3 页点「重新采集」会先回到第 1 页，再按 10 → 20 → … → 90 条采集；
- 自动翻页正常，站点约 6376 个岗位，达到 300 上限停止；
- 真实 API 字段：`id/title/description/requirement/city_list/publish_time`，DOM 卡片字段与选择器已固化到 `lib/bytedance.ts`。

## 5. 已知限制

- 真实站点 DOM 与接口结构可能变化；当前选择器与字段兼容层集中在 `apps/extension/src/lib/bytedance.ts`，改版时只需改这里。
- 采集不提供自己的筛选 UI：范围由页面当前筛选决定。修改筛选后请点「重新采集」；采集中途改筛选可能混合结果。
- 未在真实登录态页面跑自动化（需要用户本人登录/验证码）；fixture 验证了完整链路。
- AI 语义排序只处理粗筛后的 30 个候选，约 10–60 秒；模型不可用时回退关键词，UI 会提示。
- 模型评分仍是辅助判断，最终投递由本人确认；不自动提交。

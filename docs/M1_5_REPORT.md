# FitProof M1.5 验收报告

> 验收日期：2026-12-11  
> 范围：把 M1 的同步长请求改为**异步解析任务 + 轮询**，并补侧边栏 per-tab 状态、侧边栏轻量解锁、候选事实分组/搜索。  
> 前置：[M0 报告](M0_REPORT.md) · [M1 报告](M1_REPORT.md)

## 1. 目标与结果

| 目标 | 结果 |
|---|---|
| 解析不再占用 180 秒长连接 | ✅ `POST` 返回 202 + jobId，前端 1 秒轮询 |
| 支持取消 / 超时 / 页面刷新恢复 | ✅ 取消会中止底层模型请求；150 秒硬超时；jobId 存 localStorage 可恢复 |
| 侧边栏按标签页隔离上下文 | ✅ `chrome.storage.session` 按 tabId 保存步骤与 JD 草稿 |
| 侧边栏可解锁资料库 | ✅ 锁定态直接输入口令解锁；未创建时引导到工作台 |
| 70+ 候选事实可读 | ✅ 按类别折叠、全部展开/折叠、关键词搜索 |

## 2. API 契约

### 2.1 提交任务

```http
POST /v1/profile/parse
```

请求体不变（`ProfileParseRequest`）。响应：

```json
{
  "data": {
    "job": {
      "job_id": "uuid",
      "document_id": "doc-1",
      "status": "queued",
      "stage": "queued",
      "progress": 0,
      "result": null,
      "error": null,
      "cancel_requested": false,
      "created_at": "2026-12-11T04:00:00.000Z",
      "updated_at": "2026-12-11T04:00:00.000Z"
    }
  },
  "error": null
}
```

HTTP 状态码：`202 Accepted`。

### 2.2 查询任务

```http
GET /v1/profile/parse/:jobId
```

- `status`：`queued | running | succeeded | failed | cancelled`
- `stage`：`queued | preparing | calling_model | validating`
- `progress`：0–1 的阶段进度（不是 token 进度）
- 成功时 `result` 为 `ProfileParseResponse`；失败/取消时 `error` 有值
- 任务不存在或超过 30 分钟：`404` + `JOB_NOT_FOUND`

### 2.3 取消任务

```http
POST /v1/profile/parse/:jobId/cancel
```

立即标记 `cancelled`，并 abort 底层 Anthropic / OpenAI-compatible 请求。已结束的任务不会被降级（保持 `succeeded` / `failed`）。

### 2.4 超时与保留

| 项 | 值 |
|---|---|
| 单次任务硬超时 | 360 秒（`PROVIDER_TIMEOUT`） |
| 客户端单次 HTTP 超时 | 15 秒 |
| 轮询间隔 | 1 秒 |
| 连续轮询失败阈值 | 3 次 |
| 完成任务内存保留 | 30 分钟，最多 20 个 |

> 任务存储在本地 API 进程内存中；API 重启后旧 jobId 返回 404，前端提示重新解析。已导入文档与已确认画像不受影响。

## 3. 前端流程

```text
选择简历 → 提取 PDF/TXT → 保存文档
        → POST /v1/profile/parse（202 + jobId）
        → localStorage 记录 jobId
        → 每 1 秒 GET 任务
        → 成功：保存候选 → 清 jobId → 显示待确认事实
        → 失败/取消：保留文档，显示可读错误
```

- 页面刷新或切换回工作台：读取 localStorage 的 jobId，自动恢复轮询。
- 进度卡片显示阶段、百分比、已用秒数；运行中可「取消解析」。
- 侧边栏以 `tabId` 为 key 保存 `activeStep` 与 `jdText`，切换标签页恢复；`?preview=` 模式不写入。

## 4. 验证记录

### 4.1 自动检查

```bash
corepack pnpm check
```

- typecheck：通过
- 测试：**47 项通过**
  - local-store 11
  - domain 9
  - extension 5
  - API 22（新增 8 项：任务存储、执行器、404、取消幂等）
- 构建：通过

### 4.2 真实异步任务（360 网关 / Anthropic 协议）

合成简历，HTTP 实测：

```text
job=4345a6f3-…
1 running | calling_model | 0.2 | candidates=0
2 running | calling_model | 0.2 | candidates=0
3 succeeded | validating  | 1   | candidates=2
```

取消实测：

```text
after cancel: cancelled calling_model 0.2 true null
3s later:    cancelled result=null
```

### 4.3 真实浏览器（Playwright + 加载扩展）

合成简历（林禾）走完整 UI：

```text
extension id: amlhiiblkjfhhoacmnakcckockhhohjp
vault created
parse started
workbench stats: {"groups":6,"candidates":14,"search":true,"stage":null,"error":null}
sidepanel stats: {"vaultLocked":true,"title":"产品运营实习生 · 用户增长方向"}
```

- 工作台：6 个类别分组、14 条候选、搜索框、无错误。
- 侧边栏：锁定态显示口令输入与解锁按钮；预览页标题正确。

截图：

- `docs/assets/m15-workbench.png`
- `docs/assets/m15-sidepanel.png`

## 5. 已知限制与后续

- 任务在 API 内存中，重启即失效；M2 若需要跨重启恢复，可持久化到本地文件/IndexedDB。
- `progress` 是阶段值，不是真实 token 进度；M2 采集任务会按页/按条更新。
- 侧边栏的自动锁定仍为设计值（15 分钟），未加定时器。
- 真实站点 adapter（字节校招接口/DOM 采集）属于 M2。
- 真实简历 72 条候选的场景用折叠/搜索缓解，实体级分组（按公司/项目）留到 M2/M3。

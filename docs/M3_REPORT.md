# FitProof M3 验收报告

> 验收日期：2026-12-11  
> 范围：JD 反向解析、四态证据匹配、缺口追问补证；接入侧边栏「诊断」步骤。  
> 前置：[M0](M0_REPORT.md) · [M1](M1_REPORT.md) · [M1.5](M1_5_REPORT.md) · [M2](M2_REPORT.md)

## 1. 目标与结果

| 目标 | 结果 |
|---|---|
| JD 反向解析 | ✅ 抽取 6–15 条要求，带类型（硬性/核心/优先/推断）与 JD 原文引用 |
| 四态证据匹配 | ✅ 已匹配 / 证据不足 / 待确认 / 不匹配；每条带证据 ID 与判断理由 |
| 缺口追问 | ✅ 对证据不足/待确认的缺口生成 1–6 个具体问题 |
| 回答写证据 | ✅ 回答加密写入资料库，作为已确认证据重新匹配 |
| 真实职位详情 | ✅ 捕获 `GET /api/v1/job/posts/<id>`，DOM 兜底 |
| 不虚构 | ✅ matched 必须有已确认事实；模型引用不存在的证据会降级为证据不足 |

## 2. API 契约

```http
POST /v1/jd/analyze
```

请求：

```json
{
  "job": {
    "job_id": "...",
    "title": "...",
    "company": "字节跳动",
    "location": "上海",
    "description": "JD 描述",
    "requirements": "JD 要求",
    "url": "https://jobs.bytedance.com/campus/position/.../detail"
  },
  "profile": { "degree": "本科", "major": "市场营销", "skills": ["..."], "...": "..." },
  "facts": [
    { "fact_id": "f1", "category": "education", "label": "教育经历", "value": "...", "quote": "..." }
  ],
  "follow_up_answers": [
    { "requirement_id": "req-4", "answer": "负责校园活动社群招募..." }
  ]
}
```

响应：

```json
{
  "requirements": [
    {
      "id": "req-1",
      "type": "hard",
      "category": "学历",
      "text": "本科及以上学历",
      "sourceQuote": "本科及以上学历",
      "source": "jd"
    }
  ],
  "matches": [
    {
      "requirementId": "req-1",
      "state": "matched",
      "evidenceIds": ["f1"],
      "reason": "本科学历"
    }
  ],
  "follow_ups": [
    { "requirement_id": "req-4", "question": "你在什么场景下使用过 SQL？", "why": "缺少 SQL 证据" }
  ],
  "coverage": 15,
  "degraded": false,
  "mode": "ai",
  "warnings": [],
  "generated_at": "..."
}
```

- 模型只返回 `requirement_index`，服务端统一编号并校验 `evidence_ids` 必须存在。
- `sourceQuote` 必须是 JD 原文子串；找不到时回退为要求文本并记录 `QUOTE_NOT_FOUND`。
- `matched` 但证据 ID 不存在 → 自动降级为 `insufficient` + `MATCHED_WITHOUT_EVIDENCE`。
- 否定回答（「没有」「不会」「没做过」等）由服务端强制标记为 `not_matched`，不作为正向证据、不计入覆盖度；对应追问会消失。
- 无 key / 模型失败 → 规则兜底（`mode=heuristic`, `degraded=true`）。

## 3. 真实职位详情

- API：`GET /api/v1/job/posts/<jobId>?portal_type=3&with_recommend=true`，响应 `data.job_post_detail`。
- DOM：`.job-title`、`.block-title`（职位描述/职位要求）。
- 主世界 hook 在 `document_start` 捕获详情 API；content script 响应 `fitproof:job-detail`，DOM 兜底。
- 只发送与岗位相关的画像字段；**不发送姓名、电话、邮箱、证件号、住址**（`category=basic` 的事实被过滤）。

## 4. 验证记录

### 4.1 自动检查

```bash
corepack pnpm check
```

- typecheck / 构建通过；
- 测试：**79 项通过**
  - local-store 11
  - domain 24
  - extension 14
  - API 30（新增 4：JD 要求/四态/追问、否定回答、无证据降级、无 key 兜底）

### 4.2 真实职位详情 + 真实模型

使用真实公开职位详情：
`行业运营实习生（大家电） - 抖音电商运营`

```text
profile ready
detail title: 行业运营实习生（大家电） - 抖音电商运营
context: 当前页面 职位详情
diagnose started
diagnose stats: {
  "head":"13 条要求 · 覆盖 15%",
  "requirements":13,
  "states":["已匹配","待确认","证据不足","证据不足","不匹配","证据不足","证据不足","证据不足","待确认","待确认","证据不足","待确认","已匹配"],
  "followUps":5
}
follow-up submitted
after re-analysis: {
  "coverage":"证据覆盖度15%",
  "states":["已匹配","待确认","证据不足","证据不足","不匹配","证据不足","证据不足","已匹配","待确认","不匹配","不匹配","证据不足","待确认"],
  "followUps":6
}
```

- 13 条要求、四态齐全、5 个追问；
- 回答追问后重新匹配，部分要求从“证据不足”变为“已匹配”/“不匹配”；
- 截图：`docs/assets/m3-diagnose.png`、`docs/assets/m3-followup.png`。

## 5. 已知限制

- 模型分析约 10–60 秒；API 超时 150 秒、客户端 180 秒。
- 覆盖率取决于画像事实完整度；只确认了少量事实时覆盖度会偏低。
- 追问回答作为已确认证据写入加密资料库；不会自动提交给招聘方。
- 材料 diff / 开放题属于 M4；网申填写属于 M5。

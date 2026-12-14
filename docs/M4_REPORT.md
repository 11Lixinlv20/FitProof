# FitProof M4 验收报告

> 验收日期：2026-12-11  
> 范围：岗位简历 diff、开放题草稿、HTML 预览 + 浏览器打印 PDF。  
> 前置：[M0](M0_REPORT.md) · [M1](M1_REPORT.md) · [M1.5](M1_5_REPORT.md) · [M2](M2_REPORT.md) · [M3](M3_REPORT.md)

## 1. 目标与结果

| 目标 | 结果 |
|---|---|
| 岗位简历 diff | ✅ 基于已确认事实生成 before/after 定制表达，逐条带证据 ID |
| 开放题草稿 | ✅ 3 个常见问题（自我介绍/为什么申请/职业规划），可编辑、复制 |
| 不虚构 | ✅ 只使用已确认事实；缺口单独列出，不写进简历 |
| HTML 预览 | ✅ 独立预览页，A4 版式 |
| 浏览器打印 PDF | ✅ 预览页「打印 / 保存 PDF」调用浏览器打印 |
| 加密存储 | ✅ 材料写入 `material:<jobId>` |
| 真实职位详情 | ✅ 真实详情页 + 真实模型生成 9 条 diff / 3 个开放题 |

## 2. API 契约

```http
POST /v1/material/generate
```

请求：

```json
{
  "job": { "job_id": "...", "title": "...", "description": "...", "requirements": "...", "...": "..." },
  "profile": { "degree": "本科", "skills": ["..."], "...": "..." },
  "facts": [
    { "fact_id": "f1", "category": "experience", "label": "实习经历", "value": "...", "quote": "..." }
  ],
  "analysis": {
    "requirements": [],
    "matches": [],
    "follow_ups": [],
    "coverage": 15,
    "degraded": false,
    "mode": "ai",
    "warnings": [],
    "generated_at": "..."
  }
}
```

响应：

```json
{
  "job_id": "...",
  "diff": [
    {
      "section": "experience",
      "before": "校园活动运营实习，负责社群招募",
      "after": "校园活动运营实习：负责社群招募与渠道跟踪，支撑活动转化",
      "evidence_ids": ["f2"],
      "reason": "贴合活动运营要求"
    }
  ],
  "open_questions": [
    { "question": "请做一次自我介绍。", "answer": "...", "evidence_ids": ["f1", "f2"] }
  ],
  "tailored_resume": {
    "name": null,
    "headline": "产品运营实习生",
    "summary": "...",
    "contact": { "phone": null, "email": null, "location": null },
    "education": [],
    "experiences": [],
    "projects": [],
    "skills": [],
    "preferences": []
  },
  "gaps": [
    { "requirement_id": "req-3", "text": "SQL 使用能力", "reason": "未检索到 SQL 证据" }
  ],
  "degraded": false,
  "mode": "ai",
  "warnings": [],
  "generated_at": "..."
}
```

- 未知 `evidence_ids` 会被过滤；`name/contact` 由客户端从本地画像补齐，模型不返回联系方式。
- `gaps` 只保留硬性/优先条件，以及有部分证据的核心要求；核心职责没有对应经历不会刷屏。
- 无 key / 模型失败 → 规则兜底（`mode=heuristic`, `degraded=true`）。

## 3. HTML 预览 / 打印

- 新增 `preview.html` + `src/pages/ResumePreview.tsx`。
- 侧边栏「预览 / 打印 PDF」将材料写入 `chrome.storage.session`（随机 token），打开 `preview.html?token=...`。
- 预览页 A4 版式，打印时隐藏工具栏；点击「打印 / 保存 PDF」使用浏览器打印。
- 不生成服务端 PDF，避免额外依赖；用户可选择系统「另存为 PDF」。

## 4. 验证记录

### 4.1 自动检查

```bash
corepack pnpm check
```

- typecheck / 构建通过；
- 测试：**81 项通过**
  - local-store 11
  - domain 24
  - extension 14
  - API 32（新增 3：材料 diff/开放题/gaps、未知证据过滤、无 key 兜底）

### 4.2 真实职位详情 + 真实模型

`行业运营实习生（大家电） - 抖音电商运营`：

```text
profile ready
diagnose done
material generation started
material stats: {
  "diff": 9,
  "questions": 3,
  "error": null,
  "head": "9 条定制"
}
preview stats: {
  "title": "林禾 · FitProof",
  "name": "林禾",
  "sections": ["教育经历","实习 / 工作经历","项目经历","专业技能","求职意向"],
  "printButton": ["打印 / 保存 PDF","关闭"]
}
```

- 9 条 diff、3 个开放题；
- 缺口提示不会写入简历；
- 预览页姓名/章节/打印按钮正常；
- 截图：`docs/assets/m4-material.png`、`docs/assets/m4-preview.png`。

## 5. 已知限制

- 模型改写可能保留原句；可在开放题和 diff 上手动编辑后再导出。
- 预览依赖 `chrome.storage.session`；浏览器重启/清理后 token 失效，重新生成即可。
- 材料生成约 10–60 秒；API 超时 150 秒、客户端 180 秒。
- 网申填写/回读属于 M5；投递记录属于 P1。

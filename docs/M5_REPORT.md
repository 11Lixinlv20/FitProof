# FitProof M5 验收报告

> 验收日期：2026-12-12  
> 范围：网申表单扫描、字段映射、用户批准、填写、逐字段回读；不自动提交。  
> 前置：[M0](M0_REPORT.md) · [M1](M1_REPORT.md) · [M1.5](M1_5_REPORT.md) · [M2](M2_REPORT.md) · [M3](M3_REPORT.md) · [M4](M4_REPORT.md)

## 1. 目标与结果

| 目标 | 结果 |
|---|---|
| 表单扫描 | ✅ 原生 input/textarea/select/radio/checkbox；标签、必填、选项、当前值、稳定选择器 |
| 字段映射 | ✅ 姓名/电话/邮箱/学历/学校/专业/毕业年份/政治面貌/技能/经历/项目/意向/开放题 |
| 用户批准 | ✅ 逐字段可编辑、勾选批准；默认只批准高置信字段 |
| 填写 | ✅ 原生 setter + input/change 事件，兼容 React 受控组件 |
| 回读 | ✅ 逐字段回读，标记已回读/失败/人工/未批准 |
| 不自动提交 | ✅ 不点击 submit；提交始终由本人完成 |
| 自定义控件 | ✅ 标记「人工」，不伪装成已填写 |
| 加密存储 | ✅ 材料/开放题来自 `material:<jobId>`；不发送表单到模型 |

## 2. 数据契约

```ts
FormField = {
  field_id, label, name, type, required, options,
  value, selector, control: "native" | "custom", placeholder
}

FormFillPlan = {
  job_id, fields: FieldMapping[], generated_at
}

FieldMapping = {
  field_id, label, value, source: "profile"|"material"|"user"|"manual",
  confidence, status: "fill"|"review"|"manual", reason?
}

FormFillResult = {
  results: [{ field_id, status: "filled"|"verified"|"failed"|"manual"|"skipped", value, message? }],
  verified, failed, manual, skipped, generated_at
}
```

## 3. 映射规则

`packages/domain/src/forms.ts`：

- 姓名 / 手机 / 邮箱 → 高置信、可填；
- 身份证 / 住址 / 政治面貌 → 审核（敏感字段，本人确认）；
- 学历 / 专业 / 学校 / 毕业年份 → 可填；
- 技能 / 教育 / 实习 / 项目 / 求职意向 → 可填；
- 开放题 → 从 M4 材料草稿映射，审核；
- select/radio：选项中没有完全匹配值 → 审核，不硬写；
- file / 自定义控件 / checkbox → 人工；
- 未知字段 → 人工。

## 4. 扫描与填写

`apps/extension/src/content/index.ts`：

- 扫描原生控件，跳过 hidden/password/submit/button/reset；
- 标签来源：`label[for]` → `aria-labelledby` → `aria-label` → `.atsx-form-item-label` 内的 `label/span` → 前置 label/span → name/id；**不会使用 placeholder 当字段名**；
- 字段名优先取真实标签（如「内推码」「姓名」），找不到时显示 `未命名字段（name）`，不会把「请输入…」当标签；
- 选择器：id → 唯一 name → 路径；
- 填写使用原型 setter + `input`/`change` 事件，兼容 React 受控输入；
- radio/checkbox 按 value/label 点击；select 按 option 文本/value 选择；
- 回读比较当前值与计划值，不一致标记失败；
- **从不查找/点击提交按钮**。

## 5. 侧边栏

- 「扫描」：显示可填/待确认/人工统计，逐字段编辑与批准。
- 「填写」：只填写已批准且有值的原生字段。
- 「回读」：逐字段状态、复制报告、重新回读；显示人工/未批准字段。
- 「开始网申」不拼 URL：点击页面真实「投递」按钮，由站点自己创建投递并跳转 `/resume/<jobId>/apply`；未登录会先跳登录。
- 提示：扩展只填写，不自动提交。

## 6. 验证记录

```bash
corepack pnpm check
```

- typecheck / 构建通过；
- 测试：**87 项通过**
  - local-store 11
  - domain 30（新增 6：表单映射、选项匹配、敏感字段、开放题、填充项、统计）
  - extension 14
  - API 32
- 浏览器端表单 E2E 未在本轮完成（fixture 脚本被中断）；需要按下方手工步骤在真实登录态页面复验。

### 手工验收步骤

1. 启动 API、重新加载扩展；
2. 完成简历画像、诊断、材料生成；
3. 打开字节校招网申表单页；
4. 侧边栏「扫描」→ 检查字段映射；
5. 逐字段确认/编辑，勾选批准；
6. 点「批准并填写」→ 检查页面输入值；
7. 「回读」→ 检查已回读/失败/人工；
8. 确认扩展**没有点击提交**，由本人提交。

## 7. 已知限制

- 自定义下拉/富文本/文件上传标记人工，不自动操作。
- iframe 内表单只扫描当前文档，会给出警告。
- 日期字段需要完整 `YYYY-MM-DD`；只有年份时标记审核。
- 真实站点 DOM 改版时，标签/选择器可能需要调整；集中在 `content/index.ts` 的 `scanForm`。
- 不自动提交、不绕过登录/验证码。

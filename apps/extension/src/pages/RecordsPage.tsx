import { EmptyState, PageHeader, StatusPill } from "../components/ui";

export function RecordsPage() {
  return (
    <>
      <PageHeader
        eyebrow="P1 · 投递管理"
        title="投递记录与进度复盘。"
        description="MVP 不实现投递记录；P1 将提供岗位、状态、时间、填写报告与复盘。当前只保留入口。"
        actions={<StatusPill tone="neutral">P1</StatusPill>}
      />
      <EmptyState
        icon="clock"
        title="投递记录尚未启用"
        description="MVP 到「用户本人提交」为止。P1 再接入投递记录、状态跟踪与复盘；扩展不会替你提交申请。"
      />
    </>
  );
}

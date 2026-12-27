const labels: Record<string, string> = {
  PENDING: "正在处理",
  NOT_SENT: "未发送",
  REJECTED: "已拒绝",
  UNCONFIRMED: "结果未确认",
  ACCEPTED: "已受理",
  APPROVING: "批准中",
  SUBMITTING: "提交中",
  APPROVED: "已批准",
  QUOTED: "已报价",
};
export const requestStatusLabel = (status: string) => labels[status] || status;

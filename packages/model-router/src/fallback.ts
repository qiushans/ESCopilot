import type { ESCopilotMode, ModelTaskResponse } from "@escopilot/shared";

export function fallbackResponse(mode: ESCopilotMode, reason: string): ModelTaskResponse {
  const common = [
    { label_zh: "请重复", english: "Could you please repeat that more slowly?", tone: "clarify" as const },
    { label_zh: "请简单解释", english: "Could you explain that in simpler terms?", tone: "clarify" as const },
  ];
  const specific: Record<ESCopilotMode, ModelTaskResponse["reply_options"]> = {
    builder: [
      { label_zh: "要求书面明细", english: "Could you please send that in writing with the cost breakdown and timeline impact?", tone: "conservative" },
      { label_zh: "暂不口头同意", english: "I’d like to review it in writing before I agree.", tone: "firm" },
    ],
    lawyer: [
      { label_zh: "要求书面建议", english: "Could you please send that advice to me in writing?", tone: "conservative" },
      { label_zh: "确认前先理解", english: "I don’t want to confirm anything until I fully understand it.", tone: "firm" },
    ],
    accountant: [
      { label_zh: "要求书面税务说明", english: "Could you please send me the tax implications in writing?", tone: "conservative" },
      { label_zh: "需要时间确认", english: "I need some time to review this before confirming.", tone: "conservative" },
    ],
    doctor: [
      { label_zh: "请写下诊断/药名", english: "Could you please write down the diagnosis, medication name, dosage, and follow-up instructions?", tone: "conservative" },
      { label_zh: "询问危险症状", english: "What symptoms should I watch out for, and when should I seek urgent help?", tone: "neutral" },
    ],
    "court-safe": [
      { label_zh: "请求重复", english: "Your Honour, I did not fully understand. Could it please be repeated more slowly?", tone: "clarify" },
      { label_zh: "请求翻译", english: "Your Honour, I may need an interpreter because I am not confident I understand everything in English.", tone: "conservative" },
    ],
    general: [
      { label_zh: "要求书面确认", english: "Could you please send that to me in writing?", tone: "conservative" },
      { label_zh: "需要时间", english: "I need some time to review this before I confirm.", tone: "conservative" },
    ],
  };
  return {
    summary_zh: `模型暂时不可用或输出无效：${reason}`,
    key_terms: [],
    risk_level: "medium",
    risk_notes_zh: "当前使用保守兜底回复。重要事项请要求对方书面确认。",
    reply_options: [...common, ...specific[mode]].slice(0, 6),
  };
}

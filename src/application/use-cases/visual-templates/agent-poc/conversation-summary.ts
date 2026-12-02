export const DEFAULT_CONVERSATION_SUMMARY_THRESHOLD = 200_000;
export const CONVERSATION_SUMMARY_KEEP_LAST = 20;

export type ConversationContextSummary = {
  version: 1;
  thresholdTokens: number;
  summarizedUntil: string | null;
  userRequests: Array<{
    order: number;
    text: string;
    status: "done" | "failed" | "partial" | "pending";
  }>;
  completed: string[];
  notCompleted: string[];
  errorsToAvoid: Array<{
    error: string;
    why: string;
    howToAvoid: string;
  }>;
  decisions: string[];
  constraints: string[];
  importantRefs: string[];
  lastRequest: string | null;
  text: string;
  updatedAt: string;
};

export function estimateConversationTokens(messages: Array<{ content: string }>): number {
  const characters = messages.reduce((total, message) => total + message.content.length, 0);
  return Math.ceil(characters / 4);
}

export function shouldSummarizeConversation(
  messages: Array<{ content: string }>,
  thresholdTokens = DEFAULT_CONVERSATION_SUMMARY_THRESHOLD,
): boolean {
  if (messages.length <= CONVERSATION_SUMMARY_KEEP_LAST) return false;
  return estimateConversationTokens(messages) >= thresholdTokens;
}

export function conversationMessagesToSummarize(
  messages: Array<{ content: string; id?: string }>,
): Array<{ content: string; id?: string }> {
  return messages.slice(0, Math.max(0, messages.length - CONVERSATION_SUMMARY_KEEP_LAST));
}

export function estimateConversationContextTokens(
  messages: Array<{ content: string }>,
  summary: ConversationContextSummary | null,
): number {
  const recent = messages.slice(-CONVERSATION_SUMMARY_KEEP_LAST);
  const summaryMessage = summary?.text.trim() ? [{ content: summary.text }] : [];
  return estimateConversationTokens([...summaryMessage, ...recent]);
}

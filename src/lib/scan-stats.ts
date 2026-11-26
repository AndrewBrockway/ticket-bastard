import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/** Which step of reading an email failed. Stored on processed_messages.error_kind. */
export type ErrorKind = "fetch" | "model" | "schema" | "persist";

/** Running totals for one scan run. Counts only: nothing here identifies a user or an email. */
export type ScanStats = {
  claudeCalls: number;
  inputTokens: number;
  outputTokens: number;
  claudeMs: number;
  errorKinds: Partial<Record<ErrorKind, number>>;
};

export const emptyStats = (): ScanStats => ({ claudeCalls: 0, inputTokens: 0, outputTokens: 0, claudeMs: 0, errorKinds: {} });

const store = new AsyncLocalStorage<ScanStats>();

/** Everything `fn` does adds to `stats`. Outside a collected run the note functions do nothing. */
export function collectStats<T>(stats: ScanStats, fn: () => Promise<T>): Promise<T> {
  return store.run(stats, fn);
}

export function noteClaudeCall(ms: number, usage?: { input_tokens: number; output_tokens: number }) {
  const s = store.getStore();
  if (!s) return;
  s.claudeCalls++;
  s.claudeMs += Math.round(ms);
  s.inputTokens += usage?.input_tokens ?? 0;
  s.outputTokens += usage?.output_tokens ?? 0;
}

export function noteError(kind: ErrorKind) {
  const s = store.getStore();
  if (s) s.errorKinds[kind] = (s.errorKinds[kind] ?? 0) + 1;
}

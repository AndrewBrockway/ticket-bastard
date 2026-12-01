import "server-only";
import { getDb, schema } from "@/db";

export type AiUsage = {
  userId?: string | null;
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  withPdf?: boolean;
  outcome?: string | null;
};

/**
 * Records one Claude call for cost tracking (token counts only, never email content).
 * Best effort: a failure here must never break a scan, so it is swallowed and logged without detail.
 */
export async function recordAiUsage(u: AiUsage): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(schema.aiUsage).values({
      userId: u.userId ?? null,
      purpose: u.purpose,
      model: u.model,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      withPdf: u.withPdf ?? false,
      outcome: u.outcome ?? null,
    });
  } catch {
    console.error("ai_usage: could not record usage");
  }
}

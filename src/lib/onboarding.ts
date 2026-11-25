import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";

/** Marks first-run setup as done. Safe to call again: the first time wins. */
export async function finishOnboarding(userId: string) {
  const db = await getDb();
  await db
    .update(schema.users)
    .set({ onboardedAt: new Date() })
    .where(and(eq(schema.users.id, userId), isNull(schema.users.onboardedAt)));
}

/**
 * Where a mailbox connection returns to. Only the welcome screen can be asked for by name,
 * so a crafted link can't send someone anywhere else after Google or Microsoft.
 */
export const connectReturn = (next: string | null | undefined) => (next === "/welcome" ? "/welcome" : "/mailboxes");

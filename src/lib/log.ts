/**
 * What is safe to log about a failure: its type and any status or code.
 * Never the message, which can quote an email address, a subject or text from an email.
 */
export function describeError(e: unknown): string {
  if (!(e instanceof Error)) return "unknown error";
  const { status, code } = e as { status?: unknown; code?: unknown };
  const extra = [status, code].filter((v) => typeof v === "string" || typeof v === "number");
  return extra.length ? `${e.name} (${extra.join(", ")})` : e.name;
}

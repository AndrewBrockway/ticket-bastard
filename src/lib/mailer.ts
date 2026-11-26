import "server-only";
import { env } from "./env";

/**
 * Postmark refused an email. Carries the HTTP status and Postmark's own error code, and not its message,
 * which can quote the recipient's address and would end up in the log.
 */
export class MailError extends Error {
  name = "MailError";
  constructor(
    readonly status: number,
    readonly code?: number,
  ) {
    super(`Postmark ${status}${code ? `, code ${code}` : ""}`);
  }
}

type Mail ={ to: string; subject: string; text: string; html: string };

/** Sends a transactional email through Postmark. Without a token (local), prints it instead. */
export async function sendMail(m: Mail): Promise<void> {
  const token = env.postmarkToken();
  if (!token) {
    if (process.env.NODE_ENV === "production") throw new Error("POSTMARK_SERVER_TOKEN is not set");
    console.log(`\n[mail] to ${m.to}: ${m.subject}\n${m.text}\n`);
    return;
  }
  const res = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "x-postmark-server-token": token },
    body: JSON.stringify({
      From: env.mailFrom(),
      To: m.to,
      Subject: m.subject,
      TextBody: m.text,
      HtmlBody: m.html,
      MessageStream: "outbound",
      TrackLinks: "None",
      TrackOpens: false,
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { ErrorCode?: unknown } | null;
    throw new MailError(res.status, typeof body?.ErrorCode === "number" ? body.ErrorCode : undefined);
  }
}

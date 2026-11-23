import "server-only";
import { env } from "./env";

type Mail = { to: string; subject: string; text: string; html: string };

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
  if (!res.ok) throw new Error(`Postmark ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

import { NextResponse, after, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { noticeDroppedForward, storeInbound, type PostmarkInbound } from "@/lib/inbound";
import { processMessage } from "@/lib/capture";
import { describeError } from "@/lib/log";

export const maxDuration = 300;

/**
 * Postmark inbound webhook. Configure the URL as https://postmark:SECRET@YOUR-APP/api/inbound.
 * Replies quickly and reads the email afterwards, so Postmark never times out and retries.
 */
export async function POST(req: NextRequest) {
  const secret = env.inboundWebhookSecret();
  if (!secret || !passwordMatches(req.headers.get("authorization"), secret)) {
    return new NextResponse("Unauthorised", { status: 401 });
  }
  let payload: PostmarkInbound;
  try {
    payload = (await req.json()) as PostmarkInbound;
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const result = await storeInbound(payload);
  // Rejections still get a 200: retrying won't change the answer.
  if (result.status === "rejected") {
    // The reason only: never the sender or anything from the email.
    console.warn(`inbound dropped: ${result.reason}`);
    const wrong = result.wrongSender;
    if (wrong) {
      after(async () => {
        try {
          await noticeDroppedForward(wrong.userId, wrong.sender);
        } catch (e) {
          console.error(`inbound notice failed: ${describeError(e)}`);
        }
      });
    }
    return NextResponse.json({ status: result.status, reason: result.reason });
  }
  if (result.status !== "stored") return NextResponse.json(result);

  after(async () => {
    try {
      // force: someone chose to forward this, so skip the marketing filter.
      await processMessage(result.userId, result.messageId, new Date(), true);
    } catch (e) {
      console.error(`inbound processing failed: ${describeError(e)}`);
    }
  });
  return NextResponse.json(result);
}

function passwordMatches(header: string | null, secret: string) {
  if (!header?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  const a = Buffer.from(password);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

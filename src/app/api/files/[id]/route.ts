import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { currentUserId } from "@/lib/session";
import { bookingFor } from "@/lib/queries";
import { getAttachment } from "@/lib/mail";

/**
 * Streams a ticket file from the buyer's Gmail, or from the copy kept when it was forwarded in.
 * Only the buyer, or someone holding a ticket on the same booking, can download it.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/files/[id]">) {
  const { id } = await ctx.params;
  const userId = await currentUserId();
  if (!userId) return new NextResponse("Sign in first", { status: 401 });
  const db = await getDb();
  const [file] = await db.select().from(schema.ticketFiles).where(eq(schema.ticketFiles.id, id));
  if (!file) return new NextResponse("Not found", { status: 404 });
  const view = await bookingFor(userId, file.bookingId);
  if (!view || (!view.isOwner && view.myTicketIds.length === 0)) {
    return new NextResponse("Only the buyer and ticket holders can open this", { status: 403 });
  }
  const data = await getAttachment(view.booking.ownerId, file.messageId, file.attachmentId);
  const type = file.fileName.toLowerCase().endsWith(".pkpass")
    ? "application/vnd.apple.pkpass"
    : file.fileName.toLowerCase().endsWith(".pdf")
      ? "application/pdf"
      : file.mimeType || "application/octet-stream";
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "content-type": type,
      "content-disposition": `inline; filename="${file.fileName.replace(/"/g, "")}"`,
      "cache-control": "private, no-store",
    },
  });
}

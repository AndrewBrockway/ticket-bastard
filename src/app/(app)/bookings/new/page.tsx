import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { canonicalProvider } from "@/lib/text";
import { ActionForm, Submit } from "@/components/action-form";
import { addManualBooking } from "@/app/actions";

type Draft = {
  title: string;
  date: string;
  doors: string;
  venue: string;
  city: string;
  quantity: string;
  total: string;
  provider: string;
  orderRef: string;
};

const EMPTY: Draft = { title: "", date: "", doors: "", venue: "", city: "", quantity: "2", total: "", provider: "", orderRef: "" };

export default async function NewBookingPage({ searchParams }: PageProps<"/bookings/new">) {
  const user = await requireUser();
  const { from } = await searchParams;
  const messageId = typeof from === "string" && /^[0-9a-f]{8,32}$/i.test(from) ? from : null;

  let draft = EMPTY;
  let subject: string | null = null;
  let note: string | null = null;
  if (messageId) {
    const db = await getDb();
    const [logged] = await db
      .select()
      .from(schema.processedMessages)
      .where(and(eq(schema.processedMessages.userId, user.id), eq(schema.processedMessages.messageId, messageId)));
    if (logged) {
      subject = logged.subject;
      try {
        const { draftFromEmail } = await import("@/lib/capture");
        const { msg, x } = await draftFromEmail(user.id, messageId);
        draft = {
          title: x.event?.title ?? "",
          date: x.event?.date ?? "",
          doors: x.event?.doors_time ?? x.event?.start_time ?? "",
          venue: x.event?.venue_name ?? "",
          city: x.event?.venue_city ?? "",
          quantity: String(x.quantity ?? x.resale?.quantity ?? 1),
          total: x.total_pence != null ? (x.total_pence / 100).toFixed(2) : "",
          provider: x.provider ? canonicalProvider(x.provider, msg.from) : "",
          orderRef: x.order_ref ?? "",
        };
        note = "We filled in what we could read from the email and its tickets. Check it and fill the gaps.";
      } catch {
        note = "We couldn't read the email just now. Fill the details in yourself; its ticket files will still be attached.";
      }
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <Link href="/dashboard" className="link text-sm">
        All gigs
      </Link>
      <div>
        <h1 className="text-4xl font-extrabold">Add a gig</h1>
        <p className="mt-2 text-muted">
          For tickets bought somewhere the app can&apos;t see: on the door, from a friend, or an email you&apos;ve since deleted.
        </p>
      </div>

      {subject && (
        <div className="panel">
          <p className="text-sm text-muted">From the email</p>
          <p className="font-semibold">{subject}</p>
          {note && <p className="mt-2 text-sm text-muted">{note}</p>}
        </div>
      )}

      <ActionForm action={addManualBooking} className="panel space-y-4">
        {messageId && subject && <input type="hidden" name="messageId" value={messageId} />}
        <Field name="title" label="Gig or event" value={draft.title} required placeholder="e.g. Simple Things Festival" />
        <div className="grid grid-cols-2 gap-3">
          <Field name="date" label="Date" type="date" value={draft.date} required />
          <Field name="doors" label="Doors (optional)" type="time" value={draft.doors} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field name="venue" label="Venue" value={draft.venue} placeholder="e.g. Bristol Beacon" />
          <Field name="city" label="Town or city" value={draft.city} placeholder="e.g. Bristol" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field name="quantity" label="Number of tickets" type="number" value={draft.quantity} required />
          <Field name="total" label="Total paid, fees included (£)" value={draft.total} placeholder="0.00" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field name="provider" label="Bought from" value={draft.provider} placeholder="e.g. Bristol Beacon" />
          <Field name="orderRef" label="Order reference (optional)" value={draft.orderRef} />
        </div>
        <p className="text-sm text-muted">You get the first ticket. Assign the rest once it&apos;s saved, and the ledger works out who owes what.</p>
        <Submit className="btn btn-pink" pendingText="Adding...">
          Add gig
        </Submit>
      </ActionForm>
    </main>
  );
}

function Field({
  name,
  label,
  value,
  type = "text",
  required,
  placeholder,
}: {
  name: string;
  label: string;
  value: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-muted">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={value}
        required={required}
        placeholder={placeholder}
        min={type === "number" ? 1 : undefined}
        max={type === "number" ? 20 : undefined}
        inputMode={name === "total" ? "decimal" : undefined}
        className="field mt-1"
      />
    </label>
  );
}

/**
 * End-to-end test of capture, allocation, ledger, circle visibility, resale and change handling
 * against an in-memory PGlite database. No Google or Anthropic calls: extractions are fixtures
 * shaped like real UK ticket emails.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.APP_SECRET = "test";

const { getDb, schema } = await import("../src/db");
const { upsertUser, ensureSelfPerson } = await import("../src/lib/users");
const { applyExtraction, findOrCreatePerson } = await import("../src/lib/persist");
const { normalise, looksLikeMarketing, needsReview } = await import("../src/lib/extract");
const { htmlToText } = await import("../src/lib/gmail");
const { syncLedgerForTicket, balancesFor, markPaid } = await import("../src/lib/ledger");
const { createInvite, acceptInvite, myCircle } = await import("../src/lib/circle");
const { visibleBookings, todosFor } = await import("../src/lib/queries");
const { canonicalProvider, titleSimilarity, stageFor } = await import("../src/lib/text");
const { encrypt, decrypt } = await import("../src/lib/crypto");

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const msg = (id: string, from: string, subject: string, attachments: { fileName: string }[] = []) => ({
  id,
  from,
  subject,
  attachments: attachments.map((a, i) => ({ attachmentId: `att-${id}-${i}`, fileName: a.fileName, mimeType: "application/octet-stream", size: 1000 })),
});

const futureDate = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const GIG = futureDate(40);

console.log("Pure helpers");

await test("marketing filter catches promos, keeps real ticket mail", () => {
  for (const s of ["Second Release - 20% OFF Festival Tickets", "Payday = adventure fund. Save 10% on tickets", "Pre-Sale Ticket Links", "Green Man 2027 Tickets Are Coming - Set Up Your Citizen Ticket Account Now!"])
    assert.equal(looksLikeMarketing(s), true, s);
  for (const s of ["Important: Your Ticket Has Sold [0013M24X6]", "Your tickets are ready", "The History of Jungle - E-Ticket Order 127640415", "Your Panic Shack (Matinee 14+) tickets, order 8999-1922-4724"])
    assert.equal(looksLikeMarketing(s), false, s);
});

await test("provider names are canonical across forwards and resellers", () => {
  assert.equal(canonicalProvider("Gigantic Tickets"), "Gigantic");
  assert.equal(canonicalProvider(null, "donotreply@seetickets.com"), "See Tickets");
  assert.equal(canonicalProvider("DICE"), "DICE");
  assert.equal(canonicalProvider(null, "notifications@twickets.co.uk"), "Twickets");
});

await test("resale emails match bookings despite billing differences", () => {
  assert.ok(titleSimilarity("Panic Shack (Matinee 14+)", "Panic Shack") >= 0.8);
  assert.ok(titleSimilarity("The History of Jungle", "History Of Jungle") >= 0.8);
  assert.ok(titleSimilarity("Metallica", "Panic Shack") < 0.5);
});

await test("normalise derives per-ticket price and flags bad dates", () => {
  const n = normalise({ kind: "purchase", event: { title: "X", artists: [], date: "31/10/2026" }, quantity: 4, total_pence: 9550, order_fees_pence: 150, confidence: 0.9, uncertain_fields: [] });
  assert.equal(n.price_per_ticket_pence, 2350);
  assert.equal(n.event?.date, null);
  assert.ok(needsReview(n));
});

await test("html receipts flatten to readable text with useful links kept", () => {
  const t = htmlToText('<table><tr><td>4x</td><td>General Admission</td><td>&pound;23.50</td></tr></table><a href="https://x.com/dl">Download your tickets</a><a href="https://track.me">Facebook</a>');
  assert.match(t, /£23\.50/);
  assert.match(t, /Download your tickets \[https:\/\/x\.com\/dl\]/);
  assert.doesNotMatch(t, /track\.me/);
});

await test("lifecycle stages follow T-14 and T-7", () => {
  assert.equal(stageFor(30), "booked");
  assert.equal(stageFor(14), "decide");
  assert.equal(stageFor(7), "prepare");
  assert.equal(stageFor(0), "today");
  assert.equal(stageFor(-1), "done");
});

await test("tokens round-trip through encryption", async () => {
  const c = await encrypt("refresh-token-123");
  assert.notEqual(c, "refresh-token-123");
  assert.equal(await decrypt(c), "refresh-token-123");
});

console.log("Lifecycle on a database");

const db = await getDb();

await test("every table has Row Level Security switched on", async () => {
  const { sql } = await import("drizzle-orm");
  const res = await db.execute(
    sql`select c.relname as name, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`,
  );
  const rows = ((res as unknown as { rows?: { name: string; rls: boolean }[] }).rows ?? (res as unknown as { name: string; rls: boolean }[]));
  assert.ok(rows.length >= 17, "expected the app's tables");
  const open = rows.filter((r) => !r.rls).map((r) => r.name);
  assert.deepEqual(open, [], `RLS missing on: ${open.join(", ")}. Add .enableRLS() to the table in src/db/schema.ts and run npm run db:generate.`);
});

const andy = await upsertUser({ email: "andy@example.com", name: "Andy Brockway" });
const john = await upsertUser({ email: "john@example.com", name: "John" });
let bookingId = "";

await test("a Gigantic receipt becomes a booking with four tickets, buyer on the first", async () => {
  const x = normalise({
    kind: "purchase",
    provider: "Gigantic",
    order_ref: "8999-1922-4724",
    event: { title: "Panic Shack (Matinee 14+)", artists: ["Panic Shack"], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", venue_postcode: "CF10 1BR", date: GIG, doors_time: "14:00" },
    quantity: 4,
    ticket_type: "General Admission",
    price_per_ticket_pence: 2350,
    face_value_per_ticket_pence: 2000,
    order_fees_pence: 150,
    total_pence: 9550,
    currency: "GBP",
    confidence: 0.95,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m1", "customerservices@gigantic.com", "Your Panic Shack tickets"), x);
  assert.equal(r.outcome, "booking");
  bookingId = r.bookingId!;
  const ts = await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId));
  assert.equal(ts.length, 4);
  const allocs = await db.select().from(schema.allocations);
  assert.equal(allocs.length, 1);
});

await test("a forwarded copy of the same order is recognised as a duplicate", async () => {
  const x = normalise({
    kind: "purchase",
    provider: "Gigantic Tickets",
    order_ref: "8999 1922 4724",
    event: { title: "Panic Shack (Matinee 14+)", artists: [], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", date: GIG },
    quantity: 4,
    total_pence: 9550,
    confidence: 0.9,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m1-fwd", "andy@example.com", "Fwd: Your Panic Shack tickets"), x);
  assert.equal(r.outcome, "duplicate");
});

await test("John joins Andy's circle and both become linked contacts", async () => {
  const c = await myCircle(andy.id);
  const token = await createInvite(andy.id, c!.circle.id);
  const r = await acceptInvite(john.id, token);
  assert.equal(r.ok, true);
  const andysJohn = (await db.select().from(schema.people).where(eq(schema.people.ownerId, andy.id))).find((p) => p.linkedUserId === john.id);
  assert.ok(andysJohn, "Andy has John as a linked contact");
  const again = await acceptInvite(john.id, token);
  assert.equal(again.ok, false, "invite is single use");
});

await test("allocating Nicola, John and Gemma creates what each owes, fees shared", async () => {
  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId))).sort((a, b) => a.idx - b.idx);
  const nicola = await findOrCreatePerson(db, andy.id, "Nicola");
  const johnP = (await db.select().from(schema.people).where(eq(schema.people.ownerId, andy.id))).find((p) => p.linkedUserId === john.id)!;
  const gemma = await findOrCreatePerson(db, andy.id, "Gemma");
  const [hh] = await db.insert(schema.households).values({ ownerId: andy.id, name: "John and Gemma" }).returning();
  await db.update(schema.people).set({ householdId: hh.id }).where(eq(schema.people.id, gemma.id));
  await db.update(schema.people).set({ householdId: hh.id }).where(eq(schema.people.id, johnP.id));
  for (const [t, p] of [
    [ts[1], nicola],
    [ts[2], johnP],
    [ts[3], gemma],
  ] as const) {
    await db.insert(schema.allocations).values({ ticketId: t.id, personId: p.id, status: "going" });
    await syncLedgerForTicket(t.id);
  }
  const entries = await db.select().from(schema.ledgerEntries);
  assert.equal(entries.length, 3);
  assert.ok(entries.every((e) => e.amountPence === 2388), "9550 / 4 rounded");
  const andyBal = await balancesFor(andy.id);
  assert.equal(andyBal.reduce((n, b) => n + b.netPence, 0), 3 * 2388);
  assert.equal(andyBal.find((b) => b.party.userId === john.id)?.party.householdName, "John and Gemma");
});

await test("John sees Andy's booking, his own ticket, and that he owes Andy", async () => {
  const views = await visibleBookings(john.id);
  assert.equal(views.length, 1);
  assert.equal(views[0].isOwner, false);
  assert.equal(views[0].myTicketIds.length, 1);
  const bal = await balancesFor(john.id);
  assert.equal(bal.length, 1);
  assert.equal(bal[0].party.userId, andy.id);
  assert.equal(bal[0].netPence, -2388);
});

await test("hiding the booking from the circle still leaves it visible to ticket holders", async () => {
  await db.update(schema.bookings).set({ shared: false }).where(eq(schema.bookings.id, bookingId));
  const stranger = await upsertUser({ email: "stranger@example.com", name: "Stranger" });
  assert.equal((await visibleBookings(stranger.id)).length, 0, "not in circle: nothing visible");
  assert.equal((await visibleBookings(john.id)).length, 1, "John holds a ticket");
  await db.update(schema.bookings).set({ shared: true }).where(eq(schema.bookings.id, bookingId));
});

await test("John pays; his debt clears and Andy's balance updates", async () => {
  const bal = await balancesFor(john.id);
  await markPaid(john.id, bal[0].entries.map((e) => e.id), true);
  assert.equal((await balancesFor(john.id))[0].netPence, 0);
  assert.equal((await balancesFor(andy.id)).reduce((n, b) => n + b.netPence, 0), 2 * 2388);
});

await test("Gemma can't go: her ticket turns spare, her debt goes, and it shows as a to-do", async () => {
  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId))).sort((a, b) => a.idx - b.idx);
  await db.update(schema.allocations).set({ status: "not_going" }).where(eq(schema.allocations.ticketId, ts[3].id));
  await db.update(schema.tickets).set({ status: "spare" }).where(eq(schema.tickets.id, ts[3].id));
  await syncLedgerForTicket(ts[3].id);
  const open = (await db.select().from(schema.ledgerEntries)).filter((e) => !e.paidAt);
  assert.equal(open.length, 1, "only Nicola still owes");
  const views = await visibleBookings(andy.id);
  const shifted = views.map((v) => ({ ...v, stage: "decide" as const }));
  assert.ok(todosFor(shifted).some((t) => /spare/.test(t.text)));
});

await test("a Twickets sold email marks the spare sold and records proceeds", async () => {
  const x = normalise({
    kind: "resale_sold",
    provider: "Twickets",
    order_ref: "0013M24X6",
    event: { title: "Panic Shack", artists: [], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", date: GIG },
    resale: { platform: "Twickets", quantity: 1, price_per_ticket_pence: 2350, proceeds_pence: 2350 },
    confidence: 0.95,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m2", "notifications@twickets.co.uk", "Important: Your Ticket Has Sold [0013M24X6]"), x);
  assert.equal(r.outcome, "resale");
  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId))).sort((a, b) => a.idx - b.idx);
  assert.equal(ts[3].status, "sold", "the spare is the one sold");
  assert.equal(ts[0].status, "held", "the buyer's own ticket is untouched");
  const [sale] = await db.select().from(schema.resales);
  assert.equal(sale.proceedsPence, 2350);
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
  assert.equal(b.needsReview, false, "no guessing was needed");
});

await test("a second sale with everyone going takes the last ticket and asks for a check", async () => {
  const x = normalise({
    kind: "resale_sold",
    provider: "Twickets",
    event: { title: "Panic Shack", artists: [], date: GIG },
    resale: { quantity: 1, proceeds_pence: 2350 },
    confidence: 0.95,
    uncertain_fields: [],
  });
  await applyExtraction(andy.id, msg("m3", "notifications@twickets.co.uk", "Important: Your Ticket Has Sold"), x);
  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, bookingId))).sort((a, b) => a.idx - b.idx);
  assert.equal(ts[2].status, "sold");
  assert.equal(ts[0].status, "held");
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, bookingId));
  assert.equal(b.needsReview, true);
});

await test("a postponement moves the booking to the new date", async () => {
  const newDate = futureDate(80);
  const x = normalise({
    kind: "event_changed",
    provider: "Gigantic",
    order_ref: "8999-1922-4724",
    event: { title: "Panic Shack", artists: [], date: GIG },
    change: { type: "postponed", new_date: newDate, note: "Tickets remain valid" },
    confidence: 0.9,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m4", "customerservices@gigantic.com", "Event postponed"), x);
  assert.equal(r.outcome, "change");
  const [v] = await visibleBookings(andy.id, { bookingId });
  assert.equal(v.event.eventDate, newDate);
  assert.match(v.booking.statusNote ?? "", /postponed/);
});

await test("tickets sent by a friend become a transfer with the sender as a contact", async () => {
  const x = normalise({
    kind: "transfer_received",
    provider: "DICE",
    event: { title: "Some Band", artists: ["Some Band"], venue_name: "Tramshed", venue_city: "Cardiff", date: futureDate(20) },
    quantity: 2,
    transfer_from_name: "Jaz James",
    confidence: 0.9,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m5", "noreply@dice.fm", "Jaz James sent you tickets"), x);
  assert.equal(r.outcome, "transfer");
  const ppl = await db.select().from(schema.people).where(eq(schema.people.ownerId, andy.id));
  assert.ok(ppl.some((p) => p.name === "Jaz James"));
  assert.equal((await db.select().from(schema.ledgerEntries).where(eq(schema.ledgerEntries.bookingId, r.bookingId!))).length, 0, "transfers create no debt by themselves");
});

await test("PDF tickets attached to a See Tickets email are kept as pointers", async () => {
  const x = normalise({
    kind: "purchase",
    provider: "See Tickets",
    order_ref: "127640415",
    event: { title: "The History of Jungle", artists: [], venue_name: "DEPOT", venue_city: "Cardiff", date: futureDate(60), start_time: "14:00" },
    quantity: 2,
    price_per_ticket_pence: 3740,
    total_pence: 7580,
    order_fees_pence: 100,
    confidence: 0.95,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("m6", "donotreply@seetickets.com", "E-Ticket Order 127640415", [{ fileName: "127640415.pdf" }, { fileName: "logo.png" }]), x);
  const files = await db.select().from(schema.ticketFiles).where(eq(schema.ticketFiles.bookingId, r.bookingId!));
  assert.equal(files.length, 1);
  assert.equal(files[0].fileName, "127640415.pdf");
});

await test("marketing classified by the model is ignored", async () => {
  const r = await applyExtraction(andy.id, msg("m7", "x@y.com", "Merch order"), normalise({ kind: "not_a_ticket", reason: "merch", confidence: 0.9, uncertain_fields: [] }));
  assert.equal(r.outcome, "ignored");
});

await test("a resale email with no matching booking is reported, not dropped", async () => {
  const r = await applyExtraction(
    andy.id,
    msg("m8", "notifications@twickets.co.uk", "Your Ticket Has Sold"),
    normalise({ kind: "resale_sold", event: { title: "Unknown Act", artists: [], date: futureDate(5) }, resale: { quantity: 1 }, confidence: 0.9, uncertain_fields: [] }),
  );
  assert.equal(r.outcome, "unmatched");
});

await test("the buyer's self person exists exactly once", async () => {
  await ensureSelfPerson(andy.id);
  const selves = (await db.select().from(schema.people).where(eq(schema.people.ownerId, andy.id))).filter((p) => p.isSelf);
  assert.equal(selves.length, 1);
});

console.log("Fixes from real inbox misses");

await test("newsletter senders are filtered; real confirmations are not", () => {
  assert.equal(looksLikeMarketing("Sam Fender, The Wiggles, Hot Chip", "email@newsletter.eventim.co.uk"), true);
  assert.equal(looksLikeMarketing("So, how was it?", "gigs@mailer.dice.fm"), true);
  assert.equal(looksLikeMarketing("Tickets are about to go on sale for Kraftwerk", "no-reply@email.ticketmaster.co.uk"), true);
  assert.equal(looksLikeMarketing("You’re in! Your KRAFTWERK ticket confirmation", "no-reply@email.ticketmaster.co.uk"), false);
  assert.equal(looksLikeMarketing("Your order with order ID 656882103 is confirmed", "viagogo <automated@orders.viagogo.com>"), false);
  assert.equal(looksLikeMarketing("✅ Listed: your We're Gonna Do It Anyway! tickets.", "noreply@notify.tixel.com"), false);
});

await test("a viagogo order delivered later by DICE transfer stays one booking", async () => {
  const d = futureDate(15);
  const bought = await applyExtraction(
    andy.id,
    msg("v1", "viagogo <automated@orders.viagogo.com>", "Your order with order ID 656882103 is confirmed"),
    normalise({
      kind: "purchase",
      provider: "viagogo",
      order_ref: "656882103",
      event: { title: "Angine de Poitrine", artists: ["Angine de Poitrine"], venue_name: "The Prospect Building - Complex", date: d, doors_time: "19:00" },
      quantity: 2,
      total_pence: 11366,
      confidence: 0.9,
      uncertain_fields: [],
    }),
  );
  assert.equal(bought.outcome, "booking");
  const delivered = await applyExtraction(
    andy.id,
    msg("v2", "DICE <noreply@dice.fm>", "A seller sent you tickets"),
    normalise({
      kind: "transfer_received",
      provider: "DICE",
      event: { title: "Angine de Poitrine", artists: [], venue_name: "Complex", date: d },
      quantity: 2,
      transfer_from_name: "Tacor",
      confidence: 0.9,
      uncertain_fields: [],
    }),
  );
  assert.equal(delivered.outcome, "duplicate");
  assert.equal(delivered.bookingId, bought.bookingId);
});

await test("a friend's transfer for a gig bought at face value is still its own booking", async () => {
  const d = futureDate(16);
  await applyExtraction(
    andy.id,
    msg("f1", "customerservices@gigantic.com", "Your tickets"),
    normalise({ kind: "purchase", provider: "Gigantic", order_ref: "G-1", event: { title: "Shared Gig", artists: [], venue_name: "Tramshed", date: d }, quantity: 2, total_pence: 5000, confidence: 0.9, uncertain_fields: [] }),
  );
  const r = await applyExtraction(
    andy.id,
    msg("f2", "noreply@dice.fm", "John sent you a ticket"),
    normalise({ kind: "transfer_received", provider: "DICE", event: { title: "Shared Gig", artists: [], venue_name: "Tramshed", date: d }, quantity: 1, transfer_from_name: "John", confidence: 0.9, uncertain_fields: [] }),
  );
  assert.equal(r.outcome, "transfer");
});

await test("a Tixel listing billed by tour name matches the booking by date and venue", async () => {
  const d = futureDate(18);
  const b = await applyExtraction(
    andy.id,
    msg("t1", "customerservices@gigantic.com", "Your Panic Shack tickets"),
    normalise({
      kind: "purchase",
      provider: "Gigantic",
      order_ref: "8999-0000-0001",
      event: { title: "Panic Shack (Matinee 14+)", artists: ["Panic Shack"], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", date: d },
      quantity: 4,
      total_pence: 9550,
      confidence: 0.95,
      uncertain_fields: [],
    }),
  );
  const r = await applyExtraction(
    andy.id,
    msg("t2", "noreply@notify.tixel.com", "✅ Listed: your We're Gonna Do It Anyway! tickets."),
    normalise({
      kind: "resale_listed",
      provider: "Tixel",
      event: { title: "We're Gonna Do It Anyway!", artists: [], venue_name: "Clwb Ifor Bach", date: d },
      resale: { platform: "Tixel", quantity: 4 },
      confidence: 0.9,
      uncertain_fields: [],
    }),
  );
  assert.equal(r.outcome, "resale");
  assert.equal(r.bookingId, b.bookingId);
});

console.log("Full scan with Gmail and Claude stubbed");

await test("a scan reads Gmail, skips marketing, asks Claude, and stores the booking with its PDF", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const { storeTokens } = await import("../src/lib/google");
  const { scanUser } = await import("../src/lib/capture");
  const nic = await upsertUser({ email: "nicola@example.com", name: "Nicola" });
  await storeTokens(nic.id, { access_token: "at", expires_in: 3600, refresh_token: "rt" });

  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const gmailMsg = (id: string, subject: string, html: string, withPdf: boolean) => ({
    id,
    threadId: id,
    internalDate: String(Date.now()),
    snippet: subject,
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "Subject", value: subject },
        { name: "From", value: "See Tickets <donotreply@seetickets.com>" },
      ],
      parts: [
        { mimeType: "text/html", body: { data: b64(html) } },
        ...(withPdf ? [{ filename: "555.pdf", mimeType: "application/octet-stream", body: { attachmentId: "pdf-1", size: 2000 } }] : []),
      ],
    },
  });
  const modelCalls: { body: { tool_choice: unknown; messages: { content: string }[] } }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/gmail/v1/users/me/messages?")) {
      assert.match(decodeURIComponent(url), /from:seetickets/);
      return json({ messages: [{ id: "g2", threadId: "g2" }, { id: "g1", threadId: "g1" }] });
    }
    if (url.endsWith("/messages/g1?format=full"))
      return json(gmailMsg("g1", "Booking confirmation: Big Night Out - E-Ticket Order 555", "<p>2 x Standing &pound;30.00</p><p>Total &pound;61.00</p>", true));
    if (url.endsWith("/messages/g2?format=full")) return json(gmailMsg("g2", "Last chance: 20% off festival tickets", "<p>promo</p>", false));
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      modelCalls.push({ body });
      return json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
        content: [
          {
            type: "tool_use",
            id: "tu_1",
            name: "record_ticket_email",
            input: {
              kind: "purchase",
              provider: "See Tickets",
              order_ref: "555",
              event: { title: "Big Night Out", artists: ["Big Night Out"], venue_name: "Tramshed", venue_city: "Cardiff", date: futureDate(30), doors_time: "19:00" },
              quantity: 2,
              price_per_ticket_pence: 3000,
              order_fees_pence: 100,
              total_pence: 6100,
              confidence: 0.93,
              uncertain_fields: [],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;

  try {
    const summary = await scanUser(nic.id);
    assert.equal(summary.scanned, 2);
    assert.equal(summary.newBookings, 1);
    assert.equal(summary.ignored, 1, "promo never reaches the model");
    assert.equal(modelCalls.length, 1);
    assert.deepEqual(modelCalls[0].body.tool_choice, { type: "tool", name: "record_ticket_email" });
    assert.match(modelCalls[0].body.messages[0].content, /£30\.00/, "HTML entities decoded before the model sees them");
    const [v] = await visibleBookings(nic.id);
    assert.equal(v.event.title, "Big Night Out");
    assert.equal(v.files.length, 1);
    const again = await scanUser(nic.id);
    assert.equal(again.scanned, 0, "processed emails are never read twice");
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log(`\n${passed} passed`);
process.exit(0);

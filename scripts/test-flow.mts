/**
 * End-to-end test of capture, allocation, ledger, circle visibility, resale and change handling
 * against an in-memory PGlite database. No Google or Anthropic calls: extractions are fixtures
 * shaped like real UK ticket emails.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import { and, desc, eq } from "drizzle-orm";

process.env.PGLITE_DIR = "memory://";
process.env.APP_SECRET = "test";

const { getDb, schema } = await import("../src/db");
const { upsertUser, ensureSelfPerson } = await import("../src/lib/users");
const { applyExtraction, findOrCreatePerson, findOrCreateEvent } = await import("../src/lib/persist");
const { normalise, looksLikeMarketing, looksLikeTravel, needsReview } = await import("../src/lib/extract");
const { htmlToText } = await import("../src/lib/gmail");
const { syncLedgerForTicket, balancesFor, markPaid } = await import("../src/lib/ledger");
const { createInvite, acceptInvite, myCircle } = await import("../src/lib/circle");
const { visibleBookings, todosFor } = await import("../src/lib/queries");
const { canonicalProvider, titleSimilarity, stageFor, matchListing } = await import("../src/lib/text");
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

await test("travel filter catches rail, coach, air and parking, keeps gigs by bands called Train or Journey", () => {
  const travel: [string, string][] = [
    ["Your eTickets for your journey to Birmingham New Street", "auto-confirm@info.thetrainline.com"],
    ["Booking confirmation", "noreply@lner.co.uk"],
    ["Your tickets", "Avanti West Coast <tickets@avantiwestcoast.co.uk>"],
    ["Your coach tickets", "bookings@nationalexpress.com"],
    ["Fwd: Your journey on 4 November", "andy@example.com"],
    ["Your boarding pass", "andy@example.com"],
    ["Your parking booking at NEC", "andy@example.com"],
  ];
  for (const [s, f] of travel) assert.equal(looksLikeTravel(s, f), true, `${s} / ${f}`);
  const gigs: [string, string][] = [
    ["Train - Your ticket confirmation", "no-reply@email.ticketmaster.co.uk"],
    ["Journey: Freedom Tour 2027 tickets", "orders@seetickets.com"],
    ["Journey to the Centre of the Earth tickets", "boxoffice@symphonyhall.co.uk"],
    ["Simple things Tickets x3", "andy@example.com"],
    ["Your tickets are ready", "noreply@dice.fm"],
  ];
  for (const [s, f] of gigs) assert.equal(looksLikeTravel(s, f), false, `${s} / ${f}`);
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

await test("a venue's listing matches the ticket-made gig, and guesses nothing when two are as likely", () => {
  const here = "tramshed|cardiff";
  const c = (id: string, title: string, venueKey: string | null, headliner: string | null = null) => ({ id, title, venueKey, headliner });
  const swans = { title: "Concrete Swans + Bramble", artists: ["Concrete Swans", "Bramble"], venueKey: here };

  // Venue pages bill "Headliner + Support"; the ticket says "Headliner".
  assert.deepEqual(matchListing(swans, [c("e1", "Concrete Swans", here, "Concrete Swans")]), { kind: "match", id: "e1", score: 0.95 });
  // No artists parsed: the headliner comes from the title.
  assert.equal(matchListing({ ...swans, artists: [] }, [c("e1", "Concrete Swans", here)]).kind, "match");
  // Same room with no city, or no venue yet, still counts; another room with the same headliner doesn't.
  assert.equal(matchListing(swans, [c("e1", "Concrete Swans", "tramshed|")]).kind, "match");
  assert.equal(matchListing(swans, [c("e1", "Concrete Swans", "venue to be confirmed|")]).kind, "match");
  assert.equal(matchListing(swans, [c("e1", "Concrete Swans", null)]).kind, "match");
  assert.deepEqual(matchListing(swans, [c("e1", "Concrete Swans", "thekla|bristol")]), { kind: "none" });
  // A different gig the same night at the same room is not this one.
  assert.deepEqual(matchListing(swans, [c("e2", "Pylon Kids", here, "Pylon Kids")]), { kind: "none" });
  // "Simple Things" is not "Simple Things After Party".
  assert.deepEqual(matchListing({ title: "Simple Things", artists: [], venueKey: here }, [c("e3", "Simple Things After Party", here)]), { kind: "none" });
  // Early and late shows: two equally good candidates, so nothing is guessed.
  const both = matchListing(swans, [c("e4", "Concrete Swans (early show)", here, "Concrete Swans"), c("e5", "Concrete Swans (late show)", here, "Concrete Swans")]);
  assert.deepEqual(both, { kind: "ambiguous", ids: ["e4", "e5"] });
  // The better match wins over a weaker one.
  const exact = matchListing({ title: "Concrete Swans", artists: [], venueKey: here }, [c("e6", "Concrete Swans", here), c("e7", "Concrete Swans Duo", here, "Concrete Swans")]);
  assert.deepEqual(exact, { kind: "match", id: "e6", score: 1 });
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
  assert.ok(rows.length >= 19, "expected the app's tables");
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
  await db.update(schema.bookings).set({ sharedWithCircle: false }).where(eq(schema.bookings.id, bookingId));
  const stranger = await upsertUser({ email: "stranger@example.com", name: "Stranger" });
  assert.equal((await visibleBookings(stranger.id)).length, 0, "not in circle: nothing visible");
  assert.equal((await visibleBookings(john.id)).length, 1, "John holds a ticket");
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

await test("a gig from a venue's listings and the same gig from a ticket are one event", async () => {
  const [venue] = await db.insert(schema.venues).values({ name: "Fuel", city: "Cardiff", nameKey: "fuel|cardiff", area: "cardiff" }).returning();
  const date = futureDate(55);
  const listed = await findOrCreateEvent(db, venue, { title: "Rhondda Static", date, doorsTime: null, startTime: "20:00", artists: ["Rhondda Static", "Laverbread"] });
  assert.equal(listed.status, "scheduled");
  assert.equal(listed.soldOut, false);
  assert.equal(listed.movedFrom, null);
  assert.equal(listed.unconfirmedSince, null);

  // Seen again: the same event, with a doors time it didn't have filled in, not a second row.
  const again = await findOrCreateEvent(db, venue, { title: "Rhondda Static", date, doorsTime: "19:00", startTime: null, artists: [] });
  assert.equal(again.id, listed.id);
  const [row] = await db.select().from(schema.events).where(eq(schema.events.id, listed.id));
  assert.deepEqual([row.doorsTime, row.startTime], ["19:00", "20:00"]);
  const billed = await db.select().from(schema.eventArtists).where(eq(schema.eventArtists.eventId, listed.id));
  assert.equal(billed.length, 2);

  // A fan's ticket for it, with the city left off, lands on the listed event.
  const x = normalise({
    kind: "purchase",
    provider: "WeGotTickets",
    order_ref: "WOT-LIST-1",
    event: { title: "Rhondda Static", artists: ["Rhondda Static"], venue_name: "Fuel", venue_city: null, date },
    quantity: 1,
    total_pence: 1200,
    confidence: 0.95,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("list-1", "orders@wegottickets.com", "Your WeGotTickets order"), x);
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, r.bookingId!));
  assert.equal(b.eventId, listed.id);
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

console.log("Simple Things: two-step box office, festival vs after party, manual and attach");

const ST = futureDate(13);
const bb = (id: string, subject: string, files: string[] = []) => msg(id, "orders@boxoffice.bristolbeacon.org", subject, files.map((fileName) => ({ fileName })));
const afterPartyOrder = () =>
  normalise({
    kind: "purchase",
    provider: "Bristol Beacon",
    order_ref: "26-ZN-VV7G",
    event: { title: "Simple Things After Party", artists: [], venue_name: "Strange Brew and The Island", venue_city: "Bristol", date: ST, doors_time: "23:00" },
    quantity: 2,
    price_per_ticket_pence: 2240,
    total_pence: 4480,
    confidence: 0.95,
    uncertain_fields: [],
  });
const afterPartyReady = () =>
  normalise({
    kind: "purchase",
    provider: "Bristol Beacon",
    event: { title: "Simple Things After Party", artists: [], venue_name: "Bristol Beacon", venue_city: "Bristol", venue_address: "Trenchard Street", date: ST, doors_time: "23:00" },
    confidence: 0.8,
    uncertain_fields: [],
  });
let afterPartyId = "";

await test("a 'tickets are ready' email with the box office's address merges into the order", async () => {
  const order = await applyExtraction(andy.id, bb("st1", "Confirmation of your order from Bristol Beacon"), afterPartyOrder());
  assert.equal(order.outcome, "booking");
  afterPartyId = order.bookingId!;
  const ready = await applyExtraction(andy.id, bb("st2", "Your tickets are ready", ["Ticket_1.pdf"]), afterPartyReady());
  assert.equal(ready.outcome, "duplicate");
  assert.equal(ready.bookingId, afterPartyId);
  const [v] = await visibleBookings(andy.id, { bookingId: afterPartyId });
  assert.equal(v.venue?.name, "Strange Brew and The Island", "the order email's venue wins");
  assert.equal(v.booking.quantity, 2);
  assert.equal(v.files.length, 1, "the PDF lands on the real booking");
});

await test("the same two emails in the opposite order still make one correct booking", async () => {
  const user = await upsertUser({ email: "reverse@example.com", name: "Reverse" });
  const ready = await applyExtraction(user.id, bb("r1", "Your tickets are ready", ["Ticket_1.pdf"]), afterPartyReady());
  assert.equal(ready.outcome, "booking");
  const order = await applyExtraction(user.id, bb("r2", "Confirmation of your order"), afterPartyOrder());
  assert.equal(order.outcome, "duplicate");
  const [v] = await visibleBookings(user.id, { bookingId: ready.bookingId! });
  assert.equal(v.booking.quantity, 2);
  assert.equal(v.tickets.length, 2);
  assert.equal(v.booking.orderRef, "26-ZN-VV7G");
  assert.equal(v.venue?.name, "Strange Brew and The Island");
  assert.equal(v.booking.needsReview, false);
});

let festivalId = "";
await test("the festival and its after party on the same night stay separate", async () => {
  const fest = await applyExtraction(
    andy.id,
    msg("st3", "andy@example.com", "Simple things Tickets x3", [{ fileName: "tickets.pdf" }]),
    normalise({
      kind: "purchase",
      provider: "Bristol Beacon",
      event: { title: "Simple Things Festival", artists: [], venue_name: "Bristol Beacon", venue_city: "Bristol", date: ST },
      quantity: 3,
      confidence: 0.85,
      uncertain_fields: [],
    }),
  );
  assert.equal(fest.outcome, "booking");
  festivalId = fest.bookingId!;
  assert.notEqual(festivalId, afterPartyId);
});

await test("self-emailed After Party tickets merge into the After Party, not the festival", async () => {
  const r = await applyExtraction(
    andy.id,
    msg("st4", "andy@example.com", "Simple Thing After Party x2", [{ fileName: "afterparty.pdf" }]),
    normalise({
      kind: "purchase",
      provider: "Bristol Beacon",
      event: { title: "Simple Things After Party", artists: [], venue_name: "Strange Brew", date: ST },
      quantity: 2,
      confidence: 0.85,
      uncertain_fields: [],
    }),
  );
  assert.equal(r.outcome, "duplicate");
  assert.equal(r.bookingId, afterPartyId);
});

await test("a resale email that could be either event is left for the user rather than guessed", async () => {
  const vague = await applyExtraction(
    andy.id,
    msg("st5", "notifications@twickets.co.uk", "Your Ticket Has Sold"),
    normalise({ kind: "resale_sold", event: { title: "Simple Things", artists: [], date: ST }, resale: { quantity: 1 }, confidence: 0.9, uncertain_fields: [] }),
  );
  assert.equal(vague.outcome, "unmatched");
  const exact = await applyExtraction(
    andy.id,
    msg("st6", "notifications@twickets.co.uk", "Your Ticket Has Listed"),
    normalise({ kind: "resale_listed", event: { title: "Simple Things Festival", artists: [], date: ST }, resale: { quantity: 1 }, confidence: 0.9, uncertain_fields: [] }),
  );
  assert.equal(exact.bookingId, festivalId);
});

await test("'Attach to a booking' applies an unplaced resale to the gig the user picks", async () => {
  const r = await applyExtraction(
    andy.id,
    msg("st5", "notifications@twickets.co.uk", "Your Ticket Has Sold"),
    normalise({ kind: "resale_sold", event: { title: "Simple Things", artists: [], date: ST }, resale: { quantity: 1, proceeds_pence: 3000 }, confidence: 0.9, uncertain_fields: [] }),
    { bookingId: festivalId },
  );
  assert.equal(r.outcome, "resale");
  assert.equal(r.bookingId, festivalId);
});

await test("'Attach to a booking' adds an unreadable email's PDF to the chosen gig", async () => {
  const r = await applyExtraction(
    andy.id,
    msg("st7", "andy@example.com", "tickets", [{ fileName: "extra.pdf" }]),
    normalise({ kind: "not_a_ticket", confidence: 0.4, uncertain_fields: [] }),
    { bookingId: festivalId },
  );
  assert.equal(r.outcome, "attached");
  const files = await db.select().from(schema.ticketFiles).where(eq(schema.ticketFiles.bookingId, festivalId));
  assert.ok(files.some((f) => f.fileName === "extra.pdf"));
});

await test("attaching to someone else's booking is refused", async () => {
  const r = await applyExtraction(john.id, msg("st8", "x@y.com", "tickets"), normalise({ kind: "not_a_ticket", confidence: 0.4, uncertain_fields: [] }), {
    bookingId: festivalId,
  });
  assert.equal(r.outcome, "error");
});

await test("a gig added by hand gets its tickets, the buyer's seat, and the email's PDF", async () => {
  const { createManualBooking } = await import("../src/lib/manual");
  const d = futureDate(50);
  const { booking, existed } = await createManualBooking(
    andy.id,
    { title: "Door Purchase Gig", date: d, venue: "The Moon", city: "Cardiff", quantity: 3, totalPence: 4500, provider: "On the door", orderRef: "DOOR-1" },
    msg("m-manual", "andy@example.com", "tickets", [{ fileName: "door.pdf" }]),
  );
  assert.equal(existed, false);
  const [v] = await visibleBookings(andy.id, { bookingId: booking.id });
  assert.equal(v.tickets.length, 3);
  assert.equal(v.myTicketIds.length, 1);
  assert.equal(v.booking.pricePerTicketPence, 1500);
  assert.equal(v.files.length, 1);
  const again = await createManualBooking(andy.id, { title: "Door Purchase Gig", date: d, quantity: 3, provider: "On the door", orderRef: "DOOR 1" });
  assert.equal(again.existed, true, "same order reference returns the existing booking");
});

await test("PDF pass is only asked for when the text had no date or dismissed a ticket-sounding email", async () => {
  const { wantsPdfPass } = await import("../src/lib/extract");
  assert.equal(wantsPdfPass(normalise({ kind: "purchase", event: { title: "X", artists: [] }, confidence: 0.5, uncertain_fields: [] }), "Simple things Tickets x3"), true);
  assert.equal(wantsPdfPass(normalise({ kind: "not_a_ticket", confidence: 0.5, uncertain_fields: [] }), "Simple Thing After Party x2"), true);
  assert.equal(wantsPdfPass(normalise({ kind: "not_a_ticket", confidence: 0.9, uncertain_fields: [] }), "Your Amazon order"), false);
  // A train e-ticket dismissed on the first read must not be re-read from its PDF and turned into a gig.
  assert.equal(wantsPdfPass(normalise({ kind: "not_a_ticket", confidence: 0.9, uncertain_fields: [] }), "Your e-tickets", "tickets@avantiwestcoast.co.uk"), false);
  assert.equal(wantsPdfPass(normalise({ kind: "not_a_ticket", confidence: 0.9, uncertain_fields: [] }), "Fwd: Your eTickets for your journey to Birmingham", "andy@example.com"), false);
  assert.equal(
    wantsPdfPass(normalise({ kind: "purchase", event: { title: "X", artists: [], date: ST }, confidence: 0.9, uncertain_fields: [] }), "Your tickets"),
    false,
  );
});

console.log("Full scan with Gmail and Claude stubbed");

const promptText = (c: string | { type: string; text?: string }[]) => (typeof c === "string" ? c : c.filter((b) => b.type === "text").map((b) => b.text).join("\n"));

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
  type Block = { type: string; text?: string };
  const modelCalls: { body: { tool_choice: unknown; messages: { content: string | Block[] }[] } }[] = [];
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
    assert.match(promptText(modelCalls[0].body.messages[0].content), /£30\.00/, "HTML entities decoded before the model sees them");
    const [v] = await visibleBookings(nic.id);
    assert.equal(v.event.title, "Big Night Out");
    assert.equal(v.files.length, 1);
    const usage = await db.select().from(schema.aiUsage).where(eq(schema.aiUsage.userId, nic.id));
    assert.equal(usage.length, 1, "one Claude call, one usage row");
    assert.deepEqual(
      { purpose: usage[0].purpose, inputTokens: usage[0].inputTokens, outputTokens: usage[0].outputTokens, withPdf: usage[0].withPdf, outcome: usage[0].outcome },
      { purpose: "extract", inputTokens: 10, outputTokens: 10, withPdf: false, outcome: "purchase" },
      "usage records token counts and the classification, nothing from the email",
    );
    const again = await scanUser(nic.id);
    assert.equal(again.scanned, 0, "processed emails are never read twice");
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("a recorded run keeps counts, Claude tokens and what kind of error it hit, and names no one", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  const { storeTokens } = await import("../src/lib/google");
  const { scanUser } = await import("../src/lib/capture");
  const { addScan, recordRun } = await import("../src/lib/scan-runs");
  const db = await getDb();
  const rae = await upsertUser({ email: "rae@example.com", name: "Rae" });
  await storeTokens(rae.id, { access_token: "at", expires_in: 3600, refresh_token: "rt" });

  const gmailMsg = (id: string, subject: string) => ({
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
      parts: [{ mimeType: "text/html", body: { data: Buffer.from("<p>1 x Standing</p>").toString("base64url") } }],
    },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/gmail/v1/users/me/messages?")) return json({ messages: [{ id: "r-bad", threadId: "r-bad" }, { id: "r-ok", threadId: "r-ok" }] });
    if (url.endsWith("/messages/r-ok?format=full")) return json(gmailMsg("r-ok", "Booking confirmation: Quiet Night In - Order 777"));
    if (url.endsWith("/messages/r-bad?format=full")) return json(gmailMsg("r-bad", "Booking confirmation: Garbled - Order 778"));
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      const garbled = /Order 778/.test(promptText(body.messages[0].content));
      return json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 20 },
        content: [
          {
            type: "tool_use",
            id: "tu_1",
            name: "record_ticket_email",
            input: garbled
              ? { kind: "a_kind_we_never_asked_for", confidence: 0.9 }
              : {
                  kind: "purchase",
                  provider: "See Tickets",
                  order_ref: "777",
                  event: { title: "Quiet Night In", artists: ["Quiet Night In"], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", date: futureDate(50) },
                  quantity: 1,
                  price_per_ticket_pence: 1500,
                  total_pence: 1500,
                  confidence: 0.95,
                  uncertain_fields: [],
                },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;

  try {
    const before = (await db.select().from(schema.scanRuns)).length;
    await recordRun("cron", async (totals) => {
      addScan(totals, await scanUser(rae.id));
      totals.purged = 2;
    });
    const runs = await db.select().from(schema.scanRuns);
    assert.equal(runs.length, before + 1);
    const run = runs.find((r) => r.usersOk === 1 && r.purged === 2)!;
    assert.equal(run.trigger, "cron");
    assert.ok(run.finishedAt, "a run that completed is marked finished");
    assert.equal(run.claudeCalls, 2);
    assert.equal(run.inputTokens, 200);
    assert.equal(run.outputTokens, 40);
    assert.equal(run.outcomes.scanned, 2);
    assert.equal(run.outcomes.newBookings, 1);
    assert.equal(run.outcomes.errors, 1);
    assert.deepEqual(run.errorKinds, { schema: 1 }, "an answer in the wrong shape is filed as a schema error");
    assert.ok(!JSON.stringify(run).includes(rae.id), "the run row carries no user id");

    const [bad] = await db
      .select()
      .from(schema.processedMessages)
      .where(eq(schema.processedMessages.messageId, "r-bad"));
    assert.equal(bad.outcome, "error");
    assert.equal(bad.errorKind, "schema");

    // A run that throws stays unfinished, which is how a failed or cut-off run shows up.
    await assert.rejects(
      recordRun("manual", async () => {
        throw new Error("boom");
      }),
    );
    const unfinished = (await db.select().from(schema.scanRuns)).filter((r) => r.trigger === "manual" && !r.finishedAt);
    assert.equal(unfinished.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("what gets logged about a failure is its type and code, never its message", async () => {
  const { describeError } = await import("../src/lib/log");
  const { MailError } = await import("../src/lib/mailer");
  assert.equal(describeError(new MailError(422, 406)), "MailError (422, 406)");
  assert.equal(describeError(new Error("Could not deliver to someone@example.com")), "Error");
  assert.equal(describeError("someone@example.com"), "unknown error");
});

await test("a self-emailed ticket PDF with no details is read on a second pass and becomes a booking", async () => {
  const { storeTokens } = await import("../src/lib/google");
  const { scanUser } = await import("../src/lib/capture");
  const me = await upsertUser({ email: "pdf@example.com", name: "Pdf Person" });
  await storeTokens(me.id, { access_token: "at", expires_in: 3600, refresh_token: "rt" });
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const fakePdf = Buffer.from("%PDF-1.4 Simple Things Festival 3 x Weekend").toString("base64url");
  const calls: { hasPdf: boolean }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/gmail/v1/users/me/messages?")) return json({ messages: [{ id: "p1", threadId: "p1" }] });
    if (url.endsWith("/messages/p1?format=full"))
      return json({
        id: "p1",
        threadId: "p1",
        internalDate: String(Date.now()),
        snippet: "",
        payload: {
          mimeType: "multipart/mixed",
          headers: [
            { name: "Subject", value: "Simple things Tickets x3" },
            { name: "From", value: "pdf@example.com" },
          ],
          parts: [
            { mimeType: "text/plain", body: { data: b64("https://tickets.bristolbeacon.org/Download.aspx?Id=490198") } },
            { filename: "tickets.pdf", mimeType: "application/pdf", body: { attachmentId: "att-p1", size: 400000 } },
          ],
        },
      });
    if (url.endsWith("/messages/p1/attachments/att-p1")) return json({ data: fakePdf, size: 40 });
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      const content = body.messages[0].content as { type: string; source?: { data: string } }[];
      const hasPdf = content.some((b) => b.type === "document" && !!b.source?.data);
      calls.push({ hasPdf });
      const input = hasPdf
        ? {
            kind: "purchase",
            provider: "Bristol Beacon",
            event: { title: "Simple Things Festival", artists: [], venue_name: "Bristol Beacon", venue_city: "Bristol", date: futureDate(13) },
            quantity: 3,
            confidence: 0.9,
            uncertain_fields: [],
          }
        : { kind: "purchase", provider: "Bristol Beacon", event: { title: "Simple Things", artists: [] }, quantity: 3, confidence: 0.4, uncertain_fields: ["event.date"] };
      return json({
        id: "msg_p",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
        content: [{ type: "tool_use", id: "tu_p", name: "record_ticket_email", input }],
      });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;
  try {
    const summary = await scanUser(me.id);
    assert.equal(summary.newBookings, 1);
    assert.deepEqual(calls, [{ hasPdf: false }, { hasPdf: true }], "text first, PDF only when needed");
    const [v] = await visibleBookings(me.id);
    assert.equal(v.event.title, "Simple Things Festival");
    assert.equal(v.tickets.length, 3);
    assert.equal(v.files[0]?.fileName, "tickets.pdf");
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log("Venue listings for What's on");

{
  const { cleanListings, cleanUrl, cleanTime, looksBroken, pageText, robotsAllow } = await import("../src/lib/listing-clean");

  await test("what a venue lists is cleaned: gigs only, at this venue, in the window, links without tracking", () => {
    const today = "2026-12-07";
    const { gigs, dropped } = cleanListings(
      [
        { title: "Concrete Swans + Bramble", date: "2026-12-18", doors_time: "7pm", start_time: "20.30", ticket_url: "https://clwbiforbach.seetickets.com/e/1?utm_source=ig&fbclid=x", status: "on_sale", category: "gig" },
        { title: "RUSH: Club Night", date: "2026-12-19", status: "on_sale", category: "club_night" },
        { title: "Comedy Night", date: "2026-12-20", status: "on_sale", category: "other" },
        { title: "Adwaith", date: "2026-12-21", status: "on_sale", category: "gig", venue_name: "Le Pub, Newport" },
        { title: "Gwen Lyre", date: "2026-12-22", status: "on_sale", category: "gig", venue_name: "Clwb Ifor Bach, Womanby Street" },
        { title: "Last Week", date: "2026-12-01", status: "on_sale", category: "gig" },
        { title: "Far Off", date: "2029-01-01", status: "on_sale", category: "gig" },
        { title: "No Date", date: "Fri 18 Dec", status: "on_sale", category: "gig" },
        { title: "Concrete Swans + Bramble", date: "2026-12-18", status: "on_sale", category: "gig" },
        { title: "Odd Status", date: "2026-12-23", status: "maybe", category: "gig", ticket_url: "javascript:alert(1)" },
      ],
      { today, venueName: "Clwb Ifor Bach" },
    );
    assert.deepEqual(gigs.map((g) => g.title), ["Concrete Swans + Bramble", "Gwen Lyre", "Odd Status"]);
    assert.deepEqual(dropped, { not_a_gig: 2, elsewhere: 1, out_of_window: 2, bad_date: 1, duplicate: 1 });
    const swans = gigs[0];
    assert.equal(swans.ticketUrl, "https://clwbiforbach.seetickets.com/e/1");
    assert.deepEqual([swans.doorsTime, swans.startTime], ["19:00", "20:30"]);
    assert.deepEqual(swans.artists, ["Concrete Swans"], "the headliner comes from the bill when no artists are given");
    assert.equal(gigs[2].status, "unknown");
    assert.equal(gigs[2].ticketUrl, null, "only http(s) links are kept");

    assert.equal(cleanUrl("mailto:box@venue.test"), null);
    assert.equal(cleanTime("19"), null, "a bare number isn't a time");
    assert.equal(cleanTime("12am"), "00:00");
    assert.equal(looksBroken(0, null), true);
    assert.equal(looksBroken(3, 12), true, "a third of last time looks like a broken page");
    assert.equal(looksBroken(3, 4), false, "small venues can genuinely drop to a few gigs");
  });

  await test("a listings page becomes text with absolute links, and the same words hash the same", () => {
    const a = `<html><head><script>var nonce="abc"</script></head><body><nav>Menu</nav>
      <article><h2>Concrete Swans &amp; Bramble</h2><time>Fri 18 Dec</time>
      <a href="/events/swans?utm_source=x">More info</a> <a href="https://tix.test/swans">Buy tickets</a></article></body></html>`;
    const b = a.replace(`var nonce="abc"`, `var nonce="xyz"`);
    const text = pageText(a, "https://venue.test/whats-on/");
    assert.match(text, /Concrete Swans & Bramble/);
    assert.match(text, /More info \[https:\/\/venue\.test\/events\/swans\]/);
    assert.match(text, /Buy tickets \[https:\/\/tix\.test\/swans\]/);
    assert.doesNotMatch(text, /nonce/);
    assert.equal(pageText(b, "https://venue.test/whats-on/"), text, "a new nonce doesn't make the page look changed");
  });

  await test("robots.txt is followed: our group if there is one, else everyone's", () => {
    const robots = "User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nUser-agent: BadBot\nDisallow: /";
    assert.equal(robotsAllow(robots, "TicketBastardBot/1.0", "/whats-on"), true);
    assert.equal(robotsAllow(robots, "TicketBastardBot/1.0", "/admin/x"), false);
    assert.equal(robotsAllow(robots, "TicketBastardBot/1.0", "/admin/public/x"), true, "the longest rule wins");
    assert.equal(robotsAllow("User-agent: TicketBastardBot\nDisallow: /\n\nUser-agent: *\nDisallow:", "TicketBastardBot/1.0", "/whats-on"), false);
    assert.equal(robotsAllow("", "TicketBastardBot/1.0", "/anything"), true);
  });

  await test("robots.txt wildcards block only what they say (Squarespace's rules blocked The Gate's whole site)", () => {
    const squarespace = [
      "User-agent: GPTBot", "User-agent: ClaudeBot", "User-agent: *",
      "Disallow: /config", "Disallow: /account$", "Disallow: /api/", "Allow: /api/ui-extensions/",
      "Disallow:/*?author=*", "Disallow:/*&tag=*", "Disallow:/*?format=ical",
    ].join("\n");
    const ua = "TicketBastardBot/1.0 (+https://www.ticket-bastard.com/bot)";
    assert.equal(robotsAllow(squarespace, ua, "/whats-on"), true, "a listings page isn't blocked by /*?author=*");
    assert.equal(robotsAllow(squarespace, ua, "/whats-on?author=jo"), false);
    assert.equal(robotsAllow(squarespace, ua, "/news?x=1&tag=gigs"), false);
    assert.equal(robotsAllow(squarespace, ua, "/account"), false, "$ anchors the end");
    assert.equal(robotsAllow(squarespace, ua, "/accounts"), true);
    assert.equal(robotsAllow(squarespace, ua, "/api/ui-extensions/x"), true, "the longer Allow wins");
    // A bot whose name merely contains "bot" isn't ClaudeBot or GPTBot.
    assert.equal(robotsAllow("User-agent: Bot\nDisallow: /", ua, "/whats-on"), true);
  });

  await test("a long listings page is read in parts, a cut-off answer is never trusted, and www redirects are followed", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const { previewListings } = await import("../src/lib/listings");
    const { splitPage } = await import("../src/lib/listing-extract");

    const lines = Array.from({ length: 400 }, (_, i) => `Gig number ${i} with a long enough description to take some room`);
    const parts = splitPage(lines.join("\n"), 8000, 800);
    assert.ok(parts.length >= 3);
    assert.ok(parts.every((p) => p.length <= 8000));
    for (const l of lines) assert.ok(parts.some((p) => p.includes(l)), "every line is read whole in some part");

    const day = futureDate(30);
    let cutOff = false;
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url === "https://longvenue.test/events/") return new Response(null, { status: 301, headers: { location: "https://www.longvenue.test/events/" } });
      if (url === "https://www.longvenue.test/events/") return new Response(`<main>${lines.map((l) => `<p>${l}</p>`).join("")}</main>`, { status: 200 });
      if (url === "https://blocked.test/whats-on") return new Response("Just a moment...", { status: 403 });
      if (url === "https://elsewhere.test/events/") return new Response(null, { status: 301, headers: { location: "https://other-site.test/events/" } });
      if (url.includes("api.anthropic.com")) {
        const body = JSON.parse(String(init?.body));
        calls.push(body.messages[0].content);
        const n = calls.length;
        return json({
          id: `msg_${n}`, type: "message", role: "assistant", model: body.model, stop_sequence: null,
          stop_reason: cutOff ? "max_tokens" : "tool_use",
          usage: { input_tokens: 100, output_tokens: 100 },
          // The same gig turns up in two overlapping parts; it's kept once.
          content: [{ type: "tool_use", id: `tu_${n}`, name: "record_listings", input: { gigs: [
            { title: `Part ${n} Gig`, date: day, status: "on_sale", category: "gig", detail_url: `https://www.longvenue.test/e/${n}` },
            { title: "Shared Gig", date: day, status: "on_sale", category: "gig", detail_url: "https://www.longvenue.test/e/shared" },
          ] } }],
        });
      }
      throw new Error(`Unexpected fetch in test: ${url}`);
    }) as typeof fetch;
    try {
      const r = await previewListings({ kind: "page", url: "https://longvenue.test/events/", venueName: "Long Venue" });
      assert.ok(r.ok, "the redirect to www. is the same site and is followed");
      assert.ok(calls.length >= 3, "one Claude call per part");
      assert.match(calls[0], /This is part 1 of \d+ of the page/);
      assert.equal(r.gigs.filter((g) => g.title === "Shared Gig").length, 1, "a gig in two parts is kept once");
      assert.equal(r.gigs.length, calls.length + 1);

      cutOff = true;
      const cut = await previewListings({ kind: "page", url: "https://longvenue.test/events/", venueName: "Long Venue" });
      assert.deepEqual([cut.ok, !cut.ok && cut.error], [false, "too_long"], "an answer that ran out of room is a failed read");

      const blocked = await previewListings({ kind: "page", url: "https://blocked.test/whats-on", venueName: "Blocked" });
      assert.deepEqual([blocked.ok, !blocked.ok && blocked.error, !blocked.ok && blocked.status], [false, "http", 403], "the HTTP code is kept");
      const away = await previewListings({ kind: "page", url: "https://elsewhere.test/events/", venueName: "Elsewhere" });
      assert.deepEqual([away.ok, !away.ok && away.error], [false, "http"], "a redirect to another site is still refused");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await test("a listings run matches tickets, skips Claude on an unchanged page, marks gone gigs Not confirmed, follows a move, and survives a broken page", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const { importListings } = await import("../src/lib/listings");
    const db = await getDb();
    const D1 = futureDate(70), D2 = futureDate(72), D3 = futureDate(74), D4 = futureDate(76), D5 = futureDate(78);

    // A fan already has tickets for Concrete Swans at The Gate.
    const fan = await upsertUser({ email: "listings-fan@example.com", name: "Listings Fan" });
    const ticket = normalise({
      kind: "purchase", provider: "Gigantic", order_ref: "GIG-SWANS",
      event: { title: "Concrete Swans", artists: ["Concrete Swans"], venue_name: "The Gate", venue_city: "Cardiff", date: D1 },
      quantity: 2, total_pence: 3000, confidence: 0.95, uncertain_fields: [],
    });
    const bought = await applyExtraction(fan.id, msg("swans-1", "tickets@gigantic.com", "Your Concrete Swans tickets"), ticket);
    const [booking] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, bought.bookingId!));
    const [gate] = await db.select().from(schema.venues).innerJoin(schema.events, eq(schema.events.venueId, schema.venues.id)).where(eq(schema.events.id, booking.eventId));
    const [depot] = await db
      .insert(schema.venues)
      .values({ name: "DEPOT", city: "Cardiff", nameKey: "depot|cardiff", area: "cardiff" })
      .onConflictDoUpdate({ target: schema.venues.nameKey, set: { area: "cardiff" } })
      .returning();
    const agreed = new Date();
    // Migration 0016 already added both sources, without permission; point them at test addresses and record that the venues agreed.
    const source = (venueId: string, kind: string, url: string) =>
      db
        .insert(schema.listingSources)
        .values({ venueId, kind, url, permissionAt: agreed })
        .onConflictDoUpdate({ target: [schema.listingSources.venueId, schema.listingSources.kind], set: { url, permissionAt: agreed } })
        .returning();
    const [gateSource] = await source(gate.venues.id, "page", "https://thegate.test/whats-on");
    await source(depot.id, "tribe_api", "https://depot.test/wp-json/tribe/events/v1/events?categories=live-music");
    // A venue that hasn't agreed is never read.
    await db.insert(schema.listingSources).values({ venueId: depot.id, kind: "page", url: "https://depot.test/events/" });

    let page = "<h1>What's on</h1><p>Concrete Swans + Bramble</p>";
    let claudeGigs: unknown[] = [];
    const modelCalls: string[] = [];
    const fetched: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      fetched.push(url);
      const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
      if (url.endsWith("/robots.txt")) return new Response("not found", { status: 404 });
      if (url === "https://thegate.test/whats-on") {
        assert.match(new Headers(init?.headers).get("user-agent") ?? "", /^TicketBastardBot\/1\.0 \(\+http/);
        return new Response(page, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url.startsWith("https://depot.test/wp-json/tribe/events/v1/events")) {
        assert.match(url, /categories=live-music/);
        return json({
          events: [{ id: 101, title: "Salt Marsh Choir &#8211; SOLD OUT", url: "https://depot.test/event/salt-marsh/", website: "https://depotcardiff.seetickets.com/event/salt?utm_source=depot", start_date: `${D5} 19:30:00` }],
        });
      }
      if (url.includes("api.anthropic.com")) {
        const body = JSON.parse(String(init?.body));
        modelCalls.push(body.messages[0].content);
        assert.deepEqual(body.tool_choice, { type: "tool", name: "record_listings" });
        return json({
          id: "msg_l", type: "message", role: "assistant", model: body.model, stop_reason: "tool_use", stop_sequence: null,
          usage: { input_tokens: 1200, output_tokens: 300 },
          content: [{ type: "tool_use", id: "tu_l", name: "record_listings", input: { gigs: claudeGigs } }],
        });
      }
      throw new Error(`Unexpected fetch in test: ${url}`);
    }) as typeof fetch;

    const at = (title: string) => db.select().from(schema.events).where(eq(schema.events.title, title)).then((r) => r[0]);
    const runs = () => db.select().from(schema.listingRuns).orderBy(schema.listingRuns.startedAt);

    try {
      // Run 1: the Gate's page and DEPOT's API.
      claudeGigs = [
        { title: "Concrete Swans + Bramble", artists: ["Concrete Swans", "Bramble"], date: D1, doors_time: "19:00", status: "on_sale", category: "gig", detail_url: "https://thegate.test/events/swans", ticket_url: "https://thegate.gigantic.com/swans?utm_campaign=x" },
        { title: "Pylon Kids", date: D2, status: "on_sale", category: "gig", detail_url: "https://thegate.test/events/pylon" },
        { title: "Mild Peril", date: D3, status: "sold_out", category: "gig", detail_url: "https://thegate.test/events/peril" },
        { title: "Laugh Lines", date: D2, status: "on_sale", category: "other" },
      ];
      const r1 = await importListings("cron");
      assert.ok(!("skipped" in r1));
      assert.equal(r1.sourcesOk, 2);
      assert.equal(modelCalls.length, 1, "DEPOT's API needs no Claude call");
      assert.match(modelCalls[0], /This is the listings page of The Gate/);
      assert.ok(!fetched.some((u) => u === "https://depot.test/events/"), "a source without permission is never read");

      const swans = await at("Concrete Swans");
      assert.equal(swans.id, booking.eventId, "the listing found the fan's ticket-made gig");
      assert.equal(swans.doorsTime, "19:00", "and filled in the doors time it lacked");
      const [swansSource] = await db.select().from(schema.eventSources).where(eq(schema.eventSources.eventId, swans.id));
      assert.equal(swansSource.ticketUrl, "https://thegate.gigantic.com/swans");
      assert.equal((await at("Mild Peril")).soldOut, true);
      assert.equal(await at("Laugh Lines"), undefined, "comedy isn't listed");
      const salt = await at("Salt Marsh Choir");
      assert.ok(salt, "the API's gig is created, with SOLD OUT taken out of its title");
      assert.equal(salt.soldOut, true);
      assert.equal(salt.startTime, "19:30");
      const [saltSource] = await db.select().from(schema.eventSources).where(eq(schema.eventSources.eventId, salt.id));
      assert.equal(saltSource.ticketUrl, "https://depotcardiff.seetickets.com/event/salt");
      const [run1] = await runs();
      assert.ok(run1.finishedAt);
      assert.equal(run1.claudeCalls, 1);
      assert.equal(run1.inputTokens, 1200);
      assert.equal(run1.outcomes.created, 3);
      assert.equal(run1.outcomes.matched, 1);
      assert.equal(run1.outcomes.dropped_not_a_gig, 1);

      // Run 2: the same page. No Claude call, and nothing goes missing.
      await importListings("cron");
      assert.equal(modelCalls.length, 1, "an unchanged page isn't sent to Claude again");
      assert.equal((await runs())[1].sourcesUnchanged, 1);
      assert.equal((await at("Pylon Kids")).unconfirmedSince, null);

      // Run 3: Pylon Kids has gone from the page, and Mild Peril has moved.
      page += "<p>updated</p>";
      claudeGigs = [claudeGigs[0], { title: "Mild Peril", date: D4, status: "on_sale", category: "gig", detail_url: "https://thegate.test/events/peril" }];
      await importListings("cron");
      const pylon = await at("Pylon Kids");
      assert.ok(pylon.unconfirmedSince, "a gig no source lists any more is Not confirmed");
      assert.equal(pylon.status, "scheduled", "never cancelled just because it went quiet");
      const peril = await at("Mild Peril");
      assert.equal(peril.eventDate, D4);
      assert.equal(peril.movedFrom, D3);
      assert.equal(peril.soldOut, false, "back on sale on its new date");
      assert.deepEqual([(await runs())[2].outcomes.moved, (await runs())[2].outcomes.unconfirmed], [1, 1]);

      // Run 4: the page comes back empty, as a redesign would. That's a failed read, not every gig gone.
      page += "<p>redesigned</p>";
      claudeGigs = [];
      await importListings("cron");
      assert.equal((await at("Concrete Swans")).unconfirmedSince, null);
      const [gateNow] = await db.select().from(schema.listingSources).where(eq(schema.listingSources.id, gateSource.id));
      assert.deepEqual([gateNow.lastError, gateNow.failures, gateNow.lastGigCount], ["empty", 1, 2]);
      assert.deepEqual((await runs())[3].errorKinds, { empty: 1 });

      // Listing runs name no one: no user ids, emails or page text in the row.
      assert.doesNotMatch(JSON.stringify(await runs()), /listings-fan|@|Concrete/);

      // A preview deployment shares production's database, so it never imports.
      process.env.VERCEL_ENV = "preview";
      assert.deepEqual(await importListings("manual"), { skipped: "preview" });
      assert.equal((await runs()).length, 4);
    } finally {
      delete process.env.VERCEL_ENV;
      globalThis.fetch = realFetch;
    }
  });

  await test("an admin can read one venue now, and a read never starts while another is running", async () => {
    const { importListings } = await import("../src/lib/listings");
    const db = await getDb();
    const [depotSource] = await db
      .select({ id: schema.listingSources.id })
      .from(schema.listingSources)
      .innerJoin(schema.venues, eq(schema.venues.id, schema.listingSources.venueId))
      .where(and(eq(schema.venues.nameKey, "depot|cardiff"), eq(schema.listingSources.kind, "tribe_api")));
    const fetched: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      fetched.push(url);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url.startsWith("https://depot.test/wp-json/tribe/events/v1/events"))
        return new Response(JSON.stringify({ events: [{ id: 101, title: "Salt Marsh Choir &#8211; SOLD OUT", url: "https://depot.test/event/salt-marsh/", website: "https://depotcardiff.seetickets.com/event/salt", start_date: `${futureDate(78)} 19:30:00` }] }), { status: 200 });
      throw new Error(`Unexpected fetch in test: ${url}`);
    }) as typeof fetch;
    try {
      const r = await importListings("manual", { sourceIds: [depotSource.id] });
      assert.ok(!("skipped" in r));
      assert.deepEqual([r.sourcesOk, r.sourcesFailed], [1, 0]);
      assert.ok(fetched.every((u) => u.startsWith("https://depot.test/")), "only the chosen venue is read");
      const [run] = await db.select().from(schema.listingRuns).orderBy(desc(schema.listingRuns.startedAt)).limit(1);
      assert.deepEqual([run.trigger, !!run.finishedAt], ["manual", true]);

      // A run still going (no finished_at, started just now) blocks another; one that died long ago doesn't.
      const [going] = await db.insert(schema.listingRuns).values({ trigger: "cron" }).returning();
      assert.deepEqual(await importListings("manual", { sourceIds: [depotSource.id] }), { skipped: "running" });
      await db.update(schema.listingRuns).set({ startedAt: new Date(Date.now() - 20 * 60_000) }).where(eq(schema.listingRuns.id, going.id));
      assert.ok(!("skipped" in (await importListings("manual", { sourceIds: [] }))), "a run that died twenty minutes ago no longer blocks");
      await db.delete(schema.listingRuns).where(eq(schema.listingRuns.id, going.id));
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await test("Cardiff's venues and sources are in, and none is read until an admin records that the venue agreed", async () => {
    const { listingSourcesForAdmin, recordListingPermission, setListingEnabled } = await import("../src/lib/listings");
    const db = await getDb();
    const cardiff = await db.select().from(schema.venues).where(eq(schema.venues.area, "cardiff"));
    for (const name of ["Clwb Ifor Bach", "Fuel Rock Club", "The Gate", "Acapela Studio", "DEPOT", "Tramshed", "Chapter", "The Globe", "Porter's"])
      assert.ok(cardiff.some((v) => v.name === name), name);
    const sources = await listingSourcesForAdmin();
    const clwb = sources.find((s) => s.venue === "Clwb Ifor Bach")!;
    assert.deepEqual([clwb.kind, clwb.url, clwb.permissionAt], ["page", "https://clwb.net/whats-on/", null]);
    assert.equal(sources.filter((s) => s.url === "https://www.cardiffstudents.com/whatson/live-music/").length, 2, "one page, read once for each Students' Union room");
    assert.ok(!sources.some((s) => s.venue === "The Globe"), "a venue with no listings page has no source");

    await recordListingPermission(clwb.id, "by email");
    const [agreed] = await db.select().from(schema.listingSources).where(eq(schema.listingSources.id, clwb.id));
    assert.ok(agreed.permissionAt);
    assert.equal(agreed.permissionNote, "Agreed by email", "how, never who");
    await setListingEnabled(clwb.id, false);
    const [off] = await db.select().from(schema.listingSources).where(eq(schema.listingSources.id, clwb.id));
    assert.equal(off.enabled, false);
  });

  await test("folding 'Tramshed Cardiff' into 'Tramshed' moves its gigs, and stops if both hold the same gig", async () => {
    const { sql } = await import("drizzle-orm");
    const { readFileSync } = await import("node:fs");
    const merge = readFileSync("drizzle/0016_cardiff_listings.sql", "utf8").split("--> statement-breakpoint")[0];
    const db = await getDb();
    const [keep] = await db.select().from(schema.venues).where(eq(schema.venues.nameKey, "tramshed|cardiff"));
    const [dup] = await db.insert(schema.venues).values({ name: "Tramshed Cardiff", city: "Cardiff", nameKey: "tramshed cardiff|cardiff" }).returning();
    const [gig] = await db.insert(schema.events).values({ title: "Second Lock", venueId: dup.id, eventDate: futureDate(90), eventKey: `x|second lock|${futureDate(90)}` }).returning();
    await db.execute(sql.raw(merge));
    const [moved] = await db.select().from(schema.events).where(eq(schema.events.id, gig.id));
    assert.equal(moved.venueId, keep.id);
    assert.equal((await db.select().from(schema.venues).where(eq(schema.venues.id, dup.id))).length, 0);
    assert.equal((await db.select().from(schema.venues).where(eq(schema.venues.id, keep.id)))[0].name, "Tramshed");

    // The same gig at both rows: refuse rather than guess whose bookings win.
    const [dup2] = await db.insert(schema.venues).values({ name: "Tramshed Cardiff", city: "Cardiff", nameKey: "tramshed cardiff|cardiff" }).returning();
    await db.insert(schema.events).values({ title: "Second Lock", venueId: dup2.id, eventDate: futureDate(90), eventKey: `y|second lock|${futureDate(90)}` });
    await assert.rejects(db.execute(sql.raw(merge)), /same gig/);
    await db.delete(schema.venues).where(eq(schema.venues.id, dup2.id));
  });

  await test("a ticket finds the venue it names, even with the city in the name or no city at all", async () => {
    const db = await getDb();
    const venueOf = async (id: string, venue_name: string, venue_city: string | null) => {
      const x = normalise({
        kind: "purchase", provider: "Skiddle", order_ref: `VEN-${id}`,
        event: { title: `Venue Test ${id}`, artists: [], venue_name, venue_city, date: futureDate(95) },
        quantity: 1, total_pence: 1000, confidence: 0.95, uncertain_fields: [],
      });
      const r = await applyExtraction(andy.id, msg(`ven-${id}`, "tickets@skiddle.com", "Your tickets"), x);
      const [b] = await db.select({ venueId: schema.events.venueId }).from(schema.bookings).innerJoin(schema.events, eq(schema.events.id, schema.bookings.eventId)).where(eq(schema.bookings.id, r.bookingId!));
      return b.venueId!;
    };
    const tramshed = (await db.select().from(schema.venues).where(eq(schema.venues.nameKey, "tramshed|cardiff")))[0].id;
    assert.equal(await venueOf("a", "Tramshed Cardiff", "Cardiff"), tramshed, "the city written into the name");
    assert.equal(await venueOf("b", "TramShed", null), tramshed, "no city, and only one Tramshed");
    assert.equal(await venueOf("c", "Fuel Rock Club", null), (await db.select().from(schema.venues).where(eq(schema.venues.nameKey, "fuel rock club|cardiff")))[0].id);

    // A room first seen with no city takes the city when a ticket gives one, rather than splitting in two.
    const moon = await venueOf("d", "Moon Club", null);
    assert.equal(await venueOf("e", "Moon Club", "Cardiff"), moon);
    const [filled] = await db.select().from(schema.venues).where(eq(schema.venues.id, moon));
    assert.deepEqual([filled.city, filled.nameKey], ["Cardiff", "moon club|cardiff"]);

    // Two rooms of the same name in different cities: a ticket with no city doesn't guess.
    const bristol = await venueOf("f", "The Crown", "Bristol");
    const london = await venueOf("g", "The Crown", "London");
    const unsure = await venueOf("h", "The Crown", null);
    assert.ok(unsure !== bristol && unsure !== london);
  });

  await test("What's on lists agreed venues' gigs, and gigs fans bought there from a real seller, and names no one", async () => {
    const { listingFor, coverageFor, friendsGoing, listedAreas } = await import("../src/lib/whats-on");
    const { gigPage } = await import("../src/lib/catalogue");
    const db = await getDb();
    const from = futureDate(0), to = futureDate(100);
    const buy = async (id: string, title: string, venue_name: string, provider: string, days: number) => {
      const x = normalise({
        kind: "purchase", provider, order_ref: `WO-${id}`,
        event: { title, artists: [title], venue_name, venue_city: "Cardiff", date: futureDate(days) },
        quantity: 1, total_pence: 1500, confidence: 0.95, uncertain_fields: [],
      });
      await applyExtraction(andy.id, msg(`wo-${id}`, "tickets@example.com", `Your ${title} tickets`), x);
    };
    await buy("a", "Ghost Signal", "The Gate", "Skiddle", 80);
    await buy("b", "Jo's 40th", "The Gate", "Bank transfer", 81);
    await buy("c", "Gwen Lyre", "Chapter", "Skiddle", 82);

    const list = await listingFor("cardiff", from, to);
    const titles = list.map((g) => g.title);
    for (const t of ["Concrete Swans", "Pylon Kids", "Mild Peril", "Salt Marsh Choir", "Ghost Signal"]) assert.ok(titles.includes(t), t);
    assert.ok(!titles.includes("Jo's 40th"), "a booking from no seller we know could be a private party: not listed");
    assert.ok(!titles.includes("Gwen Lyre"), "Chapter hasn't agreed to be listed");
    assert.deepEqual([...titles].map((t, i) => list[i].date), [...list.map((g) => g.date)].sort(), "in date order");
    const by = (t: string) => list.find((g) => g.title === t)!;
    assert.equal(by("Pylon Kids").unconfirmed, true);
    assert.equal(by("Mild Peril").movedFrom, futureDate(74));
    assert.equal(by("Salt Marsh Choir").soldOut, true);
    assert.equal(by("Concrete Swans").time, "19:00");
    const text = JSON.stringify(list);
    assert.doesNotMatch(text, /Listings Fan|Andy|@/, "the shared, cacheable listing holds no person");

    assert.deepEqual(await listedAreas(), [{ slug: "cardiff", name: "Cardiff", venues: 2 }]);
    assert.deepEqual(await coverageFor("cardiff"), { venues: 2, stale: [] });
    assert.deepEqual((await coverageFor("cardiff", new Date(Date.now() + 5 * 86_400_000))).stale, ["DEPOT", "The Gate"], "not read for three days");

    const fan = (await db.select().from(schema.users).where(eq(schema.users.email, "listings-fan@example.com")))[0];
    const swans = by("Concrete Swans").id;
    assert.deepEqual((await friendsGoing(fan.id, [swans])).get(swans), { you: true, names: [] });
    assert.equal((await friendsGoing(andy.id, [swans])).get(swans), undefined, "someone outside the fan's circle sees no names");

    assert.ok(await gigPage(by("Salt Marsh Choir").id, null), "a gig only a venue lists still has a public page");
  });

  await test("What's on reads naturally: days, times, who's going and coverage", async () => {
    const { dayLabel, timeLabel, goingLine, coverageLine, weeksWords } = await import("../src/lib/whats-on-words");
    assert.equal(dayLabel("2026-12-07", "2026-12-07"), "Tonight");
    assert.equal(dayLabel("2026-12-08", "2026-12-07"), "Tomorrow");
    assert.equal(dayLabel("2026-12-12", "2026-12-07"), "Sat 12 Dec");
    assert.equal(dayLabel("2027-01-08", "2026-12-07"), "Fri 8 Jan 2027");
    assert.deepEqual(["19:00", "19:30", "12:00", "00:15", null].map(timeLabel), ["7pm", "7:30", "12pm", "12:15", ""]);
    assert.equal(goingLine({ you: true, names: [] }), "You're going");
    assert.equal(goingLine({ you: true, names: ["Sam"] }), "You and Sam are going");
    assert.equal(goingLine({ you: false, names: ["Sam"] }), "Sam is going");
    assert.equal(goingLine({ you: false, names: ["Sam", "Jo"] }), "Sam and Jo are going");
    assert.equal(goingLine({ you: false, names: ["Sam", "Jo", "Priya", "Dan", "Alys"] }), "Sam, Jo, Priya and 2 others are going");
    assert.equal(goingLine({ you: false, names: [] }), null);
    assert.deepEqual(coverageLine({ venues: 1, stale: [] }), { text: "Listings from 1 venue.", stale: null });
    assert.deepEqual(coverageLine({ venues: 8, stale: ["Clwb Ifor Bach"] }), { text: "Listings from 7 of 8 venues.", stale: "Clwb Ifor Bach's are out of date." });
    assert.equal(coverageLine({ venues: 8, stale: ["Porter's", "Fuel Rock Club"] }).stale, "Porter's and Fuel Rock Club's are out of date.");
    assert.equal(weeksWords(8), "the next eight weeks");
  });

  await test("a listed gig's page names each seller once, alphabetically, and says whose listings it came from", async () => {
    const { gigPage } = await import("../src/lib/catalogue");
    const { sellerName } = await import("../src/lib/text");
    const db = await getDb();
    const id = async (title: string) => (await db.select().from(schema.events).where(eq(schema.events.title, title)))[0].id;

    const salt = (await gigPage(await id("Salt Marsh Choir"), null))!;
    assert.deepEqual(salt.sellers, [{ name: "See Tickets", url: "https://depotcardiff.seetickets.com/event/salt" }]);
    assert.equal(salt.soldOut, true);
    assert.equal(salt.area, "cardiff");
    assert.equal(salt.source?.venue, "DEPOT");
    const swans = (await gigPage(await id("Concrete Swans"), null))!;
    assert.deepEqual(swans.sellers.map((s) => s.name), ["Gigantic"]);
    const peril = (await gigPage(await id("Mild Peril"), null))!;
    assert.equal(peril.movedFrom, futureDate(74));
    assert.equal((await gigPage(await id("Pylon Kids"), null))!.unconfirmed, true);
    const ghost = (await gigPage(await id("Ghost Signal"), null))!;
    assert.deepEqual([ghost.sellers, ghost.source], [[], null], "a gig known only from a fan's ticket shows no seller and no source");
    assert.doesNotMatch(JSON.stringify(await gigPage(await id("Concrete Swans"), null)), /Listings Fan|@/, "the public page data holds no person");

    assert.equal(sellerName("https://clwbiforbach.seetickets.com/event/x", "Clwb Ifor Bach"), "See Tickets");
    assert.equal(sellerName("https://dice.fm/event/x", "Clwb Ifor Bach"), "DICE");
    assert.equal(sellerName("https://tixr.com/groups/tramshed", "Tramshed"), "Tixr");
    assert.equal(sellerName("https://fuelrockclub.co.uk/events/x", "Fuel Rock Club"), "Fuel Rock Club", "the venue's own site is the venue");
    assert.equal(sellerName("https://thegate.org.uk/whats-on/x", "The Gate"), "The Gate");
    assert.equal(sellerName("https://tickets.example.org/x", "The Gate"), "tickets.example.org", "an unknown seller is named by its address");
  });

  await test("the gig page answers in one sentence for every state", async () => {
    const { gigAnswer, readWhen } = await import("../src/lib/gig-answer");
    type Input = Parameters<typeof gigAnswer>[0];
    const base: Input = { signedIn: true, past: false, status: "scheduled", soldOut: false, movedFrom: null, unconfirmed: false, holding: false, you: false, names: [], count: 0, source: "Tramshed" };
    const say = (o: Partial<Input>) => gigAnswer({ ...base, ...o }).say?.map((p) => p.text).join("") ?? null;
    assert.equal(say({ names: ["Sam", "Jo"] }), "Sam and Jo are going. You haven't got a ticket.");
    assert.equal(say({}), "Nobody you know has a ticket yet.");
    assert.equal(say({ holding: true, you: true, names: ["Sam"] }), "You're going, with Sam.");
    assert.equal(say({ soldOut: true, names: ["Priya"] }), "Sold out. Priya is going.");
    assert.equal(say({ movedFrom: "Wed 16 Dec", names: ["Sam"] }), "Moved from Wed 16 Dec. Sam is going.");
    assert.equal(say({ status: "cancelled", holding: true }), "Cancelled. You had tickets.");
    assert.equal(gigAnswer({ ...base, status: "cancelled", holding: true }).say![1].tone, "warn");
    assert.equal(say({ unconfirmed: true }), "Not confirmed.");
    assert.equal(gigAnswer({ ...base, unconfirmed: true }).note, "It's no longer on Tramshed's listings. Check with the venue before you go.");
    assert.equal(say({ past: true, you: true, names: ["Sam", "Jo"] }), "You were there, and Sam and Jo were there.");
    assert.equal(say({ past: true }), "Were you there?");
    // Signed out: no friends, no "you", and no sentence unless the gig itself changed.
    assert.equal(say({ signedIn: false, names: ["Sam"] }), null);
    assert.equal(say({ signedIn: false, soldOut: true, names: ["Sam"] }), "Sold out.");
    assert.equal(gigAnswer({ ...base, count: 12 }).count, "12 people say they're going.");
    assert.equal(gigAnswer({ ...base, past: true, count: 1 }).count, "1 person says they were there.");
    const now = new Date("2026-12-07T10:00:00Z");
    assert.deepEqual([new Date("2026-12-07T06:00:00Z"), new Date("2026-12-06T06:00:00Z"), new Date("2026-12-03T06:00:00Z")].map((d) => readWhen(d, now)), ["today", "yesterday", "4 days ago"]);
  });
}

console.log("Community catalogue");

{
  const { gigPage, venuePage, artistPage, setAttendance } = await import("../src/lib/catalogue");
  const fan = await upsertUser({ email: "fan@example.com", name: "Private Fan" });
  const other = await upsertUser({ email: "other@example.com", name: "Other Fan" });
  const PAST = futureDate(-20);
  let eventId = "";
  let fanBookingId = "";

  await test("a captured ticket gives the gig, its venue and its artists public pages", async () => {
    const x = normalise({
      kind: "purchase",
      provider: "DICE",
      order_ref: "COMM-1",
      event: { title: "Adwaith", artists: ["Adwaith", "Melin Melyn"], venue_name: "Le Pub", venue_city: "Newport", date: PAST },
      quantity: 2,
      total_pence: 3000,
      confidence: 0.95,
      uncertain_fields: [],
    });
    const r = await applyExtraction(fan.id, msg("c1", "tickets@dice.fm", "Your Adwaith tickets"), x);
    fanBookingId = r.bookingId!;
    const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, fanBookingId));
    eventId = b.eventId;
    const page = await gigPage(eventId, null);
    assert.ok(page);
    assert.equal(page.gig.venue?.name, "Le Pub");
    assert.deepEqual(page.artists.map((a) => a.name), ["Adwaith", "Melin Melyn"]);
    assert.equal(page.gig.count, 0, "holding a ticket does not count as attending until the fan says so");
    assert.ok(await venuePage(page.gig.venue!.id));
    const artist = await artistPage(page.artists[1].id);
    assert.equal(artist?.gigs[0].id, eventId);
  });

  await test("I was there is opt-in, counted once per fan, and removable", async () => {
    assert.equal(await setAttendance(fan.id, eventId, true), true);
    await setAttendance(fan.id, eventId, true);
    await setAttendance(other.id, eventId, true);
    assert.equal((await gigPage(eventId, fan.id))!.gig.count, 2);
    assert.equal((await gigPage(eventId, fan.id))!.mine, true);
    assert.equal((await gigPage(eventId, null))!.mine, false);
    await setAttendance(other.id, eventId, false);
    assert.equal((await gigPage(eventId, other.id))!.gig.count, 1);
    assert.equal((await gigPage(eventId, other.id))!.mine, false);
  });

  await test("public pages carry no names, emails, prices or order details", async () => {
    const page = (await gigPage(eventId, null))!;
    const venue = await venuePage(page.gig.venue!.id);
    const artist = await artistPage(page.artists[0].id);
    const out = JSON.stringify([page, venue, artist]);
    for (const secret of ["Private Fan", "fan@example.com", "Other Fan", "COMM-1", "3000", "DICE", fan.id, fanBookingId]) assert.ok(!out.includes(secret), secret);
  });

  await test("hiding the only booking takes the gig, venue and artist pages down", async () => {
    const page = (await gigPage(eventId, null))!;
    await db.update(schema.bookings).set({ shared: false }).where(eq(schema.bookings.id, fanBookingId));
    assert.equal(await gigPage(eventId, null), null);
    assert.equal(await venuePage(page.gig.venue!.id), null);
    assert.equal(await artistPage(page.artists[0].id), null);
    assert.equal(await setAttendance(other.id, eventId, true), false);
    assert.equal(await gigPage("not-a-uuid", null), null);
  });
}

console.log("Claimable pages");

{
  process.env.ADMIN_EMAILS = "andy@example.com";
  const { venuePage, artistPage } = await import("../src/lib/catalogue");
  const { requestClaim, decideClaim, managerOf, updateProfile, myClaims, allClaims, cleanUrl } = await import("../src/lib/claims");
  const promoter = await upsertUser({ email: "promoter@example.com", name: "Pat Promoter" });
  const x = normalise({
    kind: "purchase",
    provider: "DICE",
    order_ref: "CLAIM-1",
    event: { title: "Buzzard Buzzard Buzzard", artists: ["Buzzard Buzzard Buzzard"], venue_name: "The Globe", venue_city: "Cardiff", date: futureDate(30) },
    quantity: 2,
    confidence: 0.95,
    uncertain_fields: [],
  });
  const r = await applyExtraction(andy.id, msg("cl1", "tickets@dice.fm", "Your tickets"), x);
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, r.bookingId!));
  const [ev] = await db.select().from(schema.events).where(eq(schema.events.id, b.eventId));
  const venueId = ev.venueId!;
  const [ea] = await db.select().from(schema.eventArtists).where(eq(schema.eventArtists.eventId, ev.id));
  let claimId = "";

  await test("a claim waits for a human check and changes nothing until approved", async () => {
    assert.equal((await requestClaim(promoter.id, "venue", venueId, "", "short")).ok, false);
    assert.equal((await requestClaim(promoter.id, "venue", "not-a-uuid", "Promoter", "See our website staff page")).ok, false);
    assert.equal((await requestClaim(promoter.id, "venue", venueId, "Promoter", "See theglobe.example staff page")).ok, true);
    await requestClaim(promoter.id, "venue", venueId, "Promoter", "Sent twice by mistake, same person");
    const mine = await myClaims(promoter.id);
    assert.equal(mine.length, 1, "one claim per person per page");
    assert.equal(mine[0].status, "pending");
    claimId = mine[0].id;
    assert.equal((await venuePage(venueId))!.venue.verified, false);
    assert.equal(await managerOf(promoter.id, "venue", venueId), false);
    assert.equal((await updateProfile(promoter.id, "venue", venueId, { bio: "Ours", websiteUrl: "" })).ok, false);
  });

  await test("only an admin can approve, and approval lets the manager edit the page", async () => {
    assert.equal((await decideClaim(promoter, claimId, true)).ok, false, "claimants cannot approve themselves");
    assert.equal((await decideClaim(andy, claimId, true)).ok, true);
    assert.equal(await managerOf(promoter.id, "venue", venueId), true);
    assert.equal(await managerOf(john.id, "venue", venueId), false);
    assert.equal((await updateProfile(john.id, "venue", venueId, { bio: "Hijack", websiteUrl: "" })).ok, false);
    assert.equal((await updateProfile(promoter.id, "venue", venueId, { bio: "x", websiteUrl: "javascript:alert(1)" })).ok, false);
    assert.equal((await updateProfile(promoter.id, "venue", venueId, { bio: "x", websiteUrl: "", capacity: "lots" })).ok, false);
    assert.equal((await updateProfile(promoter.id, "venue", venueId, { bio: "Independent 350-cap room.", websiteUrl: "theglobe.example", capacity: "350" })).ok, true);
    const { venue } = (await venuePage(venueId))!;
    assert.equal(venue.verified, true);
    assert.equal(venue.capacity, 350);
    assert.equal(venue.websiteUrl, "https://theglobe.example/");
    assert.equal(cleanUrl("ftp://x.example"), false);
  });

  await test("the public page never shows who manages it", async () => {
    const out = JSON.stringify(await venuePage(venueId));
    for (const secret of ["Pat Promoter", "promoter@example.com", promoter.id, "staff page"]) assert.ok(!out.includes(secret), secret);
    assert.equal((await allClaims()).some((c) => c.claimant.email === "promoter@example.com"), true);
  });

  await test("artists can be claimed too, and revoking removes verified and edit rights", async () => {
    await requestClaim(promoter.id, "artist", ea.artistId, "Manager", "Listed as manager on the band website");
    const artistClaim = (await myClaims(promoter.id)).find((c) => c.kind === "artist")!;
    await decideClaim(andy, artistClaim.id, true);
    assert.equal((await artistPage(ea.artistId))!.artist.verified, true);
    await decideClaim(andy, claimId, false, "Could not confirm");
    assert.equal((await venuePage(venueId))!.venue.verified, false);
    assert.equal((await updateProfile(promoter.id, "venue", venueId, { bio: "Still here", websiteUrl: "" })).ok, false);
    assert.equal((await requestClaim(promoter.id, "venue", venueId, "Promoter", "Now with a work email address")).ok, true);
    assert.equal((await myClaims(promoter.id)).find((c) => c.kind === "venue")!.status, "pending");
  });
}

console.log("A claimed venue adds its own gigs");

{
  process.env.ADMIN_EMAILS = "andy@example.com";
  const { requestClaim, decideClaim, allClaims } = await import("../src/lib/claims");
  const { addVenueGig, changeVenueGig, setVenueGigCancelled, manualEventIds, checkGig } = await import("../src/lib/venue-gigs");
  const { venuePage, gigPage } = await import("../src/lib/catalogue");
  const { listingFor } = await import("../src/lib/whats-on");
  const { importListings } = await import("../src/lib/listings");
  const db = await getDb();
  const [porters] = await db.select().from(schema.venues).where(eq(schema.venues.nameKey, "porter s|cardiff"));
  const manager = await upsertUser({ email: "porters-manager@example.com", name: "Porter's Manager" });
  const stranger = await upsertUser({ email: "stranger@example.com", name: "Someone Else" });
  const gig = (o: Partial<Parameters<typeof addVenueGig>[2]> = {}) => ({ headliner: "Cormorant", support: "Small Hours, Bramble", date: futureDate(50), doors: "19:30", ticketUrl: "https://www.skiddle.com/e/999?utm_source=x", ...o });
  let eventId = "";

  await test("a venue in an area has a page before its first gig, so it can be claimed", async () => {
    const page = await venuePage(porters.id);
    assert.ok(page);
    assert.deepEqual(page.gigs, []);
    await requestClaim(manager.id, "venue", porters.id, "Manager", "I run Porter's, see porterscardiff.example");
    const claim = (await allClaims()).find((c) => c.claimant.email === "porters-manager@example.com")!;
    assert.equal((await decideClaim(andy, claim.id, true)).ok, true);
  });

  await test("only the venue's managers can add its gigs, and what they type is checked", async () => {
    assert.equal((await addVenueGig(stranger.id, porters.id, gig())).ok, false, "not a manager");
    assert.deepEqual(checkGig(gig({ headliner: " " }), futureDate(0)), { ok: false, message: "Say who's on." });
    assert.deepEqual(checkGig(gig({ date: futureDate(-1) }), futureDate(0)), { ok: false, message: "That date has passed." });
    assert.deepEqual(checkGig(gig({ doors: "half seven" }), futureDate(0)), { ok: false, message: "Doors needs a time, like 19:30." });
    assert.deepEqual(checkGig(gig({ ticketUrl: "javascript:alert(1)" }), futureDate(0)), { ok: false, message: "The ticket link needs to be a web address." });
  });

  await test("a manager's gig is live at once on What's on and its gig page, and the edit is recorded with who", async () => {
    const r = await addVenueGig(manager.id, porters.id, gig());
    assert.ok(r.ok);
    eventId = r.eventId;
    const listed = await listingFor("cardiff", futureDate(0), futureDate(100));
    const row = listed.find((g) => g.id === eventId)!;
    assert.ok(row, "on What's on straight away, with no daily read needed");
    assert.deepEqual(row.support, ["Small Hours", "Bramble"]);
    assert.equal(row.time, "19:30");
    const page = (await gigPage(eventId, null))!;
    assert.deepEqual(page.sellers, [{ name: "Skiddle", url: "https://www.skiddle.com/e/999" }]);
    assert.deepEqual([...(await manualEventIds(porters.id, [eventId]))], [eventId]);
    const [edit] = await db.select().from(schema.eventEdits).where(eq(schema.eventEdits.eventId, eventId));
    assert.deepEqual([edit.action, edit.userId, edit.venueId], ["added", manager.id, porters.id]);
  });

  await test("a manager corrects and cancels only their own venue's gigs, and can take a cancellation back", async () => {
    assert.equal((await changeVenueGig(stranger.id, eventId, gig({ headliner: "Hijacked" }))).ok, false);
    assert.equal((await setVenueGigCancelled(stranger.id, eventId, true)).ok, false);
    // A gig read from another venue's listings isn't theirs to change here.
    const swans = (await db.select().from(schema.events).where(eq(schema.events.title, "Concrete Swans")))[0];
    assert.equal((await changeVenueGig(manager.id, swans.id, gig())).ok, false);

    assert.ok((await changeVenueGig(manager.id, eventId, gig({ date: futureDate(52), doors: "20:00", support: "" }))).ok);
    const [moved] = await db.select().from(schema.events).where(eq(schema.events.id, eventId));
    assert.deepEqual([moved.eventDate, moved.movedFrom, moved.doorsTime], [futureDate(52), futureDate(50), "20:00"]);
    const billed = await db.select().from(schema.eventArtists).where(eq(schema.eventArtists.eventId, eventId));
    assert.equal(billed.length, 1, "support taken off");

    assert.ok((await setVenueGigCancelled(manager.id, eventId, true)).ok);
    assert.equal((await db.select().from(schema.events).where(eq(schema.events.id, eventId)))[0].status, "cancelled");
    assert.ok((await setVenueGigCancelled(manager.id, eventId, false)).ok);
    assert.equal((await db.select().from(schema.events).where(eq(schema.events.id, eventId)))[0].status, "scheduled");
    const edits = await db.select().from(schema.eventEdits).where(eq(schema.eventEdits.eventId, eventId)).orderBy(schema.eventEdits.createdAt);
    assert.deepEqual(edits.map((e) => e.action), ["added", "changed", "cancelled", "restored"]);
    assert.deepEqual(edits[1].changes.date, [futureDate(50), futureDate(52)]);
    assert.ok(edits.every((e) => e.userId === manager.id));
  });

  await test("a manager's gig is never marked Not confirmed by the daily read", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const realFetch = globalThis.fetch;
    // Every read source fails (no network in tests): nothing a manager added is touched.
    globalThis.fetch = (async () => new Response("down", { status: 503 })) as typeof fetch;
    try {
      await importListings("cron");
    } finally {
      globalThis.fetch = realFetch;
    }
    const [still] = await db.select().from(schema.events).where(eq(schema.events.id, eventId));
    assert.equal(still.unconfirmedSince, null);
    const [source] = await db
      .select()
      .from(schema.listingSources)
      .where(and(eq(schema.listingSources.venueId, porters.id), eq(schema.listingSources.kind, "manual")));
    assert.deepEqual([source.permissionNote, source.lastAttemptAt], ["Agreed on their claimed page", null], "the manual source is never read");
  });
}

console.log("Email sign-in and forwarding");

await test("a sign-in link works once, then not again", async () => {
  const { sendSignInLink, redeemSignInToken } = await import("../src/lib/magic");
  const logged: string[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    assert.equal(await sendSignInLink("Mac.User@Mac.com", "/invite/abc"), true);
  } finally {
    console.log = realLog;
  }
  const token = logged.join("\n").match(/token=([\w-]+)/)?.[1];
  assert.ok(token, "link printed locally");
  assert.deepEqual(await redeemSignInToken(token!), { email: "mac.user@mac.com", next: "/invite/abc" });
  assert.equal(await redeemSignInToken(token!), null, "single use");
  assert.equal(await redeemSignInToken("made-up"), null);
});

await test("after asking for a link, the address is kept in a cookie and never in the URL", async () => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../src/app/api/auth/email/route");
  const form = new FormData();
  form.set("email", "Private.Person@icloud.com");
  const realLog = console.log;
  console.log = () => {};
  let res: Response;
  try {
    res = await POST(new NextRequest("http://localhost/api/auth/email", { method: "POST", body: form }));
  } finally {
    console.log = realLog;
  }
  const location = res.headers.get("location") ?? "";
  assert.match(location, /\/\?sent=1$/);
  assert.doesNotMatch(decodeURIComponent(location), /private\.person|icloud/i, "no address in the URL");
  const cookie = res.headers.get("set-cookie") ?? "";
  assert.match(decodeURIComponent(cookie), /tb_link_sent=pr•••••@icloud\.com;/, "only a masked address is kept");
  assert.doesNotMatch(decodeURIComponent(cookie), /private\.person/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Max-Age=900/);

  const { maskEmail } = await import("../src/lib/magic");
  assert.equal(maskEmail("jo@mac.com"), "j•••••@mac.com", "a short name keeps one letter");
  assert.equal(maskEmail("a@b.co"), "a•••••@b.co");
  assert.equal(maskEmail("abcdefghijkl@gmail.com"), "ab•••••@gmail.com", "the length isn't given away");
});

await test("sign-in links are rate limited per address", async () => {
  const { sendSignInLink } = await import("../src/lib/magic");
  const realLog = console.log;
  console.log = () => {};
  try {
    for (let i = 0; i < 5; i++) assert.equal(await sendSignInLink("spam@example.com"), true);
    assert.equal(await sendSignInLink("spam@example.com"), false);
  } finally {
    console.log = realLog;
  }
});

await test("a forwarded email from a mac.com user becomes a booking with its PDF kept", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.INBOUND_ADDRESS = "tickets@in.example.com";
  const { forwardingAddress, storeInbound, originalSender } = await import("../src/lib/inbound");
  const { processMessage } = await import("../src/lib/capture");
  const { getAttachment } = await import("../src/lib/mail");
  const mac = await upsertUser({ email: "fan@mac.com", name: "Mac Fan" });

  const address = await forwardingAddress(mac.id);
  assert.match(address!, /^tickets\+[a-z0-9]{8}@in\.example\.com$/);
  assert.equal(await forwardingAddress(mac.id), address, "stable");
  const alias = address!.split("+")[1].split("@")[0];

  const body = `Here you go\n\nBegin forwarded message:\n\nFrom: Gigantic Tickets <noreply@gigantic.com>\nSubject: Your tickets\n\nOrder 777 confirmed. ${"Details ".repeat(40)}`;
  assert.equal(originalSender(body), "Gigantic Tickets <noreply@gigantic.com>");
  const pdf = Buffer.from("%PDF-1.4 fake ticket");
  const payload = {
    MessageID: "pm-1",
    From: "fan@mac.com",
    FromFull: { Email: "fan@mac.com" },
    ToFull: [{ Email: address!, MailboxHash: alias }],
    MailboxHash: alias,
    Subject: "Fwd: Your tickets",
    TextBody: body,
    Attachments: [{ Name: "tickets.pdf", Content: pdf.toString("base64"), ContentType: "application/pdf", ContentLength: pdf.length }],
  };

  assert.deepEqual(await storeInbound({ ...payload, MailboxHash: "nobody", ToFull: [] }), { status: "rejected", reason: "Unknown alias" });
  const stranger = await storeInbound({ ...payload, MessageID: "pm-x", From: "random@evil.com", FromFull: { Email: "random@evil.com" } });
  assert.equal(stranger.status, "rejected", "strangers can't post to someone's address");
  if (stranger.status !== "rejected") return;
  assert.doesNotMatch(stranger.reason, /evil\.com/, "the reason is safe to log");
  assert.deepEqual(stranger.wrongSender, { userId: mac.id, sender: "random@evil.com" });

  // The account holder is told, once a day at most, and the sender never is.
  const { noticeDroppedForward } = await import("../src/lib/inbound");
  const notices: string[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => void notices.push(a.join(" "));
  try {
    assert.equal(await noticeDroppedForward(mac.id, "random@evil.com"), true);
    assert.equal(await noticeDroppedForward(mac.id, "random@evil.com"), false, "no second notice the same day");
    assert.equal(await noticeDroppedForward(mac.id, "random@evil.com", new Date(Date.now() + 25 * 3_600_000)), true);
  } finally {
    console.log = realLog;
  }
  assert.equal(notices.length, 2);
  assert.match(notices[0], /\[mail\] to fan@mac\.com/);
  assert.match(notices[0], /forward it again from fan@mac\.com/);

  const stored = await storeInbound(payload);
  assert.equal(stored.status, "stored");
  if (stored.status !== "stored") return;
  assert.equal((await storeInbound(payload)).status, "duplicate", "Postmark retries don't double up");

  const realFetch = globalThis.fetch;
  let prompt = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("api.anthropic.com")) {
      const req = JSON.parse(String(init?.body));
      prompt = JSON.stringify(req.messages);
      return new Response(
        JSON.stringify({
          id: "msg_in",
          type: "message",
          role: "assistant",
          model: req.model,
          stop_reason: "tool_use",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 10 },
          content: [
            {
              type: "tool_use",
              id: "tu_in",
              name: "record_ticket_email",
              input: {
                kind: "purchase",
                provider: "Gigantic",
                order_ref: "777",
                event: { title: "Forwarded Gig", artists: ["Forwarded Gig"], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", date: futureDate(20) },
                quantity: 2,
                total_pence: 5000,
                confidence: 0.95,
                uncertain_fields: [],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;
  try {
    const out = await processMessage(mac.id, stored.messageId, new Date(), true);
    assert.equal(out.outcome, "booking", out.detail);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.match(prompt, /Gigantic/, "Claude sees the original sender");
  const [v] = await visibleBookings(mac.id);
  assert.equal(v.event.title, "Forwarded Gig");
  assert.equal(v.files[0]?.fileName, "tickets.pdf");
  const db = await getDb();
  const [file] = await db.select().from(schema.ticketFiles).where(eq(schema.ticketFiles.bookingId, v.booking.id));
  assert.deepEqual(await getAttachment(mac.id, file.messageId, file.attachmentId), pdf);
  const other = await upsertUser({ email: "other@example.com" });
  await assert.rejects(getAttachment(other.id, file.messageId, file.attachmentId), "another user can't read it");
  const [kept] = await db.select().from(schema.inboundMessages).where(eq(schema.inboundMessages.userId, mac.id));
  assert.equal(kept.text, "", "a placed forwarded email's text is cleared");
});

await test("an unplaced forwarded email keeps its text for a fix, then the sweep clears it", async () => {
  const { forwardingAddress, storeInbound, sweepInbound, releaseInbound, INBOUND_RETENTION_DAYS } = await import("../src/lib/inbound");
  const user = await upsertUser({ email: "yahoo.user@yahoo.co.uk", name: "Yahoo User" });
  const alias = (await forwardingAddress(user.id))!.match(/\+([a-z0-9]+)@/)![1];
  const stored = await storeInbound({
    MessageID: "pm-unplaced",
    From: "Yahoo User <yahoo.user@yahoo.co.uk>",
    FromFull: { Email: "yahoo.user@yahoo.co.uk" },
    MailboxHash: alias,
    Subject: "Fwd: your order",
    TextBody: "Some ticket email the app can't place",
    Date: new Date().toUTCString(),
  });
  assert.equal(stored.status, "stored");
  if (stored.status !== "stored") return;
  const db = await getDb();
  const textOf = async () =>
    (await db.select().from(schema.inboundMessages).where(eq(schema.inboundMessages.userId, user.id)))[0].text;
  await releaseInbound(user.id, stored.messageId, "unmatched");
  assert.notEqual(await textOf(), "", "kept while it waits for the user's fix");
  assert.equal(await sweepInbound(), 0, "nothing is old enough yet");
  const later = new Date(Date.now() + (INBOUND_RETENTION_DAYS + 1) * 86_400_000);
  assert.ok((await sweepInbound(later)) >= 1);
  assert.equal(await textOf(), "", "cleared after the retention window");
});

console.log("Outlook (Microsoft Graph)");

await test("an Outlook-only user's scan reads Graph, skips marketing, and keeps the ticket PDF readable", async () => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.MICROSOFT_CLIENT_ID = "ms-client";
  process.env.MICROSOFT_CLIENT_SECRET = "ms-secret";
  const { storeMicrosoftTokens } = await import("../src/lib/microsoft");
  const { scanUser } = await import("../src/lib/capture");
  const { getAttachment } = await import("../src/lib/mail");
  const kim = await upsertUser({ email: "kim@outlook.com", name: "Kim" });
  // Expired access token: the first Graph call has to refresh, and Microsoft rotates the refresh token.
  await storeMicrosoftTokens(kim.id, { access_token: "old-at", expires_in: 0, refresh_token: "rt-1" }, "kim@outlook.com");

  const pdf = Buffer.from("%PDF-1.4 outlook ticket");
  const calls: string[] = [];
  let refreshedWith = "";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    const headers = new Headers(init?.headers);
    if (url.startsWith("https://login.microsoftonline.com/common/oauth2/v2.0/token")) {
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("grant_type"), "refresh_token");
      refreshedWith = body.get("refresh_token") ?? "";
      return json({ access_token: "new-at", expires_in: 3600, refresh_token: "rt-2", scope: "Mail.Read User.Read" });
    }
    if (url.startsWith("https://graph.microsoft.com/")) {
      assert.equal(headers.get("authorization"), "Bearer new-at");
      assert.match(headers.get("prefer") ?? "", /ImmutableId/);
      const path = decodeURIComponent(url.replace("https://graph.microsoft.com/v1.0", ""));
      if (path.startsWith("/me/messages?")) {
        assert.match(path, /received>=\d{4}-\d{2}-\d{2} AND \(from:ticketmaster OR /);
        return json({ value: [{ id: "AAk/promo=" }, { id: "AAk/order+1=" }] });
      }
      if (path.startsWith("/me/messages/AAk/order+1=/attachments?"))
        return json({
          value: [
            { "@odata.type": "#microsoft.graph.fileAttachment", id: "att/1", name: "tickets.pdf", contentType: "application/pdf", size: pdf.length },
            { "@odata.type": "#microsoft.graph.itemAttachment", id: "att/2", name: "Fwd: something", size: 10 },
          ],
        });
      if (path === "/me/messages/AAk/order+1=/attachments/att/1/$value") return new Response(new Uint8Array(pdf), { status: 200 });
      if (path.startsWith("/me/messages/AAk/order+1=?")) {
        assert.match(headers.get("prefer") ?? "", /body-content-type="html"/);
        return json({
          id: "AAk/order+1=",
          subject: "Your Ticketmaster order: Outlook Nights",
          receivedDateTime: new Date().toISOString(),
          from: { emailAddress: { name: "Ticketmaster UK", address: "customer_support@email.ticketmaster.co.uk" } },
          body: { contentType: "html", content: "<p>2 x General Admission &pound;25.00</p><p>Total &pound;52.00</p>" },
          hasAttachments: true,
        });
      }
      if (path.startsWith("/me/messages/AAk/promo=?"))
        return json({
          id: "AAk/promo=",
          subject: "Last chance: 20% off festival tickets",
          from: { emailAddress: { address: "news@email.ticketmaster.co.uk" } },
          body: { contentType: "html", content: "<p>promo</p>" },
          hasAttachments: false,
        });
    }
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      return json({
        id: "msg_ms",
        type: "message",
        role: "assistant",
        model: body.model,
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
        content: [
          {
            type: "tool_use",
            id: "tu_ms",
            name: "record_ticket_email",
            input: {
              kind: "purchase",
              provider: "Ticketmaster",
              order_ref: "OUT-1",
              event: { title: "Outlook Nights", artists: ["Outlook Nights"], venue_name: "Rough Trade", venue_city: "Bristol", date: futureDate(25) },
              quantity: 2,
              price_per_ticket_pence: 2500,
              total_pence: 5200,
              confidence: 0.94,
              uncertain_fields: [],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;

  try {
    const summary = await scanUser(kim.id);
    assert.equal(summary.scanned, 2);
    assert.equal(summary.newBookings, 1);
    assert.equal(summary.ignored, 1, "promo never reaches the model");
    assert.ok(!summary.reauth && !summary.reauthOutlook);
    assert.ok(!calls.some((u) => u.includes("googleapis.com")), "no Google calls for an Outlook-only user");
    assert.equal(refreshedWith, "rt-1");
    const [v] = await visibleBookings(kim.id);
    assert.equal(v.event.title, "Outlook Nights");
    assert.equal(v.files.length, 1, "only the real file attachment is kept, not the attached email");
    const db = await getDb();
    const [file] = await db.select().from(schema.ticketFiles).where(eq(schema.ticketFiles.bookingId, v.booking.id));
    assert.ok(file.messageId.startsWith("ms_"));
    assert.deepEqual(await getAttachment(kim.id, file.messageId, file.attachmentId), pdf);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, kim.id));
    assert.equal(await decrypt(u.microsoftRefreshTokenEnc!), "rt-2", "rotated refresh token is kept");
    assert.ok(u.microsoftLastScanAt, "Outlook watermark moves once the backlog is cleared");
    assert.equal(u.lastScanAt, null, "the Gmail watermark is untouched");
    assert.equal((await scanUser(kim.id)).scanned, 0, "processed emails are never read twice");
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("expired Outlook access is reported without stopping the Gmail scan, and disconnecting forgets it", async () => {
  const { storeTokens } = await import("../src/lib/google");
  const { storeMicrosoftTokens, disconnectMicrosoft } = await import("../src/lib/microsoft");
  const { scanUser } = await import("../src/lib/capture");
  const both = await upsertUser({ email: "both@example.com", name: "Both" });
  await storeTokens(both.id, { access_token: "g-at", expires_in: 3600, refresh_token: "g-rt" });
  await storeMicrosoftTokens(both.id, { access_token: "m-at", expires_in: 3600, refresh_token: "m-rt" }, "both@contoso.com");
  const realFetch = globalThis.fetch;
  let gmailListed = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/gmail/v1/users/me/messages?")) {
      gmailListed = true;
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    }
    if (url.startsWith("https://graph.microsoft.com/")) return new Response("{}", { status: 401 });
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;
  try {
    const summary = await scanUser(both.id);
    assert.ok(gmailListed);
    assert.equal(summary.reauth, undefined, "Gmail is fine");
    assert.equal(summary.reauthOutlook, true);
  } finally {
    globalThis.fetch = realFetch;
  }
  await disconnectMicrosoft(both.id);
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, both.id));
  assert.equal(u.microsoftRefreshTokenEnc, null);
  assert.equal(u.microsoftAccessTokenEnc, null);
  assert.equal(u.microsoftEmail, null);
  assert.ok(u.googleRefreshTokenEnc, "Google stays connected");
});

console.log("Google sign-in is separate from the Gmail connection");

await test("signing in asks Google for identity only; connecting Gmail asks for mail and calendar", async () => {
  process.env.GOOGLE_CLIENT_ID = "test-client";
  const { signInUrl, connectUrl } = await import("../src/lib/google");
  const signIn = new URL(signInUrl("s1")).searchParams;
  assert.equal(signIn.get("scope"), "openid email profile");
  assert.equal(signIn.get("access_type"), null, "no refresh token is asked for at sign-in");
  const connect = new URL(connectUrl("s2")).searchParams;
  assert.ok(connect.get("scope")!.includes("gmail.readonly"));
  assert.ok(connect.get("scope")!.includes("calendar.events.owned"));
  assert.equal(connect.get("access_type"), "offline");
  assert.equal(signIn.get("redirect_uri"), connect.get("redirect_uri"), "both flows share the one registered callback");
});

await test("an account with no mailbox scans nothing and isn't told to reconnect Gmail", async () => {
  const { scanUser } = await import("../src/lib/capture");
  const fresh = await upsertUser({ email: "fresh@example.com", name: "Fresh" });
  assert.equal(fresh.googleRefreshTokenEnc, null);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    throw new Error(`Unexpected fetch in test: ${String(input instanceof Request ? input.url : input)}`);
  }) as typeof fetch;
  try {
    const summary = await scanUser(fresh.id);
    assert.equal(summary.scanned, 0);
    assert.ok(!summary.reauth && !summary.reauthOutlook);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test("connecting Gmail records the mailbox; disconnecting revokes access and forgets it, keeping the account", async () => {
  const { storeTokens, disconnectGoogle } = await import("../src/lib/google");
  // Signed in by email link with one address, connects a Gmail mailbox with another.
  const mixed = await upsertUser({ email: "mixed@icloud.com", name: "Mixed" });
  await storeTokens(mixed.id, { access_token: "at", expires_in: 3600, refresh_token: "rt-secret" }, "Mixed.Gigs@gmail.com");
  const db = await getDb();
  let [u] = await db.select().from(schema.users).where(eq(schema.users.id, mixed.id));
  assert.equal(u.email, "mixed@icloud.com", "the sign-in address is untouched");
  assert.equal(u.googleEmail, "mixed.gigs@gmail.com");

  // A token refresh passes no mailbox and must leave it alone.
  await storeTokens(mixed.id, { access_token: "at-2", expires_in: 3600 });
  [u] = await db.select().from(schema.users).where(eq(schema.users.id, mixed.id));
  assert.equal(u.googleEmail, "mixed.gigs@gmail.com");

  const realFetch = globalThis.fetch;
  const revoked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://oauth2.googleapis.com/revoke") {
      revoked.push(String(init?.body));
      return new Response("{}", { status: 200 });
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  }) as typeof fetch;
  try {
    await disconnectGoogle(mixed.id);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(revoked, ["token=rt-secret"]);
  [u] = await db.select().from(schema.users).where(eq(schema.users.id, mixed.id));
  assert.equal(u.googleRefreshTokenEnc, null);
  assert.equal(u.googleAccessTokenEnc, null);
  assert.equal(u.googleEmail, null);
  assert.equal(u.lastScanAt, null);
  assert.equal(u.email, "mixed@icloud.com");
});

await test("mailbox status names what's connected and only counts scans of connected mailboxes", async () => {
  const { storeTokens } = await import("../src/lib/google");
  const { mailboxStatus } = await import("../src/lib/mailboxes");
  const db = await getDb();
  const u = await upsertUser({ email: "status@example.com", name: "Status" });
  let s = mailboxStatus(u);
  assert.equal(s.connected, false);
  assert.equal(s.sources, "");
  assert.equal(s.lastScan, null);

  // A leftover Outlook watermark with no Outlook connection must not read as "checked".
  await storeTokens(u.id, { access_token: "at", expires_in: 3600, refresh_token: "rt" }, "status@gmail.com");
  await db.update(schema.users).set({ microsoftLastScanAt: new Date("2026-11-20T07:00:00Z") }).where(eq(schema.users.id, u.id));
  let [row] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  s = mailboxStatus(row);
  assert.equal(s.sources, "Gmail");
  assert.equal(s.lastScan, null, "Gmail connected but never read");

  await db.update(schema.users).set({ lastScanAt: new Date("2026-11-24T07:00:00Z") }).where(eq(schema.users.id, u.id));
  [row] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(mailboxStatus(row).lastScan, "24 Nov 2026, 07:00");
});

console.log("To do page");

await test("to-dos group by gig, with one line per person who owes and no duplicate unpaid summary", async () => {
  const { groupByGig, debtsFor } = await import("../src/lib/todo");
  const [base] = await visibleBookings(andy.id);
  assert.ok(base, "andy has a booking to build on");
  const held = (id: string, personId: string | null, ledger: { id: string; amountPence: number; paidAt: Date | null } | null) => ({
    id,
    idx: 0,
    label: null,
    status: "held",
    allocation: personId ? { personId, personName: personId === "p1" ? "Nicola Smith" : "John Jones", status: "going", isMe: false, linkedUserId: null } : null,
    ledger,
  });
  const v = {
    ...base,
    isOwner: true,
    stage: "prepare" as const,
    booking: { ...base.booking, status: "confirmed", needsReview: false },
    tickets: [
      held("t1", "p1", { id: "l1", amountPence: 1000, paidAt: null }),
      held("t2", "p1", { id: "l2", amountPence: 1500, paidAt: null }),
      held("t3", "p2", { id: "l3", amountPence: 1000, paidAt: new Date() }),
      held("t4", null, null),
    ],
  };
  const todos = todosFor([v]);
  assert.deepEqual(todos.map((t) => t.kind), ["assign", "unpaid", "journey"]);

  const [gig, ...rest] = groupByGig([v], todos);
  assert.equal(rest.length, 0);
  assert.deepEqual(gig.debts, [{ personName: "Nicola Smith", amountPence: 2500, entryIds: ["l1", "l2"] }]);
  assert.deepEqual(gig.chores.map((c) => c.key), ["assign", "journey"], "the unpaid summary gives way to the per-person lines");
  assert.equal(gig.chores[0].href, `/bookings/${v.booking.id}#who`);

  // Someone who merely holds a ticket on the booking sees no debts, and a gig with nothing to do is left out.
  assert.deepEqual(debtsFor({ ...v, isOwner: false }), []);
  const quiet = { ...v, stage: "booked" as const, tickets: [held("t3", "p2", { id: "l3", amountPence: 1000, paidAt: new Date() })] };
  assert.deepEqual(groupByGig([quiet], todosFor([quiet])), []);
});

console.log("First run");

await test("a new account starts first-run setup, and finishing it sticks", async () => {
  const { finishOnboarding } = await import("../src/lib/onboarding");
  const u = await upsertUser({ email: "newbie@example.com", name: "Newbie" });
  assert.equal(u.onboardedAt, null, "a brand-new account is sent to /welcome");
  await finishOnboarding(u.id);
  const [done] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.ok(done.onboardedAt instanceof Date);
  await finishOnboarding(u.id);
  const [again] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(again.onboardedAt!.getTime(), done.onboardedAt!.getTime(), "finishing twice keeps the first time");
  const back = await upsertUser({ email: "newbie@example.com", name: "Newbie" });
  assert.ok(back.onboardedAt, "signing in again doesn't restart setup");
});

await test("someone who joins through an invite skips setup", async () => {
  const friend = await upsertUser({ email: "invited@example.com", name: "Invited Friend" });
  assert.equal(friend.onboardedAt, null);
  const c = await myCircle(andy.id);
  const r = await acceptInvite(friend.id, await createInvite(andy.id, c!.circle.id));
  assert.equal(r.ok, true);
  const [row] = await db.select().from(schema.users).where(eq(schema.users.id, friend.id));
  assert.ok(row.onboardedAt, "joining counts as set up");
});

await test("connecting a mailbox only ever returns to the welcome screen or Mailboxes", async () => {
  const { connectReturn } = await import("../src/lib/onboarding");
  assert.equal(connectReturn("/welcome"), "/welcome");
  for (const bad of [null, undefined, "", "/dashboard", "//evil.example", "https://evil.example", "/welcome/../x"]) {
    assert.equal(connectReturn(bad), "/mailboxes", `refuses ${bad}`);
  }
});

await test("Mailboxes opens the row that matches the sign-in address", async () => {
  const { providerFor } = await import("../src/components/mailbox-row");
  const cases: [string, string][] = [
    ["a@gmail.com", "gmail"],
    ["a@googlemail.com", "gmail"],
    ["a@outlook.com", "microsoft"],
    ["a@hotmail.co.uk", "microsoft"],
    ["a@live.com", "microsoft"],
    ["a@icloud.com", "icloud"],
    ["a@me.com", "icloud"],
    ["a@yahoo.co.uk", "yahoo"],
    ["a@ticket-bastard.com", "other"],
    ["a@notlive.com", "other"],
  ];
  for (const [email, want] of cases) assert.equal(providerFor(email), want, email);
});

console.log("Sessions");

await test("signing out everywhere kills old sessions and unused sign-in links, and a new session still works", async () => {
  const { signSessionToken, userFromToken, revokeSessions } = await import("../src/lib/session-token");
  const db = await getDb();
  const user = await upsertUser({ email: "sessions@example.com", name: "Sess Ions" });
  const other = await upsertUser({ email: "bystander@example.com", name: "By Stander" });
  const phone = await signSessionToken(user.id);
  const laptop = await signSessionToken(user.id);
  const theirs = await signSessionToken(other.id);
  assert.equal((await userFromToken(phone))?.id, user.id);

  const soon = new Date(Date.now() + 600_000);
  await db.insert(schema.loginTokens).values([
    { tokenHash: "unused-link", email: user.email, expiresAt: soon },
    { tokenHash: "used-link", email: user.email, expiresAt: soon, usedAt: new Date() },
    { tokenHash: "their-link", email: other.email, expiresAt: soon },
  ]);

  await revokeSessions(user.id);
  assert.equal(await userFromToken(phone), null, "the phone is signed out");
  assert.equal(await userFromToken(laptop), null, "the laptop is signed out");
  assert.equal((await userFromToken(await signSessionToken(user.id)))?.id, user.id, "a fresh session works");
  assert.equal((await userFromToken(theirs))?.id, other.id, "nobody else is signed out");
  const left = (await db.select().from(schema.loginTokens)).map((t) => t.tokenHash).filter((h) => h.endsWith("-link")).sort();
  assert.deepEqual(left, ["their-link", "used-link"], "only this user's unused link goes");
});

await test("cookies from before session versions keep working until the first sign-out everywhere", async () => {
  const { SignJWT } = await import("jose");
  const { userFromToken, revokeSessions } = await import("../src/lib/session-token");
  const user = await upsertUser({ email: "old-cookie@example.com" });
  const secret = new TextEncoder().encode("tb-session:test");
  const old = await new SignJWT({ sub: user.id }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("1h").sign(secret);
  assert.equal((await userFromToken(old))?.id, user.id);
  await revokeSessions(user.id);
  assert.equal(await userFromToken(old), null);
});

await test("a session is refused once its account is gone, or if it wasn't signed by us", async () => {
  const { SignJWT } = await import("jose");
  const { signSessionToken, userFromToken } = await import("../src/lib/session-token");
  const db = await getDb();
  const user = await upsertUser({ email: "gone@example.com" });
  const token = await signSessionToken(user.id);
  await db.delete(schema.users).where(eq(schema.users.id, user.id));
  assert.equal(await userFromToken(token), null, "deleted account");

  const kept = await upsertUser({ email: "kept@example.com" });
  const forged = await new SignJWT({ sub: kept.id, sv: 0 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("not-our-secret"));
  assert.equal(await userFromToken(forged), null, "wrong secret");
  assert.equal(await userFromToken(undefined), null);
  assert.equal(await userFromToken("nonsense"), null);
});

console.log("Deleting an account");

await test("asking to delete cuts off email and sessions at once, keeps the rest for 14 days, and can be undone", async () => {
  const { requestDeletion, restoreAccount, purgeDueAccounts, purgeDate, GRACE_DAYS } = await import("../src/lib/account-deletion");
  const { signSessionToken, userFromToken } = await import("../src/lib/session-token");
  const db = await getDb();
  const user = await upsertUser({ email: "second-thoughts@example.com", name: "Second Thoughts" });
  const [gig] = await db.insert(schema.events).values({ title: "Grace Period", eventDate: GIG, eventKey: "grace-period-gig" }).returning();
  await db
    .update(schema.users)
    .set({ microsoftEmail: "st@outlook.com", microsoftRefreshTokenEnc: "enc", microsoftAccessTokenEnc: "enc", inboundAlias: "stalias01" })
    .where(eq(schema.users.id, user.id));
  await db.insert(schema.inboundMessages).values({ userId: user.id, fromAddress: user.email, subject: "Fwd: tickets", text: "raw email text" });
  await db.insert(schema.attendances).values({ userId: user.id, eventId: gig.id });
  await db.insert(schema.bookings).values({ ownerId: user.id, eventId: gig.id, provider: "DICE", dedupeKey: "st-1", quantity: 1 });
  const cookie = await signSessionToken(user.id);

  const when = await requestDeletion(user.id);
  const [after] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
  assert.ok(after.deletionRequestedAt);
  assert.equal(when?.getTime(), purgeDate(after.deletionRequestedAt).getTime());
  assert.equal(GRACE_DAYS, 14);
  assert.equal(after.microsoftRefreshTokenEnc, null, "mailbox disconnected");
  assert.equal(after.inboundAlias, null, "forwarding address gone");
  assert.equal((await db.select().from(schema.inboundMessages).where(eq(schema.inboundMessages.userId, user.id))).length, 0, "forwarded email gone");
  assert.equal((await db.select().from(schema.attendances).where(eq(schema.attendances.userId, user.id))).length, 0, "no longer counted on public pages");
  assert.equal(await userFromToken(cookie), null, "signed out everywhere");
  assert.equal((await db.select().from(schema.bookings).where(eq(schema.bookings.ownerId, user.id))).length, 1, "bookings wait out the grace period");

  // Asking twice doesn't restart the clock.
  await requestDeletion(user.id);
  const [again] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
  assert.equal(again.deletionRequestedAt?.getTime(), after.deletionRequestedAt.getTime());

  const day = 86_400_000;
  assert.deepEqual(await purgeDueAccounts(new Date(Date.now() + 13 * day)), { purged: 0, failed: 0 }, "not before day 14");
  await restoreAccount(user.id);
  assert.deepEqual(await purgeDueAccounts(new Date(Date.now() + 30 * day)), { purged: 0, failed: 0 }, "a kept account is never purged");
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, user.id))).length, 1);
});

await test("purging removes the leaver and hands friends their tickets, debts and circle", async () => {
  const { deletionImpact, purgeDueAccounts } = await import("../src/lib/account-deletion");
  const db = await getDb();
  const leaver = await upsertUser({ email: "leaver@example.com", name: "Lee Ver" });
  const friend = await upsertUser({ email: "stayer@example.com", name: "Stay Er" });
  const leaverCircle = (await myCircle(leaver.id))!.circle;
  const joined = await acceptInvite(friend.id, await createInvite(leaver.id, leaverCircle.id));
  assert.ok(joined.ok);

  const [gig] = await db.insert(schema.events).values({ title: "Handover Gig", eventDate: GIG, eventKey: "handover-gig" }).returning();
  const person = async (ownerId: string, linkedUserId: string) =>
    (await db.select().from(schema.people).where(eq(schema.people.ownerId, ownerId))).find((p) => p.linkedUserId === linkedUserId)!;
  const book = async (ownerId: string, holders: string[], totalPence: number) => {
    const [b] = await db
      .insert(schema.bookings)
      .values({ ownerId, eventId: gig.id, provider: "DICE", orderRef: "ORDER-1", dedupeKey: `handover-${ownerId}`, quantity: holders.length, totalPence })
      .returning();
    for (const [idx, personId] of holders.entries()) {
      const [t] = await db.insert(schema.tickets).values({ bookingId: b.id, idx }).returning();
      await db.insert(schema.allocations).values({ ticketId: t.id, personId });
      await syncLedgerForTicket(t.id);
    }
    return b;
  };

  // The leaver bought three: one each for themself, the friend and a guest without an account.
  const guest = await findOrCreatePerson(db, leaver.id, "Guest Only");
  const theirs = await book(leaver.id, [(await person(leaver.id, leaver.id)).id, (await person(leaver.id, friend.id)).id, guest.id], 9000);
  // The friend bought two for another night's worth: one for themself, one for the leaver.
  const friendsOwn = await book(friend.id, [(await person(friend.id, friend.id)).id, (await person(friend.id, leaver.id)).id], 5000);
  await db.insert(schema.loginTokens).values({ tokenHash: "leaver-link", email: leaver.email, expiresAt: new Date(Date.now() + 600_000) });

  const impact = await deletionImpact(leaver.id);
  assert.equal(impact.friendsHolding, 1);
  assert.equal(impact.ticketsHeld, 1, "the guest's ticket and the leaver's own don't count");
  assert.deepEqual(impact.balances, [
    { name: "Guest Only", netPence: 3000 },
    { name: "Stay Er", netPence: 3000 - 2500 },
  ]);
  assert.deepEqual(impact.circles, [{ name: leaverCircle.name, heir: "Stay Er" }]);

  await db.update(schema.users).set({ deletionRequestedAt: new Date(Date.now() - 15 * 86_400_000) }).where(eq(schema.users.id, leaver.id));
  assert.deepEqual(await purgeDueAccounts(), { purged: 1, failed: 0 });

  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, leaver.id))).length, 0, "the account is gone");
  assert.equal((await db.select().from(schema.bookings).where(eq(schema.bookings.id, theirs.id))).length, 0, "and its bookings");
  assert.equal((await db.select().from(schema.people).where(eq(schema.people.ownerId, leaver.id))).length, 0, "and its address book");
  assert.equal((await db.select().from(schema.loginTokens).where(eq(schema.loginTokens.email, leaver.email))).length, 0, "and its sign-in links");

  const friendBookings = await db.select().from(schema.bookings).where(eq(schema.bookings.ownerId, friend.id));
  const handed = friendBookings.find((b) => b.kind === "transfer_in")!;
  assert.ok(handed, "the friend has their ticket as one that was sent to them");
  assert.equal(handed.eventId, gig.id);
  assert.equal(handed.quantity, 1);
  assert.equal(handed.transferFromName, "Lee Ver");
  assert.equal(handed.pricePerTicketPence, 3000);
  assert.equal(handed.orderRef, null, "the leaver's order reference isn't passed on");
  const handedTickets = await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, handed.id));
  assert.equal(handedTickets.length, 1);
  const [alloc] = await db.select().from(schema.allocations).where(eq(schema.allocations.ticketId, handedTickets[0].id));
  assert.equal(alloc.personId, (await person(friend.id, friend.id)).id, "held by the friend themself");
  assert.equal((await db.select().from(schema.bookings).where(eq(schema.bookings.id, friendsOwn.id))).length, 1, "their own booking is untouched");

  const contact = (await db.select().from(schema.people).where(eq(schema.people.ownerId, friend.id))).find((p) => p.name === "Lee Ver")!;
  assert.equal(contact.linkedUserId, null);
  assert.equal(contact.email, null, "kept as a name, without the email address");

  const balances = await balancesFor(friend.id);
  assert.equal(balances.length, 1, "both directions land on the one contact");
  assert.equal(balances[0].party.name, "Lee Ver");
  assert.equal(balances[0].netPence, 2500 - 3000, "what the leaver owed, less what the friend owed them");

  // Looking at the handed-over ticket again must not wipe the debt, as it would for a ticket-linked entry on a transfer.
  await syncLedgerForTicket(handedTickets[0].id);
  assert.equal((await balancesFor(friend.id))[0].netPence, -500);

  const [circle] = await db.select().from(schema.circles).where(eq(schema.circles.id, leaverCircle.id));
  assert.equal(circle.ownerId, friend.id, "the circle passes to its other member");
  assert.equal((await myCircle(friend.id))?.members.length, 1);
  assert.deepEqual(await purgeDueAccounts(), { purged: 0, failed: 0 });
});

await test("keeping an account beats a purge already under way, and two friends leaving together don't strand each other", async () => {
  const { purgeAccount, purgeDueAccounts, restoreAccount, GRACE_DAYS } = await import("../src/lib/account-deletion");
  const db = await getDb();
  const day = 86_400_000;
  const first = await upsertUser({ email: "first-out@example.com", name: "First Out" });
  const second = await upsertUser({ email: "second-out@example.com", name: "Second Out" });
  const circle = (await myCircle(first.id))!.circle;
  assert.ok((await acceptInvite(second.id, await createInvite(first.id, circle.id))).ok);
  const [gig] = await db.insert(schema.events).values({ title: "Leaving Do", eventDate: GIG, eventKey: "leaving-do" }).returning();
  const [b] = await db
    .insert(schema.bookings)
    .values({ ownerId: first.id, eventId: gig.id, provider: "DICE", dedupeKey: "leaving-do", quantity: 1, totalPence: 2000 })
    .returning();
  const [t] = await db.insert(schema.tickets).values({ bookingId: b.id, idx: 0 }).returning();
  const secondInFirstsBook = (await db.select().from(schema.people).where(eq(schema.people.ownerId, first.id))).find((p) => p.linkedUserId === second.id)!;
  await db.insert(schema.allocations).values({ ticketId: t.id, personId: secondInFirstsBook.id });
  await syncLedgerForTicket(t.id);
  const copies = async () => (await db.select().from(schema.bookings).where(eq(schema.bookings.ownerId, second.id))).filter((x) => x.kind === "transfer_in");

  // The cron picked this account as due, but its owner pressed "Keep my account" before the purge got to it.
  const cutoff = new Date(Date.now() - GRACE_DAYS * day);
  await db.update(schema.users).set({ deletionRequestedAt: new Date(Date.now() - 20 * day) }).where(eq(schema.users.id, first.id));
  await restoreAccount(first.id);
  await assert.rejects(purgeAccount(first.id, cutoff));
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, first.id))).length, 1, "the account is kept");
  assert.equal((await copies()).length, 0, "and nothing was handed over: the whole purge rolled back");
  assert.equal((await db.select().from(schema.bookings).where(eq(schema.bookings.id, b.id))).length, 1);

  // Both ask to leave. The first is purged while the second is still in their grace period.
  await db.update(schema.users).set({ deletionRequestedAt: new Date(Date.now() - 20 * day) }).where(eq(schema.users.id, first.id));
  await db.update(schema.users).set({ deletionRequestedAt: new Date(Date.now() - 2 * day) }).where(eq(schema.users.id, second.id));
  assert.deepEqual(await purgeDueAccounts(), { purged: 1, failed: 0 });
  assert.equal((await db.select().from(schema.users).where(eq(schema.users.id, second.id))).length, 1);

  // The second changes their mind, and has lost nothing.
  await restoreAccount(second.id);
  assert.equal((await copies()).length, 1, "their ticket came over although they were leaving too");
  const [kept] = await db.select().from(schema.circles).where(eq(schema.circles.id, circle.id));
  assert.equal(kept.ownerId, second.id, "and so did the circle");
  assert.equal((await balancesFor(second.id))[0].netPence, -2000);
});

console.log("Been");

await test("Been lists gigs you went to, not ones you only bought for, skipped, sold or haven't had yet", async () => {
  const { beenFor, setPraise, setlistSearchUrl } = await import("../src/lib/been");
  const { setAttendance } = await import("../src/lib/catalogue");
  const db = await getDb();
  const fan = await upsertUser({ email: "been@example.com", name: "Bea N" });
  const self = await ensureSelfPerson(fan.id);
  const mate = await findOrCreatePerson(db, fan.id, "Sam Mate");
  const [venue] = await db.insert(schema.venues).values({ name: "The Small Room", city: "Cardiff", nameKey: "been-small-room" }).returning();
  const [band] = await db.insert(schema.artists).values({ name: "The Headliners", nameKey: "been-headliners" }).returning();
  const [support] = await db.insert(schema.artists).values({ name: "Opening Act", nameKey: "been-opening-act" }).returning();

  const gig = async (key: string, eventDate: string, holders: { personId: string; status?: string; ticket?: string }[], booking: Partial<typeof schema.bookings.$inferInsert> = {}) => {
    const [e] = await db.insert(schema.events).values({ title: key, eventDate, eventKey: `been-${key}`, venueId: venue.id }).returning();
    const [b] = await db
      .insert(schema.bookings)
      .values({ ownerId: fan.id, eventId: e.id, provider: "DICE", dedupeKey: `been-${key}`, quantity: holders.length, ...booking })
      .returning();
    for (const [idx, h] of holders.entries()) {
      const [t] = await db.insert(schema.tickets).values({ bookingId: b.id, idx, status: h.ticket ?? "held" }).returning();
      await db.insert(schema.allocations).values({ ticketId: t.id, personId: h.personId, status: h.status ?? "going" });
    }
    return e;
  };

  const went = await gig("Went", futureDate(-30), [{ personId: self.id }, { personId: mate.id }]);
  await db.insert(schema.eventArtists).values([
    { eventId: went.id, artistId: band.id, billing: 0 },
    { eventId: went.id, artistId: support.id, billing: 1 },
  ]);
  const older = await gig("Went Earlier", futureDate(-400), [{ personId: self.id }], { shared: false });
  await gig("Bought For A Mate", futureDate(-20), [{ personId: mate.id }]);
  await gig("Stayed In", futureDate(-10), [{ personId: self.id, status: "not_going" }]);
  await gig("Sold Mine", futureDate(-9), [{ personId: self.id, ticket: "sold" }]);
  await gig("Got Refunded", futureDate(-8), [{ personId: self.id }], { status: "refunded" });
  await gig("Not Yet", futureDate(30), [{ personId: self.id }]);
  // Somebody else's gig that the fan said they were at on its public page, with no ticket of their own.
  const host = await upsertUser({ email: "been-host@example.com", name: "Ho St" });
  const [walkUp] = await db.insert(schema.events).values({ title: "Paid On The Door", eventDate: futureDate(-60), eventKey: "been-walk-up" }).returning();
  await db.insert(schema.bookings).values({ ownerId: host.id, eventId: walkUp.id, provider: "DICE", dedupeKey: "been-walk-up", quantity: 1 });
  assert.equal(await setAttendance(fan.id, walkUp.id, true), true);

  const been = await beenFor(fan.id);
  assert.deepEqual(been.gigs.map((g) => g.title), ["Went", "Paid On The Door", "Went Earlier"], "newest first");
  assert.deepEqual(been.stats, { gigs: 3, artists: 2, venues: 1 });
  const [first, door, last] = been.gigs;
  assert.deepEqual(first.with, ["Sam Mate"]);
  assert.deepEqual(first.artists.map((a) => a.name), ["The Headliners", "Opening Act"], "in billing order");
  assert.equal(first.venue?.name, "The Small Room");
  assert.equal(first.listed, true);
  assert.equal(first.wasThere, false, "holding a ticket never marks you as there in public");
  assert.ok(first.bookingId);
  assert.equal(door.wasThere, true);
  assert.equal(door.bookingId, null, "no way in to someone else's booking");
  assert.equal(last.listed, false, "a gig whose only booking is hidden has no public page");
  assert.equal(setlistSearchUrl(first), "https://www.setlist.fm/search?query=The%20Headliners%20The%20Small%20Room");

  // Praise: from the fixed list only, for gigs on your own list only, and yours alone.
  assert.equal(await setPraise(fan.id, went.id, "great_sound", true), true);
  assert.equal(await setPraise(fan.id, went.id, "great_sound", true), true, "tapping twice is harmless");
  assert.equal(await setPraise(fan.id, went.id, "see_again", true), true);
  assert.equal(await setPraise(fan.id, went.id, "terrible_sound", true), false, "there is nothing negative to pick");
  assert.equal(await setPraise(host.id, went.id, "great_sound", true), false, "not a gig the host went to");
  assert.equal(await setPraise(fan.id, older.id, "proper_crowd", true), true);
  assert.deepEqual((await beenFor(fan.id)).gigs[0].praise.sort(), ["great_sound", "see_again"]);
  assert.equal(await setPraise(fan.id, went.id, "great_sound", false), true);
  assert.deepEqual((await beenFor(fan.id)).gigs[0].praise, ["see_again"]);
  assert.equal((await db.select().from(schema.gigPraise)).length, 2);
});

console.log("Invites made for one guest");

await test("an invite made for a guest links that guest, so their ticket and debt follow them in", async () => {
  const { invitedGigs, inviteInfo } = await import("../src/lib/circle");
  const host = await upsertUser({ email: "pi-host@example.com", name: "Pi Host" });
  const circle = (await myCircle(host.id))!.circle;
  const x = normalise({
    kind: "purchase",
    provider: "DICE",
    order_ref: "PI-1",
    event: { title: "Guest List Band", artists: ["Guest List Band"], venue_name: "The Moon", venue_city: "Cardiff", date: futureDate(25) },
    quantity: 2,
    total_pence: 3000,
    confidence: 0.95,
    uncertain_fields: [],
  });
  const booked = await applyExtraction(host.id, msg("pi-1", "tickets@dice.fm", "Your tickets"), x);
  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, booked.bookingId!))).sort((a, b) => a.idx - b.idx);
  // A name and nothing else: no email address to match on later.
  const dave = await findOrCreatePerson(db, host.id, "Dave");
  assert.equal(dave.email, null);
  await db.insert(schema.allocations).values({ ticketId: ts[1].id, personId: dave.id, status: "going" });
  await syncLedgerForTicket(ts[1].id);

  const token = await createInvite(host.id, circle.id, dave.id);
  assert.ok(token);
  assert.equal(await createInvite(host.id, circle.id, dave.id), token, "asking again hands back the live link");
  assert.equal((await inviteInfo(token!))?.person?.id, dave.id);
  assert.deepEqual(
    (await invitedGigs(dave.id)).map((g) => [g.title, g.venue, g.tickets, g.owedPence]),
    [["Guest List Band", "The Moon", 1, 1500]],
    "the link shows the gig and Dave's share before he signs in",
  );

  const stranger = await upsertUser({ email: "pi-stranger@example.com", name: "Stranger" });
  assert.equal(await createInvite(stranger.id, circle.id, dave.id), null, "only the owner of the address book can invite its guests");
  const own = await acceptInvite(host.id, token!);
  assert.equal(own.ok, false, "the host cannot accept their own link");
  assert.ok((await inviteInfo(token!)), "and trying does not use it up");

  // Dave signs in with an address the host never typed.
  const realDave = await upsertUser({ email: "dave.real@example.com", name: "David Jones" });
  const before = (await db.select().from(schema.people).where(eq(schema.people.ownerId, host.id))).length;
  assert.equal((await acceptInvite(realDave.id, token!)).ok, true);

  const book = await db.select().from(schema.people).where(eq(schema.people.ownerId, host.id));
  assert.equal(book.length, before, "no second Dave in the host's address book");
  const linked = book.find((p) => p.id === dave.id)!;
  assert.equal(linked.linkedUserId, realDave.id);
  assert.equal(linked.name, "Dave", "the host's name for him is kept");
  assert.equal(linked.email, "dave.real@example.com", "a blank email is filled from the account");

  const views = await visibleBookings(realDave.id);
  assert.equal(views.length, 1);
  assert.equal(views[0].myTicketIds.length, 1, "Dave sees his ticket");
  const bal = await balancesFor(realDave.id);
  assert.equal(bal.length, 1);
  assert.equal(bal[0].party.userId, host.id);
  assert.equal(bal[0].netPence, -1500, "and what he owes");
  assert.equal((await db.select().from(schema.attendances).where(eq(schema.attendances.userId, realDave.id))).length, 0, "joining never marks anyone as there");
  assert.equal(await createInvite(host.id, circle.id, dave.id), null, "nothing to invite once he has joined");
  assert.equal((await acceptInvite(stranger.id, token!)).ok, false, "the link is spent");
});

await test("two people opening one invite at once: only one gets in", async () => {
  const host = await upsertUser({ email: "race-host@example.com", name: "Race Host" });
  const circle = (await myCircle(host.id))!.circle;
  const a = await upsertUser({ email: "race-a@example.com", name: "Race A" });
  const b = await upsertUser({ email: "race-b@example.com", name: "Race B" });
  const token = await createInvite(host.id, circle.id);
  const results = await Promise.all([acceptInvite(a.id, token), acceptInvite(b.id, token)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  const members = (await myCircle(host.id))!.members.map((m) => m.user.id);
  assert.equal(members.length, 2, "the host and one joiner");
});

await test("joining never moves someone out of a shared circle unless they say so", async () => {
  const { circleLeftBehind, inviteInfo } = await import("../src/lib/circle");
  const first = await upsertUser({ email: "move-first@example.com", name: "Move First" });
  const mate = await upsertUser({ email: "move-mate@example.com", name: "Morgan Mate" });
  const other = await upsertUser({ email: "move-other@example.com", name: "Other Host" });
  const firstCircle = (await myCircle(first.id))!.circle;
  const otherCircle = (await myCircle(other.id))!.circle;
  // A circle of one is nothing to lose, so the first join needs no confirmation.
  assert.equal(await circleLeftBehind(mate.id, firstCircle.id), null);
  assert.equal((await acceptInvite(mate.id, await createInvite(first.id, firstCircle.id))).ok, true);

  const token = await createInvite(other.id, otherCircle.id);
  assert.deepEqual(await circleLeftBehind(mate.id, otherCircle.id), { name: firstCircle.name, others: ["Move"] });
  const refused = await acceptInvite(mate.id, token);
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.reason, "confirm");
  assert.equal((await myCircle(mate.id))!.circle.id, firstCircle.id, "still where they were");
  assert.ok(await inviteInfo(token), "and the link is still good");

  assert.equal((await acceptInvite(mate.id, token, { leaveCurrent: true })).ok, true);
  assert.equal((await myCircle(mate.id))!.circle.id, otherCircle.id);
});

console.log("Admin dashboard");

await test("the admin dashboard counts people, mailboxes, gigs and scans, and names no one", async () => {
  const { adminStats, claudeCostUsd } = await import("../src/lib/admin-stats");
  const db = await getDb();
  const stats = await adminStats();

  const users = await db.select().from(schema.users);
  assert.equal(stats.people.total, users.length);
  assert.equal(stats.people.new7, users.length, "everyone in this run signed up just now");
  assert.equal(stats.people.leaving, users.filter((u) => u.deletionRequestedAt).length);
  assert.ok(stats.people.withTickets > 0 && stats.people.withTickets <= users.length);
  assert.equal(stats.mailboxes.gmail, users.filter((u) => u.googleRefreshTokenEnc).length);
  assert.equal(stats.mailboxes.outlook, users.filter((u) => u.microsoftRefreshTokenEnc).length);
  assert.ok(stats.mailboxes.gmail > 0);
  assert.ok(stats.mailboxes.forwarding > 0, "someone forwarded an email earlier in this run");
  assert.ok(stats.mailboxes.none > 0 && stats.mailboxes.none < users.length);

  assert.equal(stats.gigs.gigs, (await db.select().from(schema.events)).length);
  assert.equal(stats.gigs.tickets, (await db.select().from(schema.tickets)).length);
  assert.ok(stats.gigs.upcoming > 0 && stats.gigs.upcoming <= stats.gigs.gigs);
  assert.ok(stats.gigs.sharedCircles > 0);

  assert.ok(stats.scans.runs >= 2);
  assert.ok(stats.scans.unfinished >= 1, "the run that threw shows as unfinished");
  assert.ok(stats.scans.claudeCalls >= 2);
  assert.ok(stats.scans.lastCron?.finishedAt, "the last daily run is reported");
  assert.equal(
    stats.costs.claudeUsd,
    claudeCostUsd(stats.costs.model, stats.scans.inputTokens + stats.listings.inputTokens, stats.scans.outputTokens + stats.listings.outputTokens),
    "the Claude cost covers scans and venue listings",
  );
  assert.ok(stats.costs.claudeUsd! > 0);
  assert.deepEqual(
    [stats.listings.sources, stats.listings.runs, stats.listings.readsFailed, stats.listings.claudeCalls],
    [3, 7, 3, 3],
    "venue listings: two read sources plus Porter's own, seven runs (two started by an admin), three failed reads (the empty page, then both sites down), three Claude calls",
  );
  assert.ok(stats.costs.claudeSplit && stats.costs.claudeSplit.calls > 0, "per-call usage rolls up into the cost split");

  const text = JSON.stringify(stats);
  assert.ok(!text.includes("@"), "no email address");
  for (const u of users) assert.ok(!text.includes(u.id), "no user id");
});

await test("Claude cost is worked out from list prices, and left blank for a model with no price", async () => {
  const { claudeCostUsd } = await import("../src/lib/admin-stats");
  assert.equal(claudeCostUsd("claude-haiku-5-5", 1_000_000, 1_000_000), 0.6);
  assert.equal(claudeCostUsd("some-other-model", 1_000_000, 1_000_000), null);
});

await test("fixed costs are read from MONTHLY_COSTS as written, skipping anything malformed", async () => {
  const { env } = await import("../src/lib/env");
  process.env.MONTHLY_COSTS = "Vercel=$0 (Hobby), Domain=£12 a year, nonsense, =5, Empty=";
  try {
    assert.deepEqual(env.monthlyCosts(), [
      ["Vercel", "$0 (Hobby)"],
      ["Domain", "£12 a year"],
    ]);
  } finally {
    delete process.env.MONTHLY_COSTS;
  }
});

console.log("The gig page");

{
  const { gigAnswer, ticketLine, doorsWords, doorsClock } = await import("../src/lib/gig");
  type Model = Parameters<typeof gigAnswer>[0];
  type Ticket = Model["tickets"][number];
  let n = 0;
  /** A ticket: `who` is the holder (null for nobody), "me" for the viewer, "buyer" for whoever bought them. */
  const tk = (who: string | null, extra: Partial<Ticket> & { owes?: number; paid?: number } = {}): Ticket => {
    const { owes, paid, ...rest } = extra;
    const id = `t${++n}`;
    return {
      id,
      label: null,
      status: "held",
      holder: who ? { personId: `p-${who}`, name: who === "me" ? "Andy Brockway" : who === "buyer" ? "Lee Buyer" : who, isMe: who === "me", isBuyer: who === "buyer" } : null,
      going: who ? "going" : null,
      ledger: owes ? { id: `l-${id}`, amountPence: owes, paid: false } : paid ? { id: `l-${id}`, amountPence: paid, paid: true } : null,
      ...rest,
    };
  };
  const gig = (tickets: Ticket[], over: Partial<Model> = {}): Model => ({
    bookingId: "b",
    eventId: "e",
    title: "Dead Pylons",
    when: "In 40 days",
    weekday: "Sat",
    day: "16",
    month: "Jan",
    doors: "19:00",
    venue: { name: "The Small Room", city: "Cardiff", address: null },
    flyer: "#f6e04a",
    stage: "before",
    mine: true,
    buyer: "Andy",
    sender: null,
    owedToSenderPence: 0,
    state: "confirmed",
    stateNote: null,
    unsure: [],
    pricePence: 2350,
    totalPence: 9400,
    provider: "DICE",
    orderRef: "DP-1",
    manageUrl: "https://dice.fm/x",
    emailUrl: null,
    files: [],
    canClaim: false,
    canCalendar: true,
    calendarSent: false,
    shared: true,
    sharedWithCircle: false,
    weather: null,
    tickets,
    ...over,
  });
  const me = () => tk("me", { holder: { personId: "p-me", name: "Andy Brockway", isMe: true, isBuyer: true } });

  await test("the sentence names the thing that most needs doing, and the button does that thing", () => {
    // A spare comes first, with what's owed as a second clause.
    let a = gigAnswer(gig([me(), tk("Sam Okafor", { owes: 2350 }), tk("Priya Shah", { owes: 2350 }), tk(null)]));
    assert.equal(a.say, "One ticket's spare. Sam and Priya owe you £47.00.");
    assert.deepEqual(a.action, { kind: "give", label: "Give it to someone", ticketId: a.action && "ticketId" in a.action ? a.action.ticketId : "" });

    // Someone dropping out frees their ticket, and the page says whose.
    const jo = tk("Jo Lindqvist", { going: "not_going", status: "spare" });
    a = gigAnswer(gig([me(), tk("Sam Okafor", { paid: 2350 }), jo]));
    assert.equal(a.say, "Jo can't go, so one ticket's spare.");
    assert.deepEqual(a.action, { kind: "give", label: "Give Jo's ticket to someone", ticketId: jo.id });

    a = gigAnswer(gig([me(), tk(null), tk(null)]));
    assert.equal(a.say, "Two tickets are spare.");
    assert.equal(a.action?.label, "Give one to someone");

    // Everyone placed: a summary, and the calendar is the natural next step.
    a = gigAnswer(gig([me(), tk("Sam Okafor", { paid: 2350 }), tk("Priya Shah", { going: "undecided", owes: 2350 })]));
    assert.equal(a.say, "Two of you are in. Priya is a maybe.");
    assert.deepEqual(a.action, { kind: "calendar", label: "Send calendar invites" });
    a = gigAnswer(gig([me(), tk("Sam Okafor", { owes: 2350 })]));
    assert.equal(a.say, "Both of you are in. Sam owes you £23.50.");
    a = gigAnswer(gig([me(), tk("Sam Okafor", { paid: 2350 }), tk("Priya Shah", { paid: 2350 })], { calendarSent: true }));
    assert.deepEqual(a, { say: "All three of you are in, and all square." }, "sorted: nothing to press");
    a = gigAnswer(gig([me()]));
    assert.deepEqual(a, { say: "Just you for this one.", action: { kind: "calendar", label: "Add it to my calendar" } });
    assert.equal(gigAnswer(gig([me()], { canCalendar: false })).action, undefined, "no calendar button for someone who can't use it");

    // A sold ticket is out of the picture.
    a = gigAnswer(gig([me(), tk("Sam Okafor", { paid: 2350 }), tk(null, { status: "sold" })], { calendarSent: true }));
    assert.equal(a.say, "Both of you are in, and all square.");
  });

  await test("the page changes with time: tonight it's about getting in, afterwards about settling up", () => {
    const four = () => [me(), tk("Sam Okafor", { paid: 2350 }), tk("Jo Lindqvist", { owes: 2350 })];
    let a = gigAnswer(gig(four(), { stage: "tonight", weather: "Light rain, 9°" }));
    assert.equal(a.say, "Doors at 7. Light rain, 9°.");
    assert.deepEqual(a.action, { kind: "link", label: "Open DICE", href: "https://dice.fm/x" });
    a = gigAnswer(gig(four(), { stage: "tonight", doors: null, files: [{ id: "f1", name: "tickets.pdf" }] }));
    assert.equal(a.say, "It's tonight.");
    assert.deepEqual(a.action, { kind: "link", label: "Open your tickets", href: "/api/files/f1" }, "one file opens in one tap");
    assert.equal(gigAnswer(gig(four(), { stage: "tonight", provider: null, manageUrl: null })).action, undefined);
    assert.equal(doorsWords("19:30"), "7.30");
    assert.equal(doorsWords("7pm"), "7pm");
    assert.equal(doorsClock("19:00"), "7pm");
    assert.equal(doorsClock("19:30"), "7.30pm");
    assert.equal(doorsClock("09:00"), "9am");
    assert.equal(ticketLine(gig([], { stage: "after" }), tk(null)).text, "Nobody used it");

    a = gigAnswer(gig(four(), { stage: "after" }));
    assert.equal(a.say, "Jo still owes you £23.50.");
    assert.equal(a.tone, "warn");
    assert.equal(a.action?.kind, "pay");
    assert.equal(a.action?.label, "Mark Jo as paid");
    a = gigAnswer(gig([me(), tk("Sam Okafor", { owes: 2350 }), tk("Jo Lindqvist", { owes: 2350 })], { stage: "after" }));
    assert.equal(a.say, "Sam and Jo still owe you £47.00.");
    assert.equal(a.action?.label, "Mark them all as paid");
    assert.deepEqual(gigAnswer(gig([me(), tk("Sam Okafor", { paid: 2350 })], { stage: "after" })), { say: "All square." });
    assert.equal(gigAnswer(gig([me()], { stage: "after" })).say, "", "nothing to say about a gig you went to alone");
  });

  await test("a friend is asked if they're in, then what they owe; someone without a ticket can take a spare", () => {
    const friend = { mine: false, buyer: "Lee" };
    let a = gigAnswer(gig([tk("buyer"), tk("me", { going: "undecided", owes: 2350 })], friend));
    assert.equal(a.say, "Lee got you a ticket. Are you in?");
    assert.equal(a.action?.kind, "imIn");
    a = gigAnswer(gig([tk("buyer"), tk("me", { owes: 2350 })], friend));
    assert.equal(a.say, "You're in. You owe Lee £23.50.");
    assert.equal(a.action?.label, "I've paid Lee");
    assert.deepEqual(gigAnswer(gig([tk("buyer"), tk("me", { paid: 2350 })], friend)), { say: "You're in, and all square." });
    assert.deepEqual(gigAnswer(gig([tk("buyer"), tk("me", { going: "not_going", status: "spare" })], friend)), { say: "You've told Lee you can't go." });

    const free = tk(null, { status: "spare" });
    a = gigAnswer(gig([tk("buyer"), free], { ...friend, canClaim: true }));
    assert.equal(a.say, "Lee has a spare ticket.");
    assert.deepEqual(a.action, { kind: "claim", label: "I'll take it for £23.50", ticketId: free.id });
    assert.equal(gigAnswer(gig([tk("buyer"), free], friend)).action, undefined, "only the buyer's circle can take it");
    assert.equal(gigAnswer(gig([tk("buyer"), tk(null)], { ...friend, canClaim: true })).action, undefined, "and only once it's been offered");
  });

  await test("trouble with the gig or with what we read comes before everything else, and blanks are never shown as values", () => {
    const some = () => [me(), tk("Sam Okafor", { owes: 2350 }), tk(null)];
    let a = gigAnswer(gig(some(), { state: "postponed" }));
    assert.equal(a.say, "Postponed. No new date yet.");
    assert.deepEqual(a.action, { kind: "link", label: "See what DICE says", href: "https://dice.fm/x" });
    a = gigAnswer(gig(some(), { state: "cancelled", stateNote: "Refunds within 10 days.", provider: null, manageUrl: null }));
    assert.deepEqual(a, { tone: "warn", say: "Cancelled. Refunds within 10 days.", action: undefined });

    a = gigAnswer(gig(some(), { unsure: ["the date", "the price"] }));
    assert.equal(a.say, "We weren't sure about the date and the price.");
    assert.deepEqual(a.action, { kind: "fix", label: "Check the details" });
    assert.equal(gigAnswer(gig(some(), { unsure: ["the date"], mine: false, buyer: "Lee" })).say, "You're in, and all square.", "a friend isn't asked to fix someone else's booking");

    // No price: a spare is still a spare, but no amount is invented anywhere.
    const g = gig([me(), tk("Sam Okafor"), tk(null, { status: "spare" })], { pricePence: null, totalPence: null, provider: null });
    assert.equal(gigAnswer(g).say, "One ticket's spare.");
    for (const t of g.tickets) assert.doesNotMatch(ticketLine(g, t).text, /£|Other/);
    assert.equal(ticketLine(g, g.tickets[2]).text, "Your circle can take it");

    a = gigAnswer(gig([me()], { sender: "Jo", owedToSenderPence: 2000 }));
    assert.equal(a.say, "Jo sent you this one. You owe them £20.00.");
  });

  await test("the line under each name says whether they're going and where the money stands", () => {
    const g = gig([]);
    assert.deepEqual(ticketLine(g, me()), { text: "Going · Bought the tickets" });
    assert.deepEqual(ticketLine(g, tk("Sam Okafor", { owes: 2350 })), { text: "Going · Owes £23.50", money: "owes" });
    assert.deepEqual(ticketLine(g, tk("Sam Okafor", { paid: 2350, going: "undecided" })), { text: "Maybe · Paid", money: "paid" });
    assert.deepEqual(ticketLine(g, tk("Sam Okafor", { going: "not_going" })), { text: "Can't go" });
    assert.deepEqual(ticketLine(g, tk(null)), { text: "Nobody has it yet" });
    assert.deepEqual(ticketLine(g, tk(null, { status: "spare" })), { text: "Your circle can take it for £23.50" });
    assert.deepEqual(ticketLine(g, tk(null, { status: "listed", label: "Row C, seat 12" })), { text: "Row C, seat 12 · Listed for resale" });
    assert.deepEqual(ticketLine(g, tk(null, { status: "sold" })), { text: "Sold on" });
    const theirs = gig([], { mine: false, buyer: "Lee" });
    assert.deepEqual(ticketLine(theirs, tk("me", { owes: 2350 })), { text: "Going · Owes Lee £23.50", money: "owes" });
    assert.deepEqual(ticketLine(theirs, tk(null, { status: "spare" })), { text: "Spare for £23.50" });
  });
}

console.log("What the circle sees");

await test("a circle sees a mate's booking only once given a ticket in it, or once the buyer shares it", async () => {
  const { circleSpares } = await import("../src/lib/queries");
  const { friendsGoing } = await import("../src/lib/whats-on");
  const buyer = await upsertUser({ email: "cs-buyer@example.com", name: "Cass Buyer" });
  const holder = await upsertUser({ email: "cs-holder@example.com", name: "Hal Holder" });
  const bystander = await upsertUser({ email: "cs-bystander@example.com", name: "Bea Bystander" });
  const circle = (await myCircle(buyer.id))!.circle;
  for (const u of [holder, bystander]) assert.equal((await acceptInvite(u.id, await createInvite(buyer.id, circle.id))).ok, true);

  const x = normalise({
    kind: "purchase",
    provider: "DICE",
    order_ref: "CS-1",
    event: { title: "Circle Privacy Band", artists: ["Circle Privacy Band"], venue_name: "The Moon", venue_city: "Cardiff", date: futureDate(30) },
    quantity: 3,
    total_pence: 4500,
    confidence: 0.95,
    uncertain_fields: [],
  });
  const booked = await applyExtraction(buyer.id, msg("cs-1", "tickets@dice.fm", "Your tickets"), x);
  const [b] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, booked.bookingId!));
  assert.equal(b.sharedWithCircle, false, "a new booking is the buyer's alone");
  assert.equal(b.shared, true, "the gig still counts towards its public page");
  const sees = async (u: { id: string }) => (await visibleBookings(u.id)).some((v) => v.booking.id === b.id);
  assert.equal(await sees(buyer), true);
  assert.equal(await sees(holder), false, "being in the circle is not enough");
  assert.equal(await sees(bystander), false);

  const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, b.id))).sort((p, q) => p.idx - q.idx);
  const hal = (await db.select().from(schema.people).where(eq(schema.people.ownerId, buyer.id))).find((p) => p.linkedUserId === holder.id)!;
  await db.insert(schema.allocations).values({ ticketId: ts[1].id, personId: hal.id, status: "going" });
  await syncLedgerForTicket(ts[1].id);
  assert.equal(await sees(holder), true, "given a ticket, Hal sees the gig");
  assert.equal(await sees(bystander), false, "Bea still doesn't");
  assert.equal((await friendsGoing(bystander.id, [b.eventId])).get(b.eventId), undefined, "nor who's going, on What's on");
  assert.deepEqual((await friendsGoing(holder.id, [b.eventId])).get(b.eventId)?.you, true);

  // A spare is offered to the circle, without opening the rest of the booking.
  await db.update(schema.tickets).set({ status: "spare" }).where(eq(schema.tickets.id, ts[2].id));
  const offered = await circleSpares(bystander.id);
  assert.deepEqual(
    offered.map((s) => [s.ticketId, s.title, s.venue, s.ownerName]),
    [[ts[2].id, "Circle Privacy Band", "The Moon", "Cass Buyer"]],
  );
  assert.equal(await sees(bystander), false, "offering a spare doesn't share the booking");
  assert.deepEqual(await circleSpares(buyer.id), [], "your own spares aren't offered back to you");
  const outsider = await upsertUser({ email: "cs-outsider@example.com", name: "Out Sider" });
  assert.deepEqual(await circleSpares(outsider.id), [], "nor to anyone outside the circle");

  await db.update(schema.bookings).set({ sharedWithCircle: true }).where(eq(schema.bookings.id, b.id));
  assert.equal(await sees(bystander), true, "sharing with the circle opens it to everyone in it");
  assert.equal(await sees(outsider), false, "and to no one else");
  assert.deepEqual((await friendsGoing(bystander.id, [b.eventId])).get(b.eventId)?.names.sort(), ["Cass", "Hal"], "the buyer holds the first ticket");
});

console.log(`\n${passed} passed`);
process.exit(0);

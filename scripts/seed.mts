/**
 * Local demo data for the embedded database. Use with DEV_LOGIN=true and the "Local test sign-in" button.
 * Run: npm run seed
 */
import { eq } from "drizzle-orm";

process.env.APP_SECRET ??= "local-dev";
const { getDb, schema } = await import("../src/db");
const { upsertUser } = await import("../src/lib/users");
const { applyExtraction, findOrCreatePerson } = await import("../src/lib/persist");
const { normalise } = await import("../src/lib/extract");
const { syncLedgerForTicket } = await import("../src/lib/ledger");
const { createInvite, acceptInvite, myCircle } = await import("../src/lib/circle");

if (process.env.DATABASE_URL) {
  console.error("Refusing to seed a real database. Unset DATABASE_URL to seed the local one.");
  process.exit(1);
}

const db = await getDb();
const day = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const m = (id: string, from: string) => ({ id, from, subject: "seed", attachments: [] });

const andy = await upsertUser({ email: "andy@example.com", name: "Andy Brockway" });
const john = await upsertUser({ email: "john@example.com", name: "John" });
const c = await myCircle(andy.id);
const already = (await db.select().from(schema.circleMembers).where(eq(schema.circleMembers.userId, john.id)))[0]?.circleId === c!.circle.id;
if (!already) await acceptInvite(john.id, await createInvite(andy.id, c!.circle.id));

const buy = async (owner: string, id: string, x: Parameters<typeof normalise>[0]) =>
  (await applyExtraction(owner, m(id, "seed@example.com"), normalise(x))).bookingId!;

const panic = await buy(andy.id, "seed-1", {
  kind: "purchase",
  provider: "Gigantic",
  order_ref: "8999-1922-4724",
  event: { title: "Panic Shack (Matinee 14+)", artists: ["Panic Shack"], venue_name: "Clwb Ifor Bach", venue_city: "Cardiff", venue_address: "11 Womanby Street", venue_postcode: "CF10 1BR", date: day(9), doors_time: "14:00" },
  quantity: 4,
  price_per_ticket_pence: 2350,
  face_value_per_ticket_pence: 2000,
  order_fees_pence: 150,
  total_pence: 9550,
  confidence: 0.95,
  uncertain_fields: [],
});
await buy(andy.id, "seed-2", {
  kind: "purchase",
  provider: "See Tickets",
  order_ref: "127640415",
  event: { title: "The History of Jungle", artists: ["The History of Jungle"], venue_name: "DEPOT", venue_city: "Cardiff", date: day(5), start_time: "14:00" },
  quantity: 2,
  price_per_ticket_pence: 3740,
  order_fees_pence: 100,
  total_pence: 7580,
  confidence: 0.95,
  uncertain_fields: [],
});
await buy(andy.id, "seed-3", {
  kind: "purchase",
  provider: "Ticketmaster",
  event: { title: "Metallica: M72 World Tour", artists: ["Metallica"], venue_name: "Principality Stadium", venue_city: "Cardiff", date: day(64), doors_time: "17:00" },
  quantity: 2,
  total_pence: 31000,
  confidence: 0.6,
  uncertain_fields: ["order_ref"],
});
await buy(john.id, "seed-4", {
  kind: "purchase",
  provider: "DICE",
  order_ref: "DICE-5521",
  event: { title: "Kruder & Dorfmeister", artists: ["Kruder & Dorfmeister"], venue_name: "Tramshed", venue_city: "Cardiff", date: day(27), doors_time: "19:00" },
  quantity: 2,
  total_pence: 7200,
  confidence: 0.92,
  uncertain_fields: [],
});

// Andy's people and allocations on the Panic Shack booking.
const nicola = await findOrCreatePerson(db, andy.id, "Nicola", "nicola@example.com");
const gemma = await findOrCreatePerson(db, andy.id, "Gemma", "gemma@example.com");
const johnP = (await db.select().from(schema.people).where(eq(schema.people.ownerId, andy.id))).find((p) => p.linkedUserId === john.id)!;
const [hh] = await db.insert(schema.households).values({ ownerId: andy.id, name: "John and Gemma" }).returning();
await db.update(schema.people).set({ householdId: hh.id }).where(eq(schema.people.id, gemma.id));
await db.update(schema.people).set({ householdId: hh.id }).where(eq(schema.people.id, johnP.id));

const ts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, panic))).sort((a, b) => a.idx - b.idx);
const plan = [
  [ts[1], nicola, "going"],
  [ts[2], johnP, "going"],
  [ts[3], gemma, "undecided"],
] as const;
for (const [t, p, status] of plan) {
  await db.insert(schema.allocations).values({ ticketId: t.id, personId: p.id, status }).onConflictDoNothing();
  await syncLedgerForTicket(t.id);
}

// John gives Andy one of his DICE tickets.
const johnsAndy = (await db.select().from(schema.people).where(eq(schema.people.ownerId, john.id))).find((p) => p.linkedUserId === andy.id)!;
const [kd] = await db.select().from(schema.bookings).where(eq(schema.bookings.ownerId, john.id));
const kts = (await db.select().from(schema.tickets).where(eq(schema.tickets.bookingId, kd.id))).sort((a, b) => a.idx - b.idx);
await db.insert(schema.allocations).values({ ticketId: kts[1].id, personId: johnsAndy.id, status: "going" }).onConflictDoNothing();
await syncLedgerForTicket(kts[1].id);

await db.update(schema.users).set({ lastScanAt: new Date() }).where(eq(schema.users.id, andy.id));
console.log("Seeded. Start with DEV_LOGIN=true npm run dev and use Local test sign-in.");
process.exit(0);

import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

/** Upsert a user by email and make sure they have a self person and a circle. */
export async function upsertUser(profile: { email: string; name?: string | null; picture?: string | null }) {
  const db = await getDb();
  const email = profile.email.toLowerCase();
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  let user = existing;
  if (!user) {
    [user] = await db
      .insert(schema.users)
      .values({ email, name: profile.name ?? email.split("@")[0], image: profile.picture ?? null })
      .returning();
  } else if (profile.name && !user.name) {
    [user] = await db.update(schema.users).set({ name: profile.name }).where(eq(schema.users.id, user.id)).returning();
  }
  await ensureSelfPerson(user.id);
  await ensureCircle(user.id);
  return user;
}

export async function ensureSelfPerson(userId: string) {
  const db = await getDb();
  const [self] = await db
    .select()
    .from(schema.people)
    .where(and(eq(schema.people.ownerId, userId), eq(schema.people.isSelf, true)));
  if (self) return self;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  const [created] = await db
    .insert(schema.people)
    .values({ ownerId: userId, name: u.name ?? "Me", email: u.email, isSelf: true, linkedUserId: userId })
    .returning();
  return created;
}

export async function ensureCircle(userId: string) {
  const db = await getDb();
  const [m] = await db.select().from(schema.circleMembers).where(eq(schema.circleMembers.userId, userId));
  if (m) return m.circleId;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  const first = (u.name ?? "My").split(" ")[0];
  const [c] = await db.insert(schema.circles).values({ name: `${first}'s gig crew`, ownerId: userId }).returning();
  await db.insert(schema.circleMembers).values({ circleId: c.id, userId });
  return c.id;
}

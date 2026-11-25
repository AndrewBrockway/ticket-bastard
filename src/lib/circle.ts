import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { randomToken } from "./crypto";
import { finishOnboarding } from "./onboarding";

const { circles, circleMembers, circleInvites, people, users } = schema;

export async function myCircle(userId: string) {
  const db = await getDb();
  const [m] = await db
    .select({ circle: circles })
    .from(circleMembers)
    .innerJoin(circles, eq(circles.id, circleMembers.circleId))
    .where(eq(circleMembers.userId, userId));
  if (!m) return null;
  const members = await db
    .select({ user: users, joinedAt: circleMembers.joinedAt })
    .from(circleMembers)
    .innerJoin(users, eq(users.id, circleMembers.userId))
    .where(eq(circleMembers.circleId, m.circle.id));
  return { circle: m.circle, members };
}

export async function createInvite(userId: string, circleId: string) {
  const db = await getDb();
  const token = randomToken(18);
  await db.insert(circleInvites).values({
    token,
    circleId,
    createdBy: userId,
    expiresAt: new Date(Date.now() + 14 * 86_400_000),
  });
  return token;
}

export async function inviteInfo(token: string) {
  const db = await getDb();
  const [row] = await db
    .select({ invite: circleInvites, circle: circles, inviter: users })
    .from(circleInvites)
    .innerJoin(circles, eq(circles.id, circleInvites.circleId))
    .innerJoin(users, eq(users.id, circleInvites.createdBy))
    .where(and(eq(circleInvites.token, token), gt(circleInvites.expiresAt, new Date()), isNull(circleInvites.acceptedBy)));
  return row ?? null;
}

/** Join a circle and make every member a linked contact of every other, so tickets and money can flow between them. */
export async function acceptInvite(userId: string, token: string) {
  const db = await getDb();
  const info = await inviteInfo(token);
  if (!info) return { ok: false as const, error: "This invite has expired or has already been used." };
  // Prototype rule: one circle per person. Joining moves you into the inviter's circle.
  await db.delete(circleMembers).where(eq(circleMembers.userId, userId));
  await db.insert(circleMembers).values({ circleId: info.circle.id, userId }).onConflictDoNothing();
  await db.update(circleInvites).set({ acceptedBy: userId }).where(eq(circleInvites.token, token));
  await linkCircle(info.circle.id);
  // Someone who joins through a friend skips first-run setup and lands on the gigs shared with them.
  await finishOnboarding(userId);
  return { ok: true as const, circleName: info.circle.name };
}

export async function linkCircle(circleId: string) {
  const db = await getDb();
  const members = await db
    .select({ user: users })
    .from(circleMembers)
    .innerJoin(users, eq(users.id, circleMembers.userId))
    .where(eq(circleMembers.circleId, circleId));
  for (const { user: owner } of members) {
    const book = await db.select().from(people).where(eq(people.ownerId, owner.id));
    for (const { user: mate } of members) {
      if (mate.id === owner.id) continue;
      const already = book.find((p) => p.linkedUserId === mate.id);
      if (already) continue;
      const byEmail = book.find((p) => p.email?.toLowerCase() === mate.email.toLowerCase() && !p.isSelf);
      if (byEmail) {
        await db.update(people).set({ linkedUserId: mate.id }).where(eq(people.id, byEmail.id));
      } else {
        await db.insert(people).values({ ownerId: owner.id, name: mate.name ?? mate.email, email: mate.email, linkedUserId: mate.id });
      }
    }
  }
}

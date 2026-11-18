import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { artistPage, isUuid, venuePage } from "./catalogue";

const { claims, venues, artists, users } = schema;

/**
 * Claimable venue and artist pages.
 *
 * A signed-in user asks to manage a page and says who they are and how we can check.
 * An admin (ADMIN_EMAILS) approves or rejects. Approved claimants can edit the page's profile.
 * The public page shows "Verified" and the profile. It never shows who the managers are.
 */

export type Kind = "venue" | "artist";
export const isKind = (k: string): k is Kind => k === "venue" || k === "artist";

export const isAdmin = (user: { email: string }) => env.adminEmails().includes(user.email.toLowerCase());

const subject = (kind: Kind, id: string) => (kind === "venue" ? eq(claims.venueId, id) : eq(claims.artistId, id));

/** The page's public name, or null when it is not in the public catalogue. */
export async function claimTarget(kind: Kind, id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  if (kind === "venue") return (await venuePage(id))?.venue.name ?? null;
  return (await artistPage(id))?.artist.name ?? null;
}

export type ClaimResult = { ok: boolean; message: string };

export async function requestClaim(userId: string, kind: Kind, id: string, role: string, evidence: string): Promise<ClaimResult> {
  role = role.trim().slice(0, 80);
  evidence = evidence.trim().slice(0, 600);
  if (!role || evidence.length < 10) return { ok: false, message: "Tell us your role and how we can check it." };
  const name = await claimTarget(kind, id);
  if (!name) return { ok: false, message: "That page isn't listed." };
  const db = await getDb();
  const [existing] = await db.select().from(claims).where(and(eq(claims.userId, userId), subject(kind, id)));
  if (existing?.status === "approved") return { ok: true, message: `You already manage ${name}.` };
  if (existing?.status === "pending") return { ok: true, message: "We already have your request and will be in touch." };
  if (existing) {
    await db
      .update(claims)
      .set({ role, evidence, status: "pending", decidedBy: null, decidedAt: null, decisionNote: null })
      .where(eq(claims.id, existing.id));
  } else {
    await db.insert(claims).values({ userId, role, evidence, ...(kind === "venue" ? { venueId: id } : { artistId: id }) });
  }
  return { ok: true, message: `Request sent. We check every claim by hand before ${name} is marked verified.` };
}

/** Approve, reject, or revoke (reject an approved claim). Admins only. */
export async function decideClaim(admin: { id: string; email: string }, claimId: string, approve: boolean, note?: string): Promise<ClaimResult> {
  if (!isAdmin(admin)) return { ok: false, message: "Only an admin can decide claims." };
  if (!isUuid(claimId)) return { ok: false, message: "Claim not found." };
  const db = await getDb();
  const [updated] = await db
    .update(claims)
    .set({ status: approve ? "approved" : "rejected", decidedBy: admin.id, decidedAt: new Date(), decisionNote: note?.trim().slice(0, 300) || null })
    .where(eq(claims.id, claimId))
    .returning();
  if (!updated) return { ok: false, message: "Claim not found." };
  return { ok: true, message: approve ? "Approved." : "Rejected." };
}

export async function managerOf(userId: string | null, kind: Kind, id: string): Promise<boolean> {
  if (!userId || !isUuid(id)) return false;
  const db = await getDb();
  const rows = await db
    .select({ id: claims.id })
    .from(claims)
    .where(and(eq(claims.userId, userId), subject(kind, id), eq(claims.status, "approved")));
  return rows.length > 0;
}

export type Profile = { bio: string | null; websiteUrl: string | null; capacity?: number | null };

export function cleanUrl(raw: string): string | null | false {
  const v = raw.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    if (!u.hostname.includes(".")) return false;
    return u.toString();
  } catch {
    return false;
  }
}

export async function updateProfile(
  userId: string,
  kind: Kind,
  id: string,
  input: { bio: string; websiteUrl: string; capacity?: string },
): Promise<ClaimResult> {
  if (!(await managerOf(userId, kind, id))) return { ok: false, message: "Only a verified manager of this page can edit it." };
  const bio = input.bio.trim().slice(0, 600) || null;
  const websiteUrl = cleanUrl(input.websiteUrl);
  if (websiteUrl === false) return { ok: false, message: "That website address doesn't look right." };
  const db = await getDb();
  if (kind === "venue") {
    let capacity: number | null = null;
    if (input.capacity?.trim()) {
      capacity = Number(input.capacity.replace(/[,\s]/g, ""));
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200_000) return { ok: false, message: "Capacity should be a whole number." };
    }
    await db.update(venues).set({ bio, websiteUrl, capacity }).where(eq(venues.id, id));
  } else {
    await db.update(artists).set({ bio, websiteUrl }).where(eq(artists.id, id));
  }
  return { ok: true, message: "Saved." };
}

export type ClaimView = {
  id: string;
  kind: Kind;
  subjectId: string;
  subjectName: string;
  role: string;
  evidence: string;
  status: string;
  decisionNote: string | null;
  createdAt: Date;
  claimant: { name: string; email: string };
  profile: Profile;
};

async function claimViews(where: ReturnType<typeof eq> | undefined): Promise<ClaimView[]> {
  const db = await getDb();
  const rows = await db
    .select({ claim: claims, venue: venues, artist: artists, user: users })
    .from(claims)
    .leftJoin(venues, eq(venues.id, claims.venueId))
    .leftJoin(artists, eq(artists.id, claims.artistId))
    .innerJoin(users, eq(users.id, claims.userId))
    .where(where)
    .orderBy(desc(claims.createdAt));
  return rows.flatMap(({ claim, venue, artist, user }) => {
    const s = venue ?? artist;
    if (!s) return [];
    return [
      {
        id: claim.id,
        kind: venue ? ("venue" as const) : ("artist" as const),
        subjectId: s.id,
        subjectName: s.name,
        role: claim.role,
        evidence: claim.evidence,
        status: claim.status,
        decisionNote: claim.decisionNote,
        createdAt: claim.createdAt,
        claimant: { name: user.name ?? user.email, email: user.email },
        profile: { bio: s.bio, websiteUrl: s.websiteUrl, capacity: venue ? venue.capacity : undefined },
      },
    ];
  });
}

export const myClaims = (userId: string) => claimViews(eq(claims.userId, userId));

/** Every claim, newest first. Call only after checking isAdmin. */
export const allClaims = () => claimViews(undefined);

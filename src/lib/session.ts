import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_MAX_AGE, revokeSessions, signSessionToken, userFromToken, type SessionUser } from "./session-token";

export { revokeSessions, type SessionUser };

const COOKIE = "tb_session";

export async function createSession(userId: string) {
  (await cookies()).set(COOKIE, await signSessionToken(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

export async function clearSession() {
  (await cookies()).delete(COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  return userFromToken((await cookies()).get(COOKIE)?.value);
}

/**
 * Checked against the database like `currentUser`, so a revoked cookie or a deleted account never yields an id.
 * An account waiting to be deleted counts as signed out here: it can do nothing until its owner chooses to keep it.
 */
export async function currentUserId(): Promise<string | null> {
  const u = await currentUser();
  return u && !u.deletionRequestedAt ? u.id : null;
}

/** For pages and actions that need a signed-in user. Someone who has asked to delete their account is sent to /restore. */
export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/");
  if (u.deletionRequestedAt) redirect("/restore");
  return u;
}

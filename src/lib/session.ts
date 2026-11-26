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

/** Checked against the database like `currentUser`, so a revoked cookie or a deleted account never yields an id. */
export async function currentUserId(): Promise<string | null> {
  return (await currentUser())?.id ?? null;
}

export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/");
  return u;
}

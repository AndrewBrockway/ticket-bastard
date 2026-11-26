import type { CSSProperties } from "react";
import { currentUser } from "@/lib/session";
import { circleLeftBehind, inviteInfo, invitedGigs } from "@/lib/circle";
import { flyerColour, formatEventDate, formatPence } from "@/lib/text";
import { joinCircle } from "@/app/actions";
import { SignIn } from "@/components/email-signin";
import { Wordmark } from "@/components/wordmark";

const firstName = (name: string | null | undefined, fallback: string) => name?.split(" ")[0] || fallback;

export default async function InvitePage({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const { error, sent } = await searchParams;
  const info = await inviteInfo(token);
  const user = await currentUser();

  if (!info || error) {
    return (
      <Shell>
        <h1 className="mt-6 text-4xl font-extrabold">This invite has run out.</h1>
        <p className="mt-3 text-muted">Ask whoever sent it for a fresh link. Invites work once and last two weeks.</p>
      </Shell>
    );
  }

  const inviter = firstName(info.inviter.name, "A friend");
  // A link made for one guest shows their ticket first: that, not the circle, is why they are here.
  const guest = info.person && !info.person.linkedUserId ? info.person : null;
  const gigs = guest ? await invitedGigs(guest.id) : [];
  const count = gigs.reduce((n, g) => n + g.tickets, 0);

  if (user && user.id === info.invite.createdBy) {
    return (
      <Shell>
        <h1 className="mt-6 text-4xl font-extrabold">This is your link{guest ? ` for ${firstName(guest.name, "your friend")}` : ""}.</h1>
        <p className="mt-3 text-muted">Send it to them. It works once and lasts two weeks.</p>
      </Shell>
    );
  }

  const leaving = user ? await circleLeftBehind(user.id, info.circle.id) : null;

  return (
    <Shell>
      <h1 className="mt-6 text-4xl font-extrabold sm:text-5xl">
        {count > 0 ? `${inviter} has got you ${count > 1 ? "tickets" : "a ticket"}.` : `${inviter} wants you in ${info.circle.name}.`}
      </h1>
      {gigs.length > 0 && (
        <ul className="mt-6 space-y-3">
          {gigs.map((g) => (
            <li key={g.eventId} className="stub flyer" style={{ "--flyer": flyerColour(g.title) } as CSSProperties}>
              <div className="min-w-0 p-4 sm:p-5">
                <h2 className="break-words text-2xl sm:text-3xl">{g.title}</h2>
                <p className="mt-1.5 font-medium text-muted">{[g.venue, formatEventDate(g.date)].filter(Boolean).join(", ")}</p>
                <p className="mt-2 font-semibold">
                  {g.tickets > 1 ? `${g.tickets} tickets. ` : ""}
                  {g.owedPence > 0 ? `Your share: ${formatPence(g.owedPence)}` : "Nothing to pay"}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-lg text-muted">
        {count > 0
          ? `Join ${info.circle.name} to keep track of it: who's going, what you owe ${inviter}, and anything that changes.`
          : "You'll see the gigs you're both going to, who's bought what, and who owes whom."}{" "}
        Connecting your own mailbox is optional.
      </p>
      <div className="mt-8">
        {user ? (
          <form action={joinCircle}>
            <input type="hidden" name="token" value={token} />
            {leaving && (
              <>
                <input type="hidden" name="leave" value="1" />
                <p role="alert" className="mb-4 rounded-xl bg-concrete px-4 py-3">
                  You&apos;re in {leaving.name} with {leaving.others.join(", ")}. You can only be in one circle for now, so joining moves you
                  out of it and you&apos;ll stop seeing their shared bookings.
                </p>
              </>
            )}
            <button className="btn btn-pink px-6 py-3 text-base">
              {leaving ? `Leave ${leaving.name} and join` : guest ? "That's me, I'm in" : "Join"}
            </button>
            <p className="mt-3 text-sm text-muted">
              Joining as {user.name ?? user.email}.
              {guest ? ` Not ${firstName(guest.name, "you")}? Ask ${inviter} for a link of your own.` : ""}
            </p>
          </form>
        ) : (
          <SignIn next={`/invite/${token}`} sent={sent !== undefined} heading="Sign in or create an account to join" />
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-5 py-10">
      <p>
        <Wordmark />
      </p>
      {children}
    </main>
  );
}

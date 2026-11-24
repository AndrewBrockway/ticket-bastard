import { currentUser } from "@/lib/session";
import { inviteInfo } from "@/lib/circle";
import { joinCircle } from "@/app/actions";
import { EmailSignIn } from "@/components/email-signin";
import { Wordmark } from "@/components/wordmark";

export default async function InvitePage({ params, searchParams }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const { error, sent } = await searchParams;
  const info = await inviteInfo(token);
  const user = await currentUser();

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-5 py-10">
      <p>
        <Wordmark />
      </p>
      {!info || error ? (
        <>
          <h1 className="mt-6 text-4xl font-extrabold">This invite has expired.</h1>
          <p className="mt-3 text-muted">Ask whoever sent it for a fresh link. Invites work once and last two weeks.</p>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-4xl font-extrabold sm:text-5xl">
            {info.inviter.name?.split(" ")[0] ?? "A friend"} wants you in {info.circle.name}.
          </h1>
          <p className="mt-4 text-lg text-muted">
            You&apos;ll see the gigs you&apos;re both going to, who&apos;s bought what, and who owes whom. Connect your mailbox and your own bookings
            show up for them too.
          </p>
          <div className="mt-8">
            {user ? (
              <form action={joinCircle}>
                <input type="hidden" name="token" value={token} />
                <button className="btn btn-pink px-6 py-3 text-base">Join as {user.name ?? user.email}</button>
              </form>
            ) : (
              <a href={`/api/auth/google?next=${encodeURIComponent(`/invite/${token}`)}`} className="btn btn-pink px-6 py-3 text-base">
                Continue with Google to join
              </a>
            )}
            {!user && <EmailSignIn next={`/invite/${token}`} sent={typeof sent === "string" ? sent : undefined} />}
          </div>
        </>
      )}
    </main>
  );
}

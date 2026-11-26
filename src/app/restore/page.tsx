import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { purgeDate } from "@/lib/account-deletion";
import { keepMyAccount } from "@/app/actions";
import { Wordmark } from "@/components/wordmark";

const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });

/** Where someone lands if they sign in after asking to delete their account, until it is purged. Nothing else in the app opens. */
export default async function Restore() {
  const user = await currentUser();
  if (!user) redirect("/");
  if (!user.deletionRequestedAt) redirect("/dashboard");

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-5 py-10">
      <p>
        <Wordmark />
      </p>
      <h1 className="mt-6 text-4xl font-extrabold sm:text-5xl">Your account is set to be deleted.</h1>
      <p className="mt-4 text-lg text-muted">
        Everything in it goes on {longDate(purgeDate(user.deletionRequestedAt))}. Until then you can keep it: your gigs, tickets and who owes
        what are all still here.
      </p>
      <p className="mt-3 text-muted">Your mailboxes were disconnected when you asked to delete, so you&apos;d need to connect them again.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <form action={keepMyAccount}>
          <button className="btn btn-pink min-h-12 px-6">Keep my account</button>
        </form>
        <form action="/api/auth/logout" method="post">
          <button className="btn btn-ghost min-h-12 px-6">Sign out and let it go</button>
        </form>
      </div>
    </main>
  );
}

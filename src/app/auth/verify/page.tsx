import { Wordmark } from "@/components/wordmark";
/** Landing page for an emailed sign-in link. Signing in takes a click, so link scanners can't use the token up. */
export default async function Verify({ searchParams }: PageProps<"/auth/verify">) {
  const { token } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-5 py-10">
      <p>
        <Wordmark />
      </p>
      {typeof token === "string" && token ? (
        <form action="/api/auth/verify" method="post" className="mt-6">
          <h1 className="text-4xl font-extrabold">Nearly in.</h1>
          <input type="hidden" name="token" value={token} />
          <button className="btn btn-pink mt-6 px-6 py-3 text-base">Sign in</button>
        </form>
      ) : (
        <h1 className="mt-6 text-4xl font-extrabold">That link is incomplete. Request a new one.</h1>
      )}
    </main>
  );
}

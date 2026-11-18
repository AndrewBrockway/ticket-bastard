import Link from "next/link";
import { notFound } from "next/navigation";
import { claimTarget, isKind } from "@/lib/claims";
import { ActionForm, Submit } from "@/components/action-form";
import { submitClaim } from "@/app/actions";

export default async function NewClaimPage({ searchParams }: PageProps<"/claims/new">) {
  const { kind, id } = await searchParams;
  if (typeof kind !== "string" || typeof id !== "string" || !isKind(kind)) notFound();
  const name = await claimTarget(kind, id);
  if (!name) notFound();
  const back = `/${kind === "venue" ? "venues" : "artists"}/${id}`;

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <Link href={back} className="link text-sm">
        Back to {name}
      </Link>
      <section className="panel">
        <h1 className="text-3xl font-extrabold break-words">Claim {name}</h1>
        <p className="mt-2 text-muted">
          {kind === "venue"
            ? "For people who run or work at the venue. Once we've checked, you can add a description, website and capacity, and the page is marked verified."
            : "For the artist or their management. Once we've checked, you can add a description and website, and the page is marked verified."}
        </p>
        <ActionForm action={submitClaim} className="mt-4 space-y-3">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />
          <label className="block text-sm font-semibold">
            Your role
            <input name="role" className="field mt-1" placeholder={kind === "venue" ? "e.g. Promoter, general manager" : "e.g. Band member, manager"} maxLength={80} required />
          </label>
          <label className="block text-sm font-semibold">
            How can we check?
            <textarea
              name="evidence"
              className="field mt-1"
              rows={4}
              maxLength={600}
              required
              placeholder="e.g. The official website or social account that lists you, or a work email address we can write to."
            />
          </label>
          <Submit pendingText="Sending">Send request</Submit>
        </ActionForm>
        <p className="mt-4 text-sm text-muted">We check every claim by hand. Your name is never shown on the public page.</p>
      </section>
    </main>
  );
}

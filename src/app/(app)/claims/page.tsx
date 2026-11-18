import Link from "next/link";
import { requireUser } from "@/lib/session";
import { allClaims, isAdmin, myClaims, type ClaimView } from "@/lib/claims";
import { ActionForm, Submit } from "@/components/action-form";
import { decideClaimAction, saveProfile } from "@/app/actions";

const STATUS: Record<string, [string, string]> = {
  pending: ["Being checked", "bg-warn-soft text-warn"],
  approved: ["Verified", "bg-ok-soft text-ok"],
  rejected: ["Not approved", "bg-pink-soft text-pink"],
};

const pageHref = (c: ClaimView) => `/${c.kind === "venue" ? "venues" : "artists"}/${c.subjectId}`;

function Status({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, "bg-paper text-muted"];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>;
}

export default async function ClaimsPage() {
  const user = await requireUser();
  const mine = await myClaims(user.id);
  const admin = isAdmin(user);
  const all = admin ? await allClaims() : [];
  const pending = all.filter((c) => c.status === "pending");
  const decided = all.filter((c) => c.status !== "pending");

  return (
    <main className="space-y-6">
      <h1 className="text-3xl font-extrabold">Your pages</h1>

      {mine.length === 0 && (
        <p className="panel text-muted">
          You don&apos;t manage any venue or artist pages. To claim one, open its public page from any gig and choose Claim this page.
        </p>
      )}

      {mine.map((c) => (
        <section key={c.id} className="panel">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl font-bold break-words">
              <Link href={pageHref(c)} className="link">
                {c.subjectName}
              </Link>{" "}
              <span className="text-sm font-semibold text-muted capitalize">{c.kind}</span>
            </h2>
            <Status status={c.status} />
          </div>
          {c.status === "pending" && <p className="mt-2 text-sm text-muted">We&apos;re checking your request. You can edit the page once it&apos;s approved.</p>}
          {c.status === "rejected" && (
            <p className="mt-2 text-sm text-muted">
              {c.decisionNote ? `${c.decisionNote} ` : ""}
              <Link href={`/claims/new?kind=${c.kind}&id=${c.subjectId}`} className="link">
                Ask again with more detail
              </Link>
            </p>
          )}
          {c.status === "approved" && (
            <ActionForm action={saveProfile} className="mt-4 space-y-3">
              <input type="hidden" name="kind" value={c.kind} />
              <input type="hidden" name="id" value={c.subjectId} />
              <label className="block text-sm font-semibold">
                Description
                <textarea name="bio" className="field mt-1" rows={4} maxLength={600} defaultValue={c.profile.bio ?? ""} />
              </label>
              <label className="block text-sm font-semibold">
                Website
                <input name="websiteUrl" className="field mt-1" defaultValue={c.profile.websiteUrl ?? ""} placeholder="https://" />
              </label>
              {c.kind === "venue" && (
                <label className="block text-sm font-semibold">
                  Capacity
                  <input name="capacity" className="field mt-1" inputMode="numeric" defaultValue={c.profile.capacity ?? ""} placeholder="e.g. 250" />
                </label>
              )}
              <Submit pendingText="Saving">Save</Submit>
            </ActionForm>
          )}
        </section>
      ))}

      {admin && (
        <section className="space-y-4" aria-labelledby="admin">
          <h2 id="admin" className="text-2xl font-extrabold">
            Claims to check ({pending.length})
          </h2>
          {pending.length === 0 && <p className="panel text-muted">Nothing waiting.</p>}
          {[...pending, ...decided].map((c) => (
            <div key={c.id} className="panel">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-bold break-words">
                  <Link href={pageHref(c)} className="link">
                    {c.subjectName}
                  </Link>{" "}
                  <span className="text-sm font-semibold text-muted capitalize">{c.kind}</span>
                </h3>
                <Status status={c.status} />
              </div>
              <p className="mt-2 text-sm">
                <span className="font-semibold">{c.claimant.name}</span> ({c.claimant.email}), {c.role}
              </p>
              <p className="mt-1 text-sm whitespace-pre-line text-muted">{c.evidence}</p>
              <ActionForm action={decideClaimAction} className="mt-3 flex flex-wrap items-center gap-2">
                <input type="hidden" name="claimId" value={c.id} />
                <input type="hidden" name="kind" value={c.kind} />
                <input type="hidden" name="id" value={c.subjectId} />
                <input name="note" className="field max-w-xs" placeholder="Note to the claimant (optional)" aria-label="Note to the claimant" maxLength={300} />
                {c.status !== "approved" && (
                  <Submit className="btn btn-primary btn-small" name="decision" value="approve">
                    Approve
                  </Submit>
                )}
                {c.status !== "rejected" && (
                  <Submit className="btn btn-ghost btn-small" name="decision" value="reject">
                    {c.status === "approved" ? "Revoke" : "Reject"}
                  </Submit>
                )}
              </ActionForm>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}

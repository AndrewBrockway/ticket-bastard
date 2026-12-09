import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { myPeople } from "@/lib/queries";
import { ActionForm, Submit } from "@/components/action-form";
import { InviteLink } from "@/components/invite-link";
import { BRAND } from "@/lib/brand";
import { addHousehold, addPerson, makeInvite, makePersonInvite, renameCircle, updatePerson } from "@/app/actions";
import { myCircle } from "@/lib/circle";

export default async function PeoplePage() {
  const user = await requireUser();
  const rows = await myPeople(user.id);
  const db = await getDb();
  const households = await db.select().from(schema.households).where(eq(schema.households.ownerId, user.id));
  const c = await myCircle(user.id);

  return (
    <main className="space-y-6">
      <h1 className="text-4xl font-extrabold">People</h1>

      {/* Circle used to be its own tab. It's the people you give tickets to and offer spares to, so it lives here. */}
      <section aria-labelledby="circle" className="max-w-2xl">
        <h2 id="circle" className="kicker border-b border-line pb-2 text-muted">
          Your circle{c ? ` · ${c.circle.name}` : ""}
        </h2>
        <p className="mt-2 text-sm text-muted">They see a gig of yours when you give them a ticket or share it. Spares go to them first.</p>
        <ul className="mt-1 divide-y divide-line border-b border-line">
          {(c?.members ?? []).map((m) => (
            <li key={m.user.id} className="flex min-h-14 items-center justify-between gap-3">
              <span className="font-semibold">{m.user.id === user.id ? "You" : (m.user.name ?? m.user.email)}</span>
              {(m.user.lastScanAt || m.user.microsoftLastScanAt) && <span className="text-sm text-muted">Mailbox connected</span>}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <InviteLink make={makeInvite} label="Invite someone to your circle" className="btn btn-ghost btn-small" />
          {c && c.circle.ownerId === user.id && (
            <details>
              <summary className="cursor-pointer text-sm text-muted">Rename your circle</summary>
              <ActionForm action={renameCircle} className="mt-2 flex gap-2" feedback={false}>
                <input name="name" defaultValue={c.circle.name} className="field" aria-label="Circle name" />
                <Submit className="btn btn-ghost shrink-0">Save</Submit>
              </ActionForm>
            </details>
          )}
        </div>
      </section>

      <h2 className="kicker max-w-2xl border-b border-line pb-2 text-muted">Everyone you buy for</h2>
      <p className="max-w-2xl text-muted">
        Everyone you might buy a ticket for. A name is enough to give someone a ticket. Invite them when you want them to see it: the
        link is theirs alone, and their tickets and what they owe come with them. Put couples in a household so one of them can settle for
        both.
      </p>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section className="panel" aria-labelledby="list">
          <h2 id="list" className="sr-only">
            Your people
          </h2>
          <ul className="divide-y divide-line">
            {rows.map(({ person, household }) => (
              <li key={person.id} className="py-3">
                {person.isSelf ? (
                  <p className="font-semibold">
                    {person.name} <span className="font-normal text-muted">(you)</span>
                  </p>
                ) : (
                  <ActionForm action={updatePerson} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_11rem_auto]" feedback={false}>
                    <input type="hidden" name="personId" value={person.id} />
                    <label className="text-sm">
                      <span className="text-muted">Name</span>
                      <input name="name" defaultValue={person.name} className="field mt-1" />
                    </label>
                    <label className="text-sm">
                      <span className="text-muted">Email {person.linkedUserId ? "(in your circle)" : ""}</span>
                      <input name="email" type="email" defaultValue={person.email ?? ""} className="field mt-1" placeholder="For calendar invites" />
                    </label>
                    <label className="text-sm">
                      <span className="text-muted">Household</span>
                      <select name="householdId" defaultValue={household?.id ?? ""} className="field mt-1">
                        <option value="">None</option>
                        {households.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Submit className="btn btn-ghost btn-small">Save</Submit>
                  </ActionForm>
                )}
                {!person.isSelf &&
                  (person.linkedUserId ? (
                    <p className="mt-2 text-sm text-muted">Joined</p>
                  ) : (
                    <div className="mt-2">
                      <InviteLink
                        make={makePersonInvite.bind(null, person.id)}
                        label={`Invite ${person.name.split(" ")[0]}`}
                        shareText={`I'm keeping track of our gig tickets on ${BRAND}. This link is yours:`}
                        className="btn btn-ghost btn-small"
                      />
                    </div>
                  ))}
              </li>
            ))}
          </ul>
        </section>

        <aside className="space-y-6">
          <section className="panel" aria-labelledby="add">
            <h2 id="add" className="text-xl font-extrabold">
              Add someone
            </h2>
            <ActionForm action={addPerson} className="mt-3 space-y-2">
              <input name="name" className="field" placeholder="Name" aria-label="Name" required />
              <input name="email" type="email" className="field" placeholder="Email, optional, for calendar invites" aria-label="Email" />
              <Submit>Add</Submit>
            </ActionForm>
          </section>
          <section className="panel" aria-labelledby="hh">
            <h2 id="hh" className="text-xl font-extrabold">
              Households
            </h2>
            {households.length > 0 && (
              <ul className="mt-2 text-sm">
                {households.map((h) => (
                  <li key={h.id}>{h.name}</li>
                ))}
              </ul>
            )}
            <ActionForm action={addHousehold} className="mt-3 space-y-2">
              <input name="name" className="field" placeholder="e.g. John and Gemma" aria-label="Household name" />
              <Submit className="btn btn-ghost">Add household</Submit>
            </ActionForm>
          </section>
        </aside>
      </div>
    </main>
  );
}

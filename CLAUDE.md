# Ticket Bastard (TB)

Ticket Bastard helps groups of friends manage the gigs they go to together. It pulls ticket purchases out of users' email, tracks who is going and who owes what, and builds public gig, venue and artist pages that support the grassroots music scene.

Working name. "GigTab" is under consideration, so keep brand strings in one place and don't hard-code the name across the UI.

@AGENTS.md

## Principles (non-negotiable)

- **No advertising, and user data is never sold.** Never add ad SDKs, tracking pixels or third-party scripts that profile users, and never sell, share or hand user data to third parties for their own purposes. We may use our own data, first-party and in-house, to run the service and to make Ticket Bastard better for the people using it: cost, performance and error tracking, how features are used, and aggregate analysis of what we hold (for example which ticket emails we misread, or which gigs are popular). Prefer aggregates and counts to individual-level data, keep email content out of analytics, and don't build profiles of individuals for anything but serving that person. Public pages stay opt-in. Collect only the data a feature needs, and say why in the PR.
- **Email access is minimal and read-only.** Request the narrowest OAuth scopes available. Parse ticket emails only, store the extracted ticket data, and never keep raw email bodies longer than processing needs.
- **Public pages are opt-in.** Nothing about a user appears on a public gig, venue or artist page unless they actively chose "I was there" or claimed a profile.
- **Paying never buys a better score.** Ratings, reviews, rankings and listings order are never changed, hidden or softened because a venue, artist or merchant pays us. Paid tools add information; they never edit what fans said.
- Merchants, artists and venues pay. Fans get a modest premium tier or pay-what-you-can, and a real share of fan income goes to a grassroots venue fund. Don't build anything that contradicts this model.

## Stack

- **Hosting:** Vercel, on the Pro plan since 2026-12-07 (Hobby's terms are non-commercial). Production is moving from https://ticket-bastard.vercel.app to https://www.ticket-bastard.com (the bare domain redirects to `www`). Every link and OAuth redirect the app builds comes from `APP_URL`, so it must be the address people actually use. Daily mailbox scan runs as a Vercel cron (`vercel.json` → `/api/cron/scan`, 07:00 UTC). Preview deployments share production's `DATABASE_URL` and `APP_SECRET` (checked 2026-11-26), so a branch preview reads and writes live data, and one whose code needs a new migration errors until it is run
- **Domain and DNS:** ticket-bastard.com, DNS on Cloudflare. `hello@ticket-bastard.com` is forwarded to the owner's Gmail by Cloudflare Email Routing. Keep the `google-site-verification` TXT record
- **Framework:** Next.js 16 (App Router, server actions), React 19, TypeScript, Tailwind 4. This Next.js has breaking changes from older versions: check `node_modules/next/dist/docs/` before writing Next-specific code (see AGENTS.md)
- **Package manager:** npm (`package-lock.json`)
- **Database:** Postgres via Drizzle ORM (`src/db/schema.ts`). Supabase Postgres in production; an embedded PGlite database in `./.data` locally when `DATABASE_URL` is empty
- **Auth:** the app's own sessions (signed with `jose` using `APP_SECRET`), not Supabase Auth. Signing in is separate from connecting a mailbox. Sign in with Google (name and email only, no tokens kept) or an email link; accounts are matched by email address. Gmail (`gmail.readonly`, `calendar.events.owned`) and Microsoft (`Mail.Read`) are mail connections made from the Mailboxes page (`/mailboxes`) afterwards, with tokens encrypted at rest (AES-GCM, `src/lib/crypto.ts`). Microsoft is never a way to sign in. Every session check reads the user row (`src/lib/session-token.ts`): the cookie carries `users.session_version`, which "Sign out everywhere else" bumps to revoke older cookies, and an account waiting to be deleted (`deletion_requested_at`) counts as signed out everywhere except `/restore`
- **Ticket extraction:** Claude via `@anthropic-ai/sdk` (Haiku by default, `ANTHROPIC_MODEL` to override), forced tool call with a strict schema (`src/lib/extract.ts`)
- **Transactional and inbound email:** Postmark. Users without Gmail forward ticket emails to a personal TB address
- **Repo:** github.com/AndrewBrockway/ticket-bastard

## Commands

```
install:     npm install
dev:         npm run dev          # local, no Google needed: DEV_LOGIN=true APP_SECRET=dev npm run dev
seed:        npm run seed         # demo gigs in ./.data
build:       npm run build
lint:        npm run lint
typecheck:   npm run typecheck    # run a build first: Next generates the PageProps/RouteContext types
test:        npm test             # end-to-end flow checks in scripts/test-flow.mts, Gmail and Claude stubbed
db:generate: npm run db:generate  # new SQL migration in drizzle/ from schema.ts changes
db:migrate:  npm run db:migrate   # apply pending migrations to DATABASE_URL (the only way production is migrated)
```

Before calling any task done, run the build, lint, typecheck and tests, and fix any failures. GitHub Actions runs the same four on every pull request and on `main` (`.github/workflows/ci.yml`).

Env vars are listed in `.env.example`. Copy it to `.env.local`.

## Domain model

Core objects: **fan (user), artist, venue, tour, gig, ticket, merch, setlist**.

- A **ticket** is parsed from an email and belongs to a user. It links to a gig.
- A **gig** is one artist at one venue on one date, and can belong to a tour.
- A **circle** is a trusted group of users who share gigs and track who owes what.
- **Venue and artist profiles** can be claimed by the real venue or artist.

In code (`src/db/schema.ts`) a gig is an `events` row and a purchase is a `bookings` row holding `tickets`, with `allocations` (who holds which ticket), `people`, `circles`, `households` and `ledger_entries`. `attendances` is the opt-in "I was there", and `gig_praise` holds what a fan liked about a gig they went to.

Model new features on these objects rather than inventing parallel ones. The same pattern is meant to extend later to sport and cinema, so keep music-specific assumptions out of generic tables where it costs little.

## Email ingestion

- **Gmail:** Gmail API via Google OAuth, read-only scope (`src/lib/gmail.ts`, scan loop in `src/lib/capture.ts`).
- **Forwarded email (iCloud, Yahoo, others):** Postmark inbound webhook to a per-user address. Verify the sender matches the account and validate the webhook.
- **Microsoft (Outlook.com, Hotmail, Microsoft 365):** Microsoft Graph, `Mail.Read`, connected from the Mailboxes page as a second mail source alongside Gmail (`src/lib/microsoft.ts`, `src/lib/outlook.ts`). Message IDs are prefixed `ms_`, forwarded ones `in_`, and `src/lib/mail.ts` routes by prefix.
- Keep parsing provider-agnostic: each provider fetches messages and hands them to one shared ticket parser (`src/lib/extract.ts`, then `src/lib/persist.ts`).

## Conventions

- Before any change to what a user sees or does, read `goal.md`: the design goal, the rules a screen has to pass, and how to work on one. Don't reach for another panel, ghost button or paragraph of explanation.
- UK English in all user-facing copy.
- Keep secrets in `.env.local` and Vercel environment variables. Never commit them, and never log tokens or email contents.
- Put database changes in Drizzle migrations: edit `src/db/schema.ts`, run `npm run db:generate`, commit the SQL in `drizzle/`. Never edit production by hand: production is migrated only with `npm run db:migrate`, which records what it has applied in `drizzle.__drizzle_migrations`. That table was created by hand on 2026-11-23 to record `0000`–`0003`, which had been pasted into the SQL Editor before. On 2026-12-07 a row for `0014` was added by hand too: it had been applied on 2026-12-01, then regenerated with a later timestamp before it was committed, so Drizzle thought it was still to run. Once a migration has run anywhere but your own machine, never regenerate or rename it; make a new one. Drizzle decides what's pending by comparing each file's journal timestamp with the latest `created_at` it has recorded. Run the migration from the PR's branch before merging it, because merging to `main` deploys. Every new table needs row-level security enabled (see `drizzle/0001_enable_rls.sql`). The app connects as the database owner, so RLS mainly locks out Supabase's public API; add policies if anything ever reads through that API.
- Keep changes small and focused, one feature or fix per commit or PR, with a clear message.
- Ask before deleting data, changing auth, altering RLS policies or deploying to production.

## Current status

Live in production: Google sign-in and Gmail scan, community v1 (public gig, venue and artist pages built from parsed tickets plus opt-in "I was there"), claimable venue and artist profiles, and email-link sign-in through Postmark (confirmed with iCloud and Outlook.com addresses on 2026-11-26). Postmark's account is registered to `hello@ticket-bastard.com`, because it won't accept a free email address.

Forwarding to a personal address works (confirmed from iCloud and Outlook.com on 2026-11-26). Since 2026-11-26 the address is `tickets+<alias>@in.ticket-bastard.com`: `INBOUND_ADDRESS` is `tickets@in.ticket-bastard.com`, the `in` MX record in Cloudflare points at `inbound.postmarkapp.com`, and `in.ticket-bastard.com` is the inbound domain in Postmark. Older `…+<alias>@inbound.postmarkapp.com` addresses still work, because the alias after "+" is all the app reads. The inbound webhook must point at `https://www.ticket-bastard.com/api/inbound`: the bare domain redirects and drops the webhook password. A Microsoft account created with a non-Microsoft address sends from a hidden `outlook_…@outlook.com` alias, so its forwards are dropped until the user sets the default From address in Outlook (Settings → Mail → Sync email).

Merged to `main` on 2026-11-26 (merging deploys; not yet checked on the live site), with migrations `0009`–`0012`:
- **Sign-in:** one "Sign in or create an account" panel on the home and invite pages, with a white "Sign in with Google" button (Google's branding rules) and an email-link form. The first sign-in by either route creates the account; there is no separate sign-up.
- **Account menu:** the avatar opens a menu (bottom sheet on phones, dropdown from `sm` up) with Mailboxes, Account and Sign out. Add new "me" pages to `ITEMS` in `src/components/account-menu.tsx`.
- **Account page (`/account`):** member-since date, "Sign out everywhere else", and delete. No device count, by decision.
- **Account deletion (`src/lib/account-deletion.ts`):** self-serve with a 14-day grace period. Asking disconnects mailboxes, removes forwarded email and "I was there" marks, and signs out everywhere. Signing in during the 14 days lands on `/restore`. The daily cron then purges the account, before it scans mailboxes. The rule is that everything of yours goes and nothing of your friends' does: friends keep tickets they hold in the leaver's bookings as a `transfer_in` booking with what they owed, an owned circle passes to its longest-standing other member, and the leaver stays in friends' address books as a name without the email address. Known limits are listed in the description of PR 27.
- **Been (`/been`):** the second view of Gigs ("Coming up · Been"), the gigs a fan went to, by year. A gig counts if they held a ticket marked as going or pressed "I was there". Ratings are positive only, by decision: four fixed tags, no stars, no free text, private to the fan. Setlists are a plain search link out to setlist.fm, because its API is free for non-commercial use only.
- **Inviting a guest (`src/lib/circle.ts`, PR 30):** friends do not have to join to be given a ticket, by decision: a name in People is enough. Each guest has an "Invite" button on `/people` that makes a link for that one person (`circle_invites.person_id`). Accepting it links that exact `people` row to the friend's account, whatever address they sign in with, so their tickets and debts follow and no duplicate person is made. The invite page shows the gig and the guest's share before sign-in, and nothing else about the booking. The generic circle link still matches guests by email only. Joining asks first before moving someone out of a circle that has other people in it (still one circle per person). Known gaps: a friend's own transfer email can create a second copy of a ticket the buyer already gave them (reported in review, not verified), invite tokens are stored unhashed, and there is no way to unlink a person or to leave or be removed from a circle.

**Navigation (decided 2026-12-07):** four tabs, Gigs, What's on, Money, People (`src/components/nav.tsx`). Been is Gigs' second view; To do is one amber "N things need you" line on Gigs, and Gigs carries its count; Circle is part of People, and `/circle` redirects there. Spare tickets from your circle are on Gigs. A new place goes inside one of the four, never as a fifth tab.

**What's on (`/whats-on/cardiff`):** gigs at Cardiff venues that agreed to be listed, read from each venue's listings page once a day (`src/lib/listings.ts`, cron `/api/cron/listings` 06:00 UTC), plus gigs fans bought there from a known ticket seller. No venue is read until an admin records how it agreed on `/admin`. Managers of an approved venue claim add, change and cancel the venue's own gigs on its page (`src/lib/venue-gigs.ts`); those go live at once, are never read or marked Not confirmed, and every change is kept with who made it in `event_edits`. Built in PRs 41–47 (migrations `0015`–`0017`); launch waits on venues agreeing. Plan, research, decisions and what's left: `docs/whats-on-plan.md`.

Observability, by decision (amended 2026-12-07): user data is never sold or handed to third parties for their own purposes, and nothing that profiles people is added. Vercel Web Analytics and Speed Insights run on every page (`src/app/layout.tsx`): cookieless, aggregate page views and performance, with Vercel acting for us. The privacy page says so; update it before adding any other tool. Anything more detailed the app measures from its own tables.
- **Scan runs (`src/lib/scan-runs.ts`, PR 32, migration `0013`):** every cron run and manual scan leaves a counts-only `scan_runs` row (users scanned, failed and needing to reconnect, outcomes, errors by kind, Claude calls, tokens and time). The row is written before the work and marked finished after it, so a run with no `finished_at` threw or timed out. Emails read straight from the inbound webhook are not part of any run, so their tokens are not counted. Failures are logged with `describeError` (`src/lib/log.ts`): the type and any status, never the message.
- **Admin dashboard (`/admin`, `src/lib/admin-stats.ts`):** people, mailboxes, gigs, the last 30 days of scans and costs, for `ADMIN_EMAILS` only (anyone else gets a 404). Counts only, by decision: add figures to `adminStats`, never names, emails or per-user rows. The Claude cost is an estimate from `scan_runs` tokens at the list price in `PRICES`; fixed costs are whatever `MONTHLY_COSTS` lists. Account purges delete rows, so the dashboard has no history: a daily snapshot table is the planned fix.

Merged but waiting on setup:
- The Microsoft connector stays hidden until `MICROSOFT_CLIENT_ID` is set. It needs the Entra app registration, and publisher verification before most people can use it.
- The cron sends no heartbeat pings until `HEARTBEAT_URL` is set in Vercel (a Healthchecks.io-style check that alerts when no success arrives by 09:00 UTC).

Not built yet: follows, stored setlists, public counts of the Been tags on gig, venue and artist pages, a definition of a grassroots venue (and the "grassroots venues supported" figure that needs it), user-generated content (fan chatter, venue posts such as drink deals), a guide to setting up auto-forwarding in iCloud and Yahoo.

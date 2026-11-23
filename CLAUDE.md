# Ticket Bastard (TB)

Ticket Bastard helps groups of friends manage the gigs they go to together. It pulls ticket purchases out of users' email, tracks who is going and who owes what, and builds public gig, venue and artist pages that support the grassroots music scene.

Working name. "GigTab" is under consideration, so keep brand strings in one place and don't hard-code the name across the UI.

@AGENTS.md

## Principles (non-negotiable)

- **No advertising, no PII mining.** Never add analytics, tracking pixels, ad SDKs or third-party scripts that profile users. Collect only the data a feature needs, and say why in the PR.
- **Email access is minimal and read-only.** Request the narrowest OAuth scopes available. Parse ticket emails only, store the extracted ticket data, and never keep raw email bodies longer than processing needs.
- **Public pages are opt-in.** Nothing about a user appears on a public gig, venue or artist page unless they actively chose "I was there" or claimed a profile.
- Merchants, artists and venues pay. Fans get a modest premium tier or pay-what-you-can, and a real share of fan income goes to a grassroots venue fund. Don't build anything that contradicts this model.

## Stack

- **Hosting:** Vercel, production at https://ticket-bastard.vercel.app (moving to ticket-bastard.com). Daily Gmail scan runs as a Vercel cron (`vercel.json` → `/api/cron/scan`, 07:00 UTC)
- **Framework:** Next.js 16 (App Router, server actions), React 19, TypeScript, Tailwind 4. This Next.js has breaking changes from older versions: check `node_modules/next/dist/docs/` before writing Next-specific code (see AGENTS.md)
- **Package manager:** npm (`package-lock.json`)
- **Database:** Postgres via Drizzle ORM (`src/db/schema.ts`). Supabase Postgres in production; an embedded PGlite database in `./.data` locally when `DATABASE_URL` is empty
- **Auth:** the app's own sessions (signed with `jose` using `APP_SECRET`), not Supabase Auth. Google OAuth (`gmail.readonly`, `calendar.events`), with Google tokens encrypted at rest (AES-GCM, `src/lib/crypto.ts`). Email sign-in links for non-Gmail users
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
typecheck:   npm run typecheck
test:        npm test             # end-to-end flow checks in scripts/test-flow.mts, Gmail and Claude stubbed
db:generate: npm run db:generate  # new SQL migration in drizzle/ from schema.ts changes
db:migrate:  npm run db:migrate   # apply migrations to DATABASE_URL
```

Before calling any task done, run the build, lint, typecheck and tests, and fix any failures.

Env vars are listed in `.env.example`. Copy it to `.env.local`.

## Domain model

Core objects: **fan (user), artist, venue, tour, gig, ticket, merch, setlist**.

- A **ticket** is parsed from an email and belongs to a user. It links to a gig.
- A **gig** is one artist at one venue on one date, and can belong to a tour.
- A **circle** is a trusted group of users who share gigs and track who owes what.
- **Venue and artist profiles** can be claimed by the real venue or artist.

In code (`src/db/schema.ts`) a gig is an `events` row and a purchase is a `bookings` row holding `tickets`, with `allocations` (who holds which ticket), `people`, `circles`, `households` and `ledger_entries`.

Model new features on these objects rather than inventing parallel ones. The same pattern is meant to extend later to sport and cinema, so keep music-specific assumptions out of generic tables where it costs little.

## Email ingestion

- **Gmail:** Gmail API via Google OAuth, read-only scope (`src/lib/gmail.ts`, scan loop in `src/lib/capture.ts`).
- **Forwarded email (iCloud, Yahoo, others):** Postmark inbound webhook to a per-user address. Verify the sender matches the account and validate the webhook.
- **Next up:** Microsoft (Outlook.com and Microsoft 365) via Microsoft Graph, `Mail.Read`, built as a provider alongside Gmail.
- Keep parsing provider-agnostic: each provider fetches messages and hands them to one shared ticket parser (`src/lib/extract.ts`, then `src/lib/persist.ts`).

## Conventions

- UK English in all user-facing copy.
- Keep secrets in `.env.local` and Vercel environment variables. Never commit them, and never log tokens or email contents.
- Put database changes in Drizzle migrations: edit `src/db/schema.ts`, run `npm run db:generate`, commit the SQL in `drizzle/`. Never edit production by hand. Every new table needs row-level security enabled (see `drizzle/0001_enable_rls.sql`). The app connects as the database owner, so RLS mainly locks out Supabase's public API; add policies if anything ever reads through that API.
- Keep changes small and focused, one feature or fix per commit or PR, with a clear message.
- Ask before deleting data, changing auth, altering RLS policies or deploying to production.

## Current status

Live in production: Google sign-in and Gmail scan, email-link sign-in, Postmark forwarding, community v1 (public gig, venue and artist pages built from parsed tickets plus opt-in "I was there"), and claimable venue and artist profiles.

Not built yet: follows, setlists, user-generated content (fan chatter, venue posts such as drink deals), the Microsoft connector.

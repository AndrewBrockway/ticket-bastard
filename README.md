# Ticket Bastard

Every gig you've booked, who's going, and who still owes. A prototype for testing the group-ticket idea with a handful of real users.

It reads ticket emails from Gmail, turns them into bookings, lets you assign tickets to friends, keeps a running ledger of who owes whom, sends calendar invites with reminders at two weeks and one week out, and helps you sell spares, starting with your own circle.

## What it does

| Stage | What happens |
|---|---|
| Capture | Scans Gmail for ticket emails (on demand and daily). A cheap filter drops obvious marketing; Claude classifies the rest as a purchase, transfer, resale listing, resale sale, event change or noise, and extracts the details. |
| Allocate | The buyer gets the first ticket. Assign the others to anyone in your people list. Each person can say Going, Maybe or Can't go. |
| Ledger | Anyone holding your ticket owes you an equal share of the order total, fees included. Balances net across all gigs and both directions. Couples can be grouped into a household and settled together. |
| Circle | Invite friends by link. Circle members see each other's shared bookings, appear as linked contacts, and see what they owe without being told. |
| Plan | One button puts the gig in Google Calendar, invites everyone going, and sets email reminders at T-14 (still going?) and T-7 (get ready). Directions, parking and an Open-Meteo forecast appear on the gig page in the last ten days. |
| Resell | Can't go turns a ticket spare. Your circle sees it first and can claim it at your price. Otherwise you get the right resale route for the provider (Ticketmaster resale, See fan-to-fan, Tixel, DICE waiting list, Twickets) plus face-value proof from the receipt. Twickets "sold" and "listed" emails update the tickets automatically. |
| Community | Every captured gig gets a public page, with pages for its venue and artists. Fans can press "I was there" (or "I'm going"). Pages show the count, never who. |

Changes such as postponements move the booking to the new date. A second email about the same order (a box office's "your tickets are ready", a forwarded copy, tickets you emailed to yourself) folds into the existing booking instead of creating a new one. When an email has no readable details, the app reads its ticket PDF. Emails it still can't place are listed on the To do page and in the scan log, each with three fixes: attach it to one of your gigs, make a new gig from it, or dismiss it. Gigs bought somewhere the app can't see can be added by hand with **Add a gig**.

## How it's built

- Next.js 16 (App Router, server actions), TypeScript, Tailwind 4
- Postgres via Drizzle ORM. Supabase in production; an embedded PGlite database in `./.data` locally, so you can run it with no database at all
- Signing in and connecting a mailbox are separate steps. "Sign in with Google" asks for name and email only and keeps no tokens; an email link works for any address. Once signed in, "Connect Gmail" on the Mailboxes page asks for `gmail.readonly` and `calendar.events.owned`. Both Google flows return to `/api/auth/callback`. Tokens are encrypted at rest with AES-GCM
- Claude (Haiku by default) for classification and extraction, using a forced tool call with a strict schema, a confidence score and a list of guessed fields. Low confidence or missing dates flag the booking for a human check
- Ticket files stay in the buyer's Gmail. The app stores a pointer and streams the file only to the buyer and people holding a ticket on that booking

```
src/
  app/            pages, API routes, server actions (actions.ts)
  components/     ticket stub, forms, scan button
  db/             schema.ts (Artist, Venue, Event, Attendance, Booking, Ticket, Allocation, Person, Circle, Ledger), connection
  lib/
    gmail.ts      search, fetch, HTML to text, attachments
    extract.ts    Claude classification and extraction
    persist.ts    bookings, duplicates, transfers, resale and change matching
    ledger.ts     who owes whom, balances
    catalogue.ts  public gig, venue and artist pages, opt-in attendance
    claims.ts     claiming, approving and editing venue and artist pages
    capture.ts    the scan loop
    calendar.ts   Google Calendar events and reminders
    place.ts      geocoding, maps links, weather, resale routes
scripts/          migrations, demo seed, end-to-end tests
drizzle/          SQL migrations
```

## Run it locally in two minutes (no Google needed)

```bash
npm install
npm run seed                      # demo gigs for Andy and John in ./.data
DEV_LOGIN=true APP_SECRET=dev npm run dev
```

Open http://localhost:3000 and use **Local test sign-in**. To see John's side, open a private window and go to http://localhost:3000/api/auth/dev?email=john@example.com.

Run the tests (covering capture, duplicates, circle linking, ledger, visibility, dropouts, resale, postponements, the public catalogue and a full scan with Gmail and Claude stubbed):

```bash
npm test
```

## Deploy for real users

Allow about 30 minutes. You need a Google account, a Supabase account, an Anthropic API key and a Vercel account.

### 1. Google Cloud

1. Create a project at https://console.cloud.google.com.
2. Under **APIs and services > Library**, enable **Gmail API** and **Google Calendar API**.
3. Open **Google Auth Platform** (formerly the OAuth consent screen):
   - **Branding**: app name "Ticket Bastard", your email as support and developer contact.
   - **Audience**: User type **External**, publishing status **Testing**. Add every tester as a **test user** (your Gmail and John's). Only test users can sign in.
   - **Data access**: add the scopes `.../auth/gmail.readonly` and `.../auth/calendar.events.owned`.
4. **Clients > Create client**: type **Web application**. Authorised redirect URIs:
   - `http://localhost:3000/api/auth/callback`
   - `https://YOUR-APP.vercel.app/api/auth/callback` (add once you know the Vercel URL)
5. Copy the client ID and secret.

Testing mode is fine for a few users and avoids Google's security assessment for Gmail access. Two things to know: Google shows an "unverified app" warning (click Continue), and refresh tokens expire after seven days, so each tester signs in again roughly weekly. The app tells you when that has happened.

### 2. Supabase

1. Create a project in the London region.
2. **Connect > Transaction pooler**: copy the connection string (port 6543) and put your database password in it.
3. Create the tables from your machine:

```bash
DATABASE_URL="postgres://..." npm run db:migrate
```

   In PowerShell, run `$env:DATABASE_URL = "postgres://..."`, then `npm run db:migrate`, then `Remove-Item Env:DATABASE_URL` so the production URL doesn't stay set in that terminal.

**Migrations.** Always change the database with `npm run db:migrate`, never by pasting SQL into the Supabase SQL Editor. Drizzle records each file it applies in `drizzle.__drizzle_migrations` and applies only files newer than the last one recorded, so mixing the two methods leaves it unable to tell what has run. When a PR includes a new file in `drizzle/`, run the migration from that PR's branch **before** merging, because merging deploys. New migrations should only add things, so the code still running in production keeps working in the meantime.

If a database was set up by pasting the files in, record what it already has before running the command for the first time: create `drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)` and insert one row per applied file, using that file's `when` value from `drizzle/meta/_journal.json` as `created_at`. Drizzle only compares `created_at`. The `hash` is the file's SHA-256 and is kept for the record.

**Row Level Security is on for every table, by design.** Supabase publishes a public Data API for the `public` schema; with RLS on and no policies, that API returns nothing. The app connects as the table owner, which bypasses RLS, so it is unaffected. Every table in `src/db/schema.ts` ends `.enableRLS()`, and `npm test` fails if a table is added without it. Supabase's **Security Advisor** should show no RLS warnings.

### 3. Vercel

1. Push this folder to a private GitHub repo and import it in Vercel.
2. Add environment variables (see `.env.example`):

| Variable | Value |
|---|---|
| `APP_URL` | the address people use, e.g. `https://YOUR-APP.vercel.app` or your own domain (see below) |
| `APP_SECRET` | output of `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from step 1 |
| `ANTHROPIC_API_KEY` | from console.anthropic.com |
| `DATABASE_URL` | from step 2 |
| `CRON_SECRET` | another random string |
| `ADMIN_EMAILS` | comma-separated emails of people who approve page claims |

3. Deploy, then add the production redirect URI to the Google client if you haven't.

**Using your own domain.** Every link and sign-in redirect the app builds comes from `APP_URL`. Sign-in also relies on cookies, which belong to one address. So pick one address and make everything else redirect to it:
1. In Vercel, under **Settings → Domains**, add the domain (e.g. `www.yourdomain.com`), set the bare domain to redirect to it, and set the `*.vercel.app` domain to redirect to it too.
2. Add `https://www.yourdomain.com/api/auth/callback` to the Google client's redirect URIs and, if Outlook is set up, `https://www.yourdomain.com/api/auth/microsoft/callback` to the Entra app. Keep the old ones until the switch is done.
3. Change `APP_URL` and redeploy. Anyone already signed in on the old address signs in once more.
4. Point the Postmark inbound webhook at the new address. Use the final address, not one that redirects.
4. `vercel.json` schedules a daily scan of every connected inbox at 07:00 UTC. Hobby plans allow daily crons; for more frequent checks, upgrade or use the "Check Gmail" button.

Each scan reads up to 60 candidate emails (`SCAN_MAX_MESSAGES`), oldest first, from the past year (`SCAN_LOOKBACK_DAYS`). A busy inbox takes a few presses of the button; the app says when there is more to go. Later scans only look at mail since the last one. If a scan times out, press the button again and it carries on where it stopped.

### 4. Invite John

Sign in, go to **Circle**, make an invite link and send it. He signs in with Google or an email link, joins, presses **Connect Gmail** (he must be a test user for that), then **Find my tickets in Gmail**.

### 5. Email sign-in and forwarding (optional, for people without Gmail)

People on iCloud, Outlook or anything else can sign in with a one-time email link and forward their ticket emails to a personal address, e.g. `tickets+k3x9ab2q@in.yourdomain`. Forwarded emails go through the same reading pipeline as Gmail. Their text and ticket files are kept in the database, because there's no mailbox to point back to.

1. **Domain.** Buy one and add it to Postmark as a **Sender Signature / Domain**. Add the DKIM and Return-Path DNS records it gives you. Postmark won't accept sign-ups from free email addresses such as Gmail, so sign up with an address on your domain. A free forwarding address (e.g. Cloudflare Email Routing) that delivers to your normal inbox is enough. New Postmark accounts can only send to their own domain until Postmark approves them, so request approval early.
2. **Postmark server.** Create a server. Copy the **Server API token** from its outbound stream.
3. **Inbound.** On the server's inbound stream:
   - Set the webhook URL to `https://postmark:SECRET@YOUR-APP/api/inbound`, where SECRET is a long random string of letters and numbers. YOUR-APP must be the exact address in `APP_URL`, not one that redirects.
   - Tick **Include raw email content** off and leave attachments on.
   - Set the inbound domain to `in.yourdomain` and add an MX record on `in.yourdomain` pointing at `inbound.postmarkapp.com`, priority 10.
   - Before the domain is ready, you can test with Postmark's own inbound address (`abc123@inbound.postmarkapp.com`). Plus-addressing works there too.
4. **Vercel env vars:**

| Variable | Value |
|---|---|
| `POSTMARK_SERVER_TOKEN` | the server token |
| `MAIL_FROM` | `Ticket Bastard <hello@yourdomain>` (must be on the verified domain) |
| `INBOUND_ADDRESS` | `tickets@in.yourdomain` (or the Postmark inbound address while testing) |
| `INBOUND_WEBHOOK_SECRET` | the SECRET from the webhook URL |

5. Run `npm run db:migrate` against Supabase, then redeploy. Until `POSTMARK_SERVER_TOKEN` is set, the "Email me a sign-in link" form on the home page fails in production.

How it behaves:
- Sign-in links work once, expire after 15 minutes, and are limited to five an hour per address. The link opens a confirm page, so mail scanners that prefetch links can't use it up.
- Forwarded mail is accepted from the account's own address (forwarded by hand) or from a known ticket seller (an automatic forwarding rule keeps the original sender). Anything else is dropped.
- Email-only users can capture, allocate, settle and resell. Calendar invites need a connected Gmail mailbox.
- The same email address is the same account, whichever way someone signs in.
- Forwarded email text is deleted once the email has been placed or dismissed. Emails waiting for a fix keep it for 30 days, then the daily cron clears it. Ticket files stay so people can still open them.

### 6. Outlook, Hotmail and Microsoft 365 (optional)

Signed-in users can connect a Microsoft mailbox as a second source of ticket emails. It is a mail connection only, never a way to sign in, because work-account addresses are set by the employer and don't prove who owns them.

1. In the [Microsoft Entra admin centre](https://entra.microsoft.com), go to **App registrations → New registration**. Choose **Accounts in any organizational directory and personal Microsoft accounts**, with a **Web** redirect URI of `https://YOUR-APP/api/auth/microsoft/callback` (add `http://localhost:3000/api/auth/microsoft/callback` for local testing).
2. Under **API permissions**, add Microsoft Graph delegated permissions `Mail.Read`, `User.Read` and `offline_access`. Nothing else.
3. Under **Certificates & secrets**, create a client secret.
4. Run `npm run db:migrate`, then set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` in Vercel and redeploy. Connecting only works when the user is on the address in `APP_URL`, because the sign-in check is stored in a cookie on that address. "Connect Outlook" appears on the Mailboxes page.
5. Start **publisher verification** early (Branding & properties, linked to a Microsoft Partner Network ID). Until it's done, people see an "unverified" warning, and many work tenants block unverified apps entirely.

The scan reads only emails that look like ticket orders (Graph `$search` on ticket sellers and ticket-sounding subjects), never sends, moves or deletes anything, and keeps its own watermark, so Gmail and Outlook can both be connected. Disconnecting deletes the stored tokens; bookings already found stay.

## Testing it with John: what to watch

The point of the prototype is to learn whether the problem is worth solving, so measure rather than admire:

- **Capture accuracy**: of the real bookings in each inbox, how many arrive correct without editing? Count "Check details" flags and manual fixes.
- **Unplaced emails**: what lands in "Emails we couldn't place", and why.
- **Return use**: do you both open it between gigs without prompting, after the third gig?
- **Money**: does the ledger match what you actually think you owe each other?
- **Spares**: does a dropout get claimed or sold faster than before?

## Privacy and trust

- Gmail access is read-only. The app never sends email. Calendar access creates and updates events you ask for.
- Only emails matching ticket-like senders or subjects are fetched. Their text is sent to the Anthropic API for extraction; nothing else from the inbox leaves Google.
- When an email's text has no event date (typically tickets you emailed to yourself), up to two of its ticket PDFs, each under 5 MB, are also sent to the Anthropic API so the tickets can be read. Ticket PDFs include names and barcodes. The PDFs are not stored by the app.
- The database holds booking details and encrypted Google tokens, not email bodies or ticket files.
- Make sure every tester knows this before they connect their inbox.

## Public gig pages

`/gigs/[id]`, `/venues/[id]` and `/artists/[id]` need no sign-in. They are built from the Artist, Venue and Event records that ticket capture already creates, so the catalogue grows as people use the ledger.

| Rule | How it works |
|---|---|
| What is public | Gig title, date, doors, venue, artists, and a count of fans who chose to say they were there |
| What is never public | Who bought, who holds a ticket, prices, order references, and who pressed the button |
| Opt-in | Holding a ticket adds nothing to the count. A fan is counted only after pressing "I was there" or "I'm going", and can remove themselves |
| Listing | A gig is listed while at least one booking for it is shared. "Hide from circle" on every booking takes the page down |
| Search engines | Pages are marked noindex for now |

## Claimable venue and artist pages

Venues and artists can take over their public page.

| Step | What happens |
|---|---|
| Claim | A signed-in user opens a venue or artist page, chooses **Claim this page**, and gives their role and a way to check it |
| Check | An admin reviews it at `/claims` and approves or rejects, with an optional note. Admins are the emails in `ADMIN_EMAILS` |
| Manage | An approved claimant edits the page at `/claims`: description, website, and capacity for venues |
| Public page | Shows a Verified badge and the profile. It never shows who the managers are |
| Revoke | An admin can revoke at any time. The badge and profile come off the page and the edit rights go |

Checking is done by a person. Nothing is verified automatically. Set `ADMIN_EMAILS` in Vercel before anyone claims a page, or claims will sit unreviewed.

## Known limits

- Tickets locked inside provider apps (Ticketmaster SafeTix, DICE, AXS) can't be downloaded; the app links to the provider instead.
- One circle per person.
- Resale elsewhere is a hand-off with deep links, not automated listing.
- Weather and geocoding use free public services (Open-Meteo, OpenStreetMap Nominatim) and may be slow or rate limited.
- When a resale sale arrives and every ticket is in use, the app takes the highest-numbered ticket and asks the buyer to check.

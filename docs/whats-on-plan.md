# What's on: Cardiff and Bristol (plan)

Status: **built and in production** (PRs 41–47, migrations `0015`–`0017`, merged 7 December 2026). Launch waits on Cardiff venues agreeing to be listed; see [What's left](#whats-left). Research checked on 7 December 2026 by Gav (venues and sellers) and Fox (layout), plus a direct check of venue sites. Anything marked *unconfirmed* needs checking before we rely on it.

## The problem

There is no single list of gigs for a city. Listings are split between venue websites, promoters and a handful of ticket sellers, and in Cardiff and Bristol they usually belong to the **promoter, not the venue**: Clwb Ifor Bach's See Tickets shop sells Tramshed shows, and Paradise Garden promotes at The Gate. Small rooms often have no ticket link at all, and the big rooms sit behind Ticketmaster.

So we don't try to be definitive. We build the list venue by venue and say honestly how much it covers ("Listings from 23 venues").

## Where listings come from

In order of how much we lean on them:

1. **Venues that agree to be listed.** Read their listings page (Claude extraction, the same approach as `src/lib/extract.ts`), or a feed if they have one. Offer free listings in return. This is also the start of the B2B relationship.
2. **Claimed venue profiles.** A venue that has claimed its page adds or corrects its own gigs. The long-term answer.
3. **Fans' tickets.** Every parsed ticket already creates an `events` row. It fills gaps (sold-out and one-off shows) without exposing who bought it.
4. **Ticketmaster Discovery API**, for the arenas and academies only, and only with written permission (see below). Not in the first slice.

Ask venues before reading their sites. A scrape nobody asked for looks like extraction; free listings for venues that agree look like support.

### What venue sites offer (checked 7 Dec 2026)

None of the 14 listing pages checked carries schema.org `Event` data in the page (the JSON-LD present is SEO page data only).

| Venue | Platform | Machine-readable route |
|---|---|---|
| DEPOT (Cardiff) | WordPress, The Events Calendar | **Events REST API** (`/wp-json/tribe/events/v1/events`), and the plugin's iCal export |
| Fuel, Tramshed (Cardiff); Exchange (Bristol) | WordPress | RSS at `/feed/`; may be news rather than gigs, *unconfirmed* |
| Clwb Ifor Bach, Thekla, The Fleece, Lakota | WordPress | None found; read the page |
| The Croft, The Thunderbolt (Bristol) | Squarespace | None found (`?format=ical` returns HTML); read the page |
| Utilita Arena, The Louisiana, Trinity, Bristol Beacon | Other | None found; Trinity has an RSS feed listed at 3ca.org.uk, format *unconfirmed* |

Realistically, Claude reading the listings page is the main route for most venues.

### Ticket seller APIs

None gives a small company commercial, city-wide, grassroots data without a deal.

| Seller | Position |
|---|---|
| Ticketmaster Discovery | Free key, 5,000 calls a day. Terms bar deriving revenue "from the use or provision of the Ticketmaster API"; exceptions not found. Get written OK before charging anyone. Big rooms only |
| Skiddle | Beta, non-commercial use only without written approval (dev@skiddle.com) |
| DICE | No public listings API; partner API covers a partner's own events only |
| See Tickets | No public docs; possible private affiliate API, *unconfirmed* |
| Songkick | Paid licence plus partnership |
| Bandsintown | Artist lookup only, no city search; good for artist pages, not listings |
| Eventbrite | Location search shut down December 2019 |
| Tixr, Fatsoma, WeGotTickets, Universe, Gigantic, Ents24 | Not checked |

### Partners to approach rather than scrape

- **Headfirst Bristol:** Bristol's main gig guide, now selling tickets too (Exchange sells through it). Takes event submissions; no public feed.
- **Cardiff Council / Cardiff Music Board:** runs the Grassroots Venues Fund (£250k+ to 20 venues). A source for a definition of "grassroots" and a possible venue fund partner.
- **Music Venue Trust:** route to grassroots venues; owns The Croft through Own Our Venues.
- **Bristol Nights** (council night-time programme) and **Grassroots Rising** (promoters' collective).
- Minty's Gig Guide (Cardiff): its domain no longer resolves, so treat it as lapsed. Bristol247 roundups, Visit Cardiff and Visit Bristol: worth knowing, *unconfirmed* whether still running.

## Principles that apply

- Order is always by date. Never by who pays, who has an affiliate scheme or who partners with us.
- Every ticket link shown the same way. Prefer the venue's own seller where it has one (Clwb and DEPOT have their own See Tickets shops, Trinity and Beacon their own box offices); sending fans elsewhere takes money off the room.
- No fee of our own on top. No embedded seller widgets (third-party scripts).
- Club nights left out by default (Lakota, Thekla, Clwb and Tramshed mix them in).
- Closed venues shown as history, not as an empty "no upcoming gigs" page.

## Data model and import (Bob, 7 December 2026)

One additive migration (`0015`). No parallel gig table.

- **`venues.area`:** slug of the What's on area ("cardiff"). Generic, so it works for cinemas and grounds later.
- **`events`:** `status` (scheduled, cancelled, postponed; set only by a listing source or later the venue's manager, never by a fan's email or by absence), `sold_out`, `moved_from`, `unconfirmed_since`.
- **`listing_sources`:** one per venue and kind (`tribe_api`, `page`, later `manual` for claimed venues). Holds the URL, when and how permission was given (no contact names), enabled, content hash, ETag, last attempt and success, last gig count, error kind and failure count. The importer skips any source without permission.
- **`event_sources`:** one gig as one source lists it: external ID, listed title and date, ticket URL, promoter, the source's status, first and last seen.
- **`listing_runs`:** counts only, like `scan_runs`, shown on `/admin`.

**Matching.** Pull "find or create an event" out of `upsertEvent` (`src/lib/persist.ts`) so tickets and listings share it. A listed gig matches by source and external ID first (a changed date means it moved), then by date plus venue plus title or headliner (0.9 or better). A tie creates nothing and is counted as ambiguous. No general merge tool until a real duplicate needs one.

**Import.** Its own cron, `/api/cron/listings` at 06:00 UTC, an hour before the mailbox scan, with a 300-second budget. Oldest-read venue first, one polite request per venue a day (robots.txt, our own user agent, ETag, 15-second timeout, 2 MB cap, same-host redirects only). The readable text is hashed; unchanged means no Claude call. Claude (Haiku, forced tool) extracts gigs with a category, and anything not a gig or outside today to 18 months is dropped. DEPOT is read from its Events Calendar API filtered to "Live Music", with no Claude call. After a good read, gigs no longer listed by any source become "Not confirmed". **Broken-page guard:** a read with no gigs, or under a third of the last count (when that was 5 or more), is a failure and marks nothing. The runner refuses to run on preview deployments (`VERCEL_ENV`), and `/admin` gets a dry run to vet a venue before enabling it. Raw HTML is never stored.

**Two blockers found in today's code.**
- `listed()` in `src/lib/catalogue.ts` makes a gig public only when a booking for it is shared, so a listed gig would have no gig page. It becomes: a shared booking, or an `event_sources` row from an enabled source.
- `src/app/(public)/layout.tsx` reads the session, so every public page is rendered per request. Cache the listing data instead (`unstable_cache`, tag `whats-on`, one hour, `revalidateTag("whats-on", "max")` after a run) and add the friends line per request outside the cached function. Friend data then can't reach the shared cache. Don't turn on `cacheComponents` for one page.

**Friends line.** Same rules as `visibleBookings` (`src/lib/queries.ts`): tickets allocated as going, never `attendances`, which fans pressed for an anonymous count.

**Ticket-only gigs** appear only at a listed venue, in the window, with a shared booking of kind `purchase` from a recognised public seller (`PROVIDERS` in `src/lib/text.ts`). This is what keeps a private party off the list.

**Before seeding:** check production, read-only, for duplicate rows of the listed venues (for example "Clwb Ifor Bach, Cardiff" and "Clwb Ifor Bach"), and fold them together in a reviewed data migration.

**Cost:** under $1 a month in Claude calls; about 20–40p with unchanged pages skipped.

**Hosting:** on Vercel Pro since 7 December 2026, so commercial use is covered.

### Build order (PRs), all merged

1. **Schema and matcher** (PR 41). Migration `0015`, `findOrCreateEvent`, a pure `matchListing` with tests. No change in behaviour. Run `0015` from the branch before merging.
2. **Importer** (PR 42). Runner, DEPOT reader, page extraction, polite fetch, run rows, cron route and `vercel.json`, preview guard, dry run and enable on `/admin`. No sources yet, so the cron does nothing. Tests with Claude stubbed: unchanged page skips Claude, missing gig becomes "Not confirmed", empty read marks nothing, a move sets `moved_from`, ticket and listing match both ways.
3. **Data** (PR 43). `area = 'cardiff'` on the venues and all nine sources, with no permission recorded: an admin records each venue's agreement on `/admin`. Also folded "Tramshed Cardiff" into "Tramshed" and stopped tickets storing a room twice.
4. **The page** (PR 44). `/whats-on/[area]`, the cached listing, coverage and friends layer, the `listed()` change, and a limit on the venue page's gig list (upcoming plus the last 12 months). Joins the nav with the nav PR. Tests: signed-out output has no friend names; ticket-only gigs at unlisted venues, or from unknown sellers, don't appear.
5. **Claimed venues add their own gigs** (PR 47). The `manual` source kind, the `event_edits` audit table, and add, change and cancel on the venue's page for its managers.

Alongside: the public gig page redesign (PR 45) and the four-tab nav (PR 46).

## Page layout (Fox)

The one question: **"What's on near me, and is anyone I know going?"** Signed out, only the first half.

```
WHAT'S ON
[ Cardiff | Bristol | Both ]           real URLs: /whats-on/cardiff etc.
Listings from 23 venues. Missing one?

TONIGHT                                sticky day heading
7pm   Headliner                    ▌
      Tramshed, Cardiff                city only on "Both"
      with Support A                   muted
      Sam and Jo are going             signed in only
8pm   Headliner
      Thekla, Bristol · Sold out
7:30  ~~Headliner~~
      Clwb Ifor Bach · Cancelled
TOMORROW
...
[ Show the next four weeks ]           a link, works without JavaScript
```

- One list by date, grouped by day. Empty days left out. Four weeks at a time, no infinite scroll.
- Rows built on the existing `GigLine` row (`src/components/next-gig.tsx`). A friends line in bold when it applies ("You're going", "Sam and Jo are going"); it never moves a gig up the list.
- Area remembered in a first-party cookie; never asks for location; "Both" for a first visit.
- No images, prices, "N going" counts, filters, map or featured slots.
- **Sold out:** label only, row not dimmed. **Cancelled:** struck through, stays on its date; if you hold a ticket, an amber "You had tickets. Check your refund". **Moved:** shown on the new date, "Moved from Fri 5 Dec".
- **Coverage:** "Listings from 22 of 23 venues. Clwb Ifor Bach's are out of date." when a feed is stale.
- **Empty:** "Nothing listed in Cardiff for the next four weeks. See Bristol".
- **Tapping a gig** opens our gig page, where every seller is listed alphabetically with the same weight. Picking one seller to send people to would be the placement we've promised not to sell.
- **Privacy:** the signed-in page contains friends' names, so it's rendered per user and never shared from a cache. The signed-out page can be cached. Friends come from the same circle rules as the gig page.
- **Later:** a grassroots mark after the venue name; follows in the friends-line slot; genre as one "Filter" link when there's enough data.

## Decided (Andy, 7 December 2026)

- **Ticket stubs only for gigs you hold.** Listings use plain `GigLine` rows with the flyer marker. A listing is a poster on a wall, not a ticket yet. This narrows `goal.md`'s "a gig is always shown as a ticket".
- **Nav becomes Gigs, What's on, Money, People.** Been folds into Gigs as past gigs. What's on lands with, or after, this nav change, never as a seventh tab.

## Decided: Sarah's recommendation (Andy, 7 December 2026)

What's on is the friends product pointed forward in time, not an open gig guide. Headfirst Bristol shows what an open guide takes (promoter submissions, moderation, its own ticketing, years of trust); that is a listings business, and not ours.

- **Cardiff first, venue-led.** About 10 grassroots venues that agree to be listed. Bristol waits until we've spoken to Headfirst.
- **Only claimed venues add gigs.** A manager of a claimed venue can add, correct or cancel that venue's own gigs, through the existing `claims` flow. They go live at once, because a person already checked the claim. No open "Add a gig" form, no promoter object (`event_sources.promoter` as text is enough).
- **Gigs from fans' tickets** fill gaps only at known public venues, never private or one-off events, and never with counts. This is a deliberate, narrow exception to "nothing public is derived from bookings or tickets" (`src/db/schema.ts`, `attendances`).
- **A gig that drops out of every source** shows "Not confirmed". It is never cancelled automatically.
- **Stale after 3 days** without a successful read.
- **Not in slice 1:** Ticketmaster and Skiddle (terms), affiliate links (no, for now), ticketing, paid demand insight, other cities, follows, genre filters.
- **Business model:** listing is free forever, with no featured slots. Promoters pay for nothing until Cardiff fans actually use What's on. Later paid tools add information and never placement (our listings on a venue's own site, a bulk feed). Demand counts for venues are parked until there's a minimum count, a line on the privacy page and a decision, because a count at a 100-cap room can point to a person.
- **Headfirst:** Gav approaches them before Bristol launches. The pitch: we send Bristol fans to their tickets, and we're the friends layer, not a rival guide. Never scrape them.

## Order

1. ~~The public gig page redesign.~~ Done (PR 45).
2. ~~The nav change and What's on, Cardiff.~~ Done (PRs 44 and 46).
3. ~~Claimed venues add, correct and cancel their own gigs.~~ Done (PR 47).
4. An open "Add a gig" only if step 3 shows venues we can't read asking to be listed.

## First slice: acceptance

- `/whats-on/cardiff`: one list by date, four weeks at a time, with the coverage line ("Listings from N venues") and a stale warning after 3 days.
- Cancelled gigs struck through; "You had tickets" shown only to holders.
- Signed-in pages rendered per user and never served from a shared cache; signed-out pages cacheable, with no friend data.
- Friends line follows the same circle rules as the gig page.
- The import cron writes a counts-only run row like `scan_runs`, shown on `/admin`, and skips Claude when a page's hash hasn't changed.
- A claimed venue manager can add, edit or cancel only their own venue's gigs, and each change records who made it.
- Remember preview deployments share production's database: a test import from a branch preview writes live listings.

## How we'll know it worked

All counts from our own tables. Andy sets the targets before launch.

- **Coverage:** at least 80% of a manual count of Cardiff gigs at the listed venues, over two weeks.
- **The real test:** bookings whose event was listed before the purchase date.
- **Interest:** "I'm going" presses on gigs that came from a listing.
- **Venue pull:** Cardiff venues asking to be listed or claiming their page.
- **People:** talk to 6–8 Cardiff fans and 3 venues.
- **Kill test:** if after 8 weeks listings lead to almost no tickets, What's on stays a page and we stop expanding it.

## What's left

**To launch (not code):**
- Ask the venues. Gav's first three: Clwb Ifor Bach, Fuel, The Gate. Then record each yes on `/admin` ("Agreed by email" and so on); it's read at the next 06:00 run. Check a page first with "Try a venue" if in doubt.
- The Globe and Porter's: they claim their venue page, an admin approves at `/claims`, and they add gigs themselves.
- Set the targets for [How we'll know it worked](#how-well-know-it-worked) before the first venue goes live.
- Gav makes the Headfirst approach before Bristol.

**Built differently from the design, or left out:**
- Day headings on What's on don't stick while scrolling: on phones the nav strip already sticks to the top.
- No "Both" area view and no remembered area: there's one area so far. The switch appears once a second area has listed venues.
- No Undo after a manager adds a gig (it would mean deleting it); a gig added by mistake can be cancelled.
- Managers change only gigs they added; gigs read from their website are changed on the website.

**Known gaps:**
- If a venue's website still lists a gig its manager cancelled here, the manager's cancellation wins, but the two disagree until the website is updated.
- Coverage counts a venue's manual source as "listed", so a venue that only adds gigs by hand is never shown as out of date.

## Slice 1 venues: Cardiff (Gav, checked 7 December 2026)

Cardiff's small rooms run mostly on Instagram and promoters hiring the room, so fewer have a readable listings page than we assumed. Eight of the ten can be read; two can only come in by claiming their page and adding gigs (build step 5). The coverage line will honestly say about 8 at launch.

| # | Venue | How we read it | Notes for the importer |
|---|---|---|---|
| 1 | Clwb Ifor Bach | clwb.net/whats-on/, text, one page (83 listings to Sep 2027) | Club nights mixed in, unlabelled (spot by name, 18+, Fatsoma link). Clwb promotes elsewhere: use each row's own venue, not Clwb |
| 2 | Fuel Rock Club | fuelrockclub.co.uk/events/, text, ~6 weeks ahead | "Load more" is JavaScript: page 1 only. Comedy, markets and screenings mixed in. Tickets are Fuel's own pages |
| 3 | The Gate | thegate.org.uk/whats-on, text, to 2028 | Not in date order: sort it ourselves. Strip tracking from Gigantic links. Some comedy. "SOLD OUT" in the text |
| 4 | Acapela Studio | acapela.co.uk/whats-on/, text, paginated | In Pentyrch, on the city edge. Many "SOLD OUT"s. Own ticket pages |
| 5 | DEPOT | Events Calendar API, filter "Live Music" | No Claude needed. Bingo, screenings, boxing and club nights mixed in otherwise |
| 6 | Tramshed | tramshedcardiff.com/livemusic/ (not /events/) | Blocks duplicated; "Load more" is JavaScript, so check its network call. Tixr links |
| 7 | Cardiff SU (Great Hall, Y Plas) | cardiffstudents.com/whatson/live-music/, text | Each row names its room: two venues |
| 8 | Chapter | chapter.cymru/whats-on/events | Few gigs, no music category. **chapter.org now redirects to an unrelated US site: never store it** |
| 9 | The Globe | Claim only: no working website | ~40 shows listed elsewhere into 2027, worth chasing |
| 10 | Porter's | Claim only, if open: site's certificate is broken | On the council's grassroots fund list. Ring rather than email |

Reserves (both claim only): The Canopi, Paradise Garden. Left out: Tiny Rebel (JavaScript page, promoter tickets), Bootlegger (mostly a bar), CULTVR (immersive, stale).

**Approach first:** Clwb Ifor Bach (the centre of the scene, and a yes covers the rooms it promotes at), Fuel (its own ticket pages, so we send fans straight to the room), The Gate (community charity, lists far ahead, a different part of town). Contacts are on the venues' own sites; keep them out of the repo.

**What the venues will want:** that we read the page they already keep, never asking them to type gigs in twice. The mid-size rooms will mind if a bingo night shows as a gig.

## Venue map

Capacities marked ~ are estimates. "Checked" means the listings page was fetched on 7 December 2026.

### Cardiff

| Venue | Cap. | Tier | Listings | Main seller(s) | Notes |
|---|---|---|---|---|---|
| Clwb Ifor Bach | ~350 | grassroots | clwb.net/whats-on/ (checked) | Own See Tickets shop; Fatsoma for club nights; DICE | Expansion into 9 Womanby St approved April 2026, funding unconfirmed. Promotes at other venues |
| Fuel Rock Club | ~150 | grassroots | fuelrockclub.co.uk/events/ (checked) | Own pages; Universe, WeGotTickets | Council grant |
| Porter's | ~150 | grassroots | porterscardiff.com (broken certificate) | not checked | Moved after a refit (address reported both as Charles St and Barrack Lane); reopening unconfirmed |
| Paradise Garden | 100 | grassroots | none: domain lapsed | WeGotTickets, Skiddle, Ticket247 | **At risk**: crowdfunder July 2026, outcome unknown |
| The Globe | ~350 | grassroots/mid | none: no working website | See Tickets, TicketWeb, Skiddle, WeGotTickets, Tixr | Shows listed into Feb 2027 |
| Tiny Rebel, Bootlegger, The Canopi, Acapela, CULTVR | small | grassroots | not checked | not checked | On council grant or Visit Cardiff lists |
| Chapter Arts Centre | ~200 | grassroots/arts | chapter.cymru (chapter.org now redirects elsewhere) | Own box office (Ticketsolve) | Council grant |
| The Gate | ~350 | grassroots/arts | thegate.org.uk/whats-on (checked) | Own Gigantic shop; Skiddle for promoter shows | |
| Tramshed | 1,000 | mid | tramshedcardiff.com/events/ (checked) | Tixr mostly, Skiddle; promoters use See, DICE, Ticketmaster | |
| DEPOT | ~2,000 | mid | depotcardiff.com/events/ (checked) | Own See Tickets shop; Ticketmaster | Events REST API |
| Great Hall / Y Plas (SU) | ~1,500 / ~600 | mid | cardiffstudents.com, URL unconfirmed | not checked | |
| Utilita Arena | ~7,500 | large | utilitaarenacardiff.co.uk/whats-on (checked) | Ticketmaster (likely) | |
| Wales Millennium Centre | ~1,900 | large | wmc.org.uk | Own box office | Mostly theatre |
| St David's Hall | ~2,000 | large | — | — | **Closed** since 2023; AMG took it over Sep 2025; reopening reported for 2027 |
| Principality Stadium, Cardiff Castle, Blackweir | 10k+ | large | — | Ticketmaster / promoter | Seasonal |

Closed (history only): The Moon (closed again end Oct 2025), Gwdihŵ, Buffalo, 10 Feet Tall, Four Bars, Undertone, Barfly.

### Bristol

| Venue | Cap. | Tier | Listings | Main seller(s) | Notes |
|---|---|---|---|---|---|
| The Louisiana | 140 | grassroots | thelouisiana.net (checked) | Own pages | |
| Thekla | ~400 | grassroots | theklabristol.co.uk/live (checked) | DHP; alttickets (likely) | Club nights at /club/ |
| The Fleece | 400–450 | grassroots | thefleece.co.uk/whats-on/ (checked) | not visible | |
| Exchange | 250 + 100 | grassroots | exchangebristol.com/whats-on/ (checked) | Headfirst Bristol | Community-owned |
| The Croft | ~200 | grassroots | thecroftbristol.co.uk/whats-on (checked) | not visible | Bought through MVT's Own Our Venues, reopened Sep 2025 |
| The Thunderbolt | 150 | grassroots | thethunderbolt.net (checked) | Own site | |
| Strange Brew | ~250 | grassroots | URL unconfirmed | not checked | |
| Rough Trade Bristol | ~200 | grassroots | roughtrade.com (blocked) | not checked | |
| Trinity Centre | ~400–600 | grassroots/mid | trinitybristol.org.uk/whats-on (checked) | Own box office | RSS listed, format unconfirmed |
| The Canteen, Old Duke, Jam Jar, Zed Alley, Clock Factory, Loco Klub | small | grassroots | not checked | not checked | |
| Old England, Gryphon, Mother's Ruin, Golden Lion | small | grassroots pubs | not checked | not checked | From general knowledge |
| Lakota | ~1,000 | grassroots/mid | lakota.co.uk/events/ (checked) | DICE | Mostly club nights |
| Fiddlers | ~500 | grassroots | — | — | **Uncertain**: auctioned June 2026, outcome unknown |
| St George's | 580 seated | mid | not checked | Own box office | |
| Motion | ~1,500 | mid | not checked | not checked | Moved to Victoria Ave, opened Oct 2025 |
| Marble Factory, SWX, Electric Bristol | ~900–1,500 | mid | not checked | not checked | |
| O2 Academy | 1,600 + 500 | mid/large | not checked | Ticketmaster (likely) | |
| Anson Rooms (SU) | ~900 | mid | not checked | not checked | |
| Prospect Building | up to 3,000 | large | not checked | not checked | |
| Bristol Beacon | 2,124 | large | bristolbeacon.org/whats-on/ (checked) | Own box office | |
| Ashton Gate | stadium | large | — | Ticketmaster / promoter | Occasional |
| Bristol arena (Aviva Arena) | ~19–20k | large | — | — | Not open; reported for 2028 |

Closed (history only): The Underground (closed 1 Jan 2026), Club395, Hy-Brasil, Bierkeller. Coming: Lil Nashville, All Saints St, no date.

## Still to confirm

- Whether the WordPress RSS feeds carry gigs.
- Fiddlers auction result; whether Paradise Garden survived.
- Current URLs for The Globe, The Gate, Strange Brew and SWX.
- Capacities marked ~.
- Ticketmaster's commercial exceptions; See Tickets' affiliate API.

import { GRACE_DAYS } from "@/lib/account-deletion";
import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { Wordmark } from "@/components/wordmark";

export const metadata: Metadata = { title: `Privacy policy · ${BRAND}` };

const CONTACT = "hello@ticket-bastard.com";
const UPDATED = "7 December 2026";

/**
 * The privacy policy Google's OAuth verification asks for. It must describe what the code actually does:
 * when a feature changes what we collect, keep, or share, update this page in the same PR.
 */
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-8">
      <header>
        <Link href="/">
          <Wordmark />
        </Link>
      </header>

      <article className="mt-10 space-y-8">
        <div>
          <h1 className="text-5xl sm:text-6xl">Privacy policy</h1>
          <p className="mt-3 text-muted">Last updated {UPDATED}</p>
        </div>

        <Section title="The short version">
          <ul>
            <li>We read ticket emails to work out which gigs you&apos;ve booked. Nothing else in your inbox.</li>
            <li>Mailbox access is read-only. We never send, move or delete your email.</li>
            <li>No adverts and no tracking. We count page views and measure page speed in total, without cookies. We don&apos;t sell or share your data.</li>
            <li>Nothing about you appears on a public page unless you choose it.</li>
            <li>
              You can disconnect a mailbox at any time, and delete your account and everything in it from the Account page. If you
              can&apos;t sign in, email{" "}
              <a className="link" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              .
            </li>
          </ul>
        </Section>

        <Section title="Who we are">
          <p>
            {BRAND} is a UK service that helps groups of friends keep track of the gigs they go to together: who bought the tickets, who&apos;s
            going, and who still owes money. It runs at ticket-bastard.com. Questions about this policy or your data go to{" "}
            <a className="link" href={`mailto:${CONTACT}`}>
              {CONTACT}
            </a>
            .
          </p>
        </Section>

        <Section title="What we collect and why">
          <h3>Your account</h3>
          <p>
            Your name, email address and, if you sign in with Google, your profile picture. Signing in with Google shares only these and
            keeps no access to your Google account. If you sign in with an email link, we keep a scrambled copy of the link until it expires.
          </p>

          <h3>Your mailbox, if you connect one</h3>
          <p>
            You can connect Gmail or Outlook so we can find your ticket emails. This is separate from signing in and entirely optional: you can
            forward ticket emails to your own {BRAND} address instead.
          </p>
          <ul>
            <li>
              <strong>What we search for:</strong> emails that look like ticket orders, transfers, resales or changes to a gig, found by sender
              (ticket sites and venues) and subject. We don&apos;t read the rest of your inbox.
            </li>
            <li>
              <strong>What we keep:</strong> the ticket details we pull out (gig, venue, date, number of tickets, prices and fees, order
              reference, ticket type), the email&apos;s ID so we don&apos;t read it twice, and its subject line and what we did with it, which
              you can see in your Scan log. Where an email has ticket files attached, we keep a pointer to the file in your mailbox, not a
              copy, and fetch it only when you open it.
            </li>
            <li>
              <strong>What we don&apos;t keep:</strong> the body of your emails. We read it, take out the ticket details, and discard it.
            </li>
            <li>
              <strong>Access tokens</strong> that let us read your mailbox are encrypted before they&apos;re stored. Disconnecting a mailbox
              deletes them and, for Gmail, tells Google to revoke our access. Gigs already found stay in your account.
            </li>
          </ul>

          <h3>Your calendar, if you allow it</h3>
          <p>
            When you connect Gmail, Google also asks whether we may manage calendar events. It&apos;s optional. If you allow it, we add a gig
            to your Google Calendar only when you press the button to do so, and invite the people you&apos;ve said are going, using the email
            addresses you gave us for them. We don&apos;t read your other calendar events.
          </p>

          <h3>Emails you forward to us</h3>
          <p>
            Each account gets a private forwarding address. We accept forwarded emails only from your own address or from known ticket sellers.
            We keep the text of a forwarded email only until its tickets are placed, or for 30 days if it needs your help, then delete it.
            Ticket files attached to it are kept so you can open them later.
          </p>

          <h3>The people you go with</h3>
          <p>
            Names, and optionally email addresses and phone numbers, of friends you assign tickets to, so we can track who&apos;s going and who
            owes what. Only you and the members of your circle see them.
          </p>

          <h3>Your circle</h3>
          <p>
            When you join a circle, its members can see the bookings you share with them, the tickets assigned to them, and what they owe or
            are owed. You can stop sharing any booking.
          </p>

          <h3>Public gig, venue and artist pages</h3>
          <p>
            These are built from gig details (artist, venue, date), never from who bought tickets. They show how many fans pressed &ldquo;I was
            there&rdquo; or &ldquo;I&apos;m going&rdquo;, never who. If you ask to manage a venue or artist page, we keep your request and the
            evidence you give us.
          </p>
        </Section>

        <Section title="How we use Google user data">
          <p>
            We use Gmail data (read-only access, <code>gmail.readonly</code>) only to find your ticket emails and turn them into bookings you
            can see and manage in {BRAND}. We use Google Calendar access (<code>calendar.events.owned</code>) only to add gigs you choose to your
            calendar and invite the people going.
          </p>
          <ul>
            <li>We don&apos;t use Google user data for advertising, and we don&apos;t sell it.</li>
            <li>
              We don&apos;t transfer it to anyone except to provide the features above: the text of a candidate ticket email is sent to our
              AI provider (below) to pull out the ticket details.
            </li>
            <li>
              No person at {BRAND} reads your email, unless you ask us to (for example to help with an email we couldn&apos;t read), or where
              needed for security or to comply with the law.
            </li>
            <li>We don&apos;t use it to train AI models, and our AI provider doesn&apos;t use it to train theirs.</li>
          </ul>
          <p>
            {BRAND}&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
            <a className="link" href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
        </Section>

        <Section title="Who else handles your data">
          <p>We use a small number of providers to run the service. Each gets only what it needs.</p>
          <ul>
            <li>
              <strong>Anthropic</strong> (Claude): reads the text, and sometimes the attached ticket files, of emails that look like ticket
              orders, and returns the ticket details. Under its commercial terms it doesn&apos;t use this data to train its models.
            </li>
            <li>
              <strong>Supabase</strong>: hosts our database.
            </li>
            <li>
              <strong>Vercel</strong>: hosts the app, and counts page views and page speed for us without cookies or identifying you.
            </li>
            <li>
              <strong>Postmark</strong>: sends sign-in links and receives emails you forward to us.
            </li>
            <li>
              <strong>Cloudflare</strong>: runs our domain&apos;s DNS and our contact email address.
            </li>
            <li>
              <strong>Google and Microsoft</strong>: only when you connect your mailbox or calendar, to read ticket emails and add calendar
              events as described above.
            </li>
          </ul>
          <p>
            To show directions and the weather for a gig, we look up the venue&apos;s location with OpenStreetMap and the forecast with
            Open-Meteo. Only the venue and date are sent, nothing about you.
          </p>
        </Section>

        <Section title="Cookies">
          <p>
            We use one cookie to keep you signed in, and short-lived ones while you connect a mailbox. No advertising, tracking or analytics
            cookies.
          </p>
        </Section>

        <Section title="How long we keep it">
          <p>
            We keep your account and bookings until you delete them. Disconnecting a mailbox deletes its access tokens straight away.
            Forwarded email text is deleted as described above.
          </p>
          <p>
            When you delete your account from the Account page, we sign you out everywhere, disconnect your mailboxes, and remove forwarded
            email and your &ldquo;I was there&rdquo; marks straight away. The rest is deleted {GRACE_DAYS} days later; sign in before then and you
            can keep it. Friends who hold tickets in your bookings keep those tickets and their record of what was owed, and you stay in their
            list of people as a name without your email address. Disconnecting Outlook deletes our tokens but doesn&apos;t remove the permission
            in your Microsoft account, and gigs we added to your Google Calendar stay there.
          </p>
        </Section>

        <Section title="Your rights">
          <p>
            Under UK data protection law you can ask for a copy of your data, ask us to correct it, or ask us to delete it. Email{" "}
            <a className="link" href={`mailto:${CONTACT}`}>
              {CONTACT}
            </a>{" "}
            from the address on your account and we&apos;ll do it within 30 days. You can also complain to the Information Commissioner&apos;s
            Office (ico.org.uk).
          </p>
          <p>
            You can remove our access yourself at any time: disconnect your mailbox on the Mailboxes page, or remove {BRAND} from your Google
            account at{" "}
            <a className="link" href="https://myaccount.google.com/permissions">
              myaccount.google.com/permissions
            </a>{" "}
            or your Microsoft account at{" "}
            <a className="link" href="https://account.live.com/consent/Manage">
              account.live.com/consent/Manage
            </a>
            .
          </p>
        </Section>

        <Section title="Changes">
          <p>If we change what we collect or how we use it, we&apos;ll update this page and its date, and tell you in the app first.</p>
        </Section>
      </article>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 leading-relaxed [&_h3]:mt-5 [&_h3]:font-bold [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">
      <h2 className="text-3xl">{title}</h2>
      {children}
    </section>
  );
}

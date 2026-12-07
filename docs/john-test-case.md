# John test case: Outlook / Hotmail

Goal: John signs in, connects his Hotmail mailbox, and his ticket emails turn into gigs.

Set up on 25 Nov 2026: Entra app registered (personal and work accounts), Graph permissions `Mail.Read`, `User.Read`, `offline_access`, client secret created, `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` set in Vercel.

## 1. Andy checks it first

- [ ] Vercel redeployed **after** the Microsoft variables were added (saving them alone doesn't change the live site)
- [ ] Variables are set for the **Production** environment
- [ ] `APP_URL` in Vercel is `https://www.ticket-bastard.com`
- [ ] Sign in at https://www.ticket-bastard.com, open **Mailboxes** (initials button, top right)
- [ ] "Tickets in Outlook, Hotmail or a work Microsoft 365 inbox?" with **Connect Outlook** is showing
  - If missing: the variables aren't reaching the site. Check Production, then redeploy
- [ ] Connect a Hotmail / Outlook.com account, accept the "unverified publisher" warning
- [ ] Back on Mailboxes with "Outlook connected"
  - If an error: note the text after `error=` in the address bar
  - "Redirect URI mismatch" from Microsoft: the Entra redirect must be exactly `https://www.ticket-bastard.com/api/auth/microsoft/callback`
- [ ] Press the check button: Outlook ticket emails turn into gigs

## 2. John signs in

Outlook is a mailbox connection only, never a way to sign in. John needs one of:

- [ ] **Continue with Google**, if he has any Google account (name and email only), or
- [ ] **Email me a link** to his Hotmail address. Blocked until Postmark approves the account (same as the outside-address sign-in test)

## 3. John connects Hotmail

- [ ] New account lands on the welcome screen ("Where do your tickets land?")
- [ ] **Connect Outlook** shows there, and he accepts the unverified-publisher warning
- [ ] He comes back to the welcome screen and the first scan runs
- [ ] His gigs appear (or the "No tickets yet" screen, if his inbox has none)
- [ ] Invite John to Andy's circle and check he sees shared gigs

## 4. Watch afterwards

- [ ] Daily 07:00 scan keeps picking up his Outlook mail over the following week. Google cuts testers off after 7 days in testing mode; unknown whether Microsoft has anything similar. If his scans stop, check this first
- [ ] Ask John what was confusing (no analytics: just ask)

## 5. When it works

- [ ] Update "Merged but waiting on setup" in `CLAUDE.md`: Outlook live for personal accounts
- [ ] Start Microsoft publisher verification (free, needs a Microsoft Partner Network ID and the ticket-bastard.com domain). Until it's done, many work Microsoft 365 accounts block the app

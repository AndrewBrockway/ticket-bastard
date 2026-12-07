# Goal: design Ticket Bastard the way Apple designs a product

Ticket Bastard works. It does not yet feel designed. Most screens are a stack of grey rounded panels, each with a heading, a paragraph of explanation and a row of outlined buttons. That is what an assistant produces by default, and it is the thing to get rid of.

The goal is that every screen looks and behaves as if one person cared about every part of it: what is on it, what is not, what happens when you touch it, and what it says.

Read this before any work that changes what a user sees or does. `CLAUDE.md` says what the product is and what it must never do; this file says how it should look and feel.

## What "like Apple" means here

It is a way of working, not a look to copy. A white page with a system font would be boilerplate of a different kind.

1. **Start from what the person is trying to do**, not from the tables. A screen exists to answer one question. If you can't write the question in a sentence, the screen isn't ready to build.
2. **Remove until it breaks.** The first design has too much in it. Take things away until the screen stops working, then put the last thing back. Every element left should be able to say why it is there.
3. **Make it feel inevitable.** When it's right, nobody notices the design. They see their gig, their friends and what's owed. Controls appear where the hand already is.
4. **Be honest about the material.** Ours is a ticket, a night out and a debt between friends. Show those as what they are. Don't dress a database row as a card.
5. **Care about the parts nobody checks.** Empty states, errors, the half-second while something saves, the back of the ticket. These are where products feel cheap or cared for.
6. **Say less.** If a screen needs a paragraph to explain itself, the design has failed and the paragraph is the patch.

## What is ours and stays

Ticket Bastard has a character already. The discipline above is applied to it, not instead of it.

- **The ticket stub.** The perforated stub with the date on the tear-off (`src/components/event-stub.tsx`) is the one object in the app with a point of view. It is the product's signature. A gig you hold a ticket for is always shown as a ticket. A gig you don't hold one for, such as a listing on What's on, is a poster on a wall: a plain row with its flyer colour, not a stub.
- **The dark room.** Near-black background, off-white ink. It is a venue with the lights down, and it makes the ticket the brightest thing on screen.
- **Flyer colour.** The six flyer colours belong to gigs, the way a poster belongs to a night. They are not decoration for buttons, panels or headings.
- **The voice.** Short, dry, British, on the fan's side. Anton in capitals for the few things that deserve shouting.

## Where it falls short today

Measured on 2026-12-05, from the code and from the app at 375px wide.

| What | Today | Why it matters |
|---|---|---|
| Grey `.panel` containers | 46 across the app; 4 on one gig page | The panel is the layout. Nothing is more important than anything else. |
| Outlined "ghost" buttons | 46, and 33 "small" buttons | Every action looks the same and looks optional. |
| Type sizes in use | 12 utilities; 11 computed sizes on one gig page | No hierarchy the eye can learn. |
| Muted grey text | 150 uses | Most of it is instructions. Instructions are a sign the screen isn't clear. |
| Motion | 5 transitions, 1 animation | Things appear and vanish. Nothing shows where it came from. |
| Main navigation | 6 items: Gigs, Been, To do, Money, People, Circle | It is a list of our tables, not of what people come to do. |

Specific things a careful designer would not have shipped:

- A gig that has already happened still shows a "Plan" of three dates in the past.
- "£0.00 a ticket, fees included" and "2 tickets from Other": unknowns shown as facts, and our internal words shown to a fan.
- "No ticket file in the email. Other tickets usually live in its app or account.": the system describing itself.
- The People page opens with a five-line paragraph explaining the data model before it shows a single person.
- Assigning a ticket is a dropdown, a three-way switch and a "More" button, all permanently open, for every ticket.

## The rules

These are the tests a screen has to pass. Where there's a number, it is a limit, not a target.

**Structure**
- Each screen has one question it answers, written at the top of its file. For example, a gig: *who's going, and am I sorted?*
- One primary action per screen, at most. It is the only pink button.
- A container is drawn only around a real object: a ticket, a person, a sheet that slides up. Sections are separated by space and a hairline, not boxes. Target: no screen with more than one panel.
- What a screen shows depends on when you look. Before the gig, on the night and afterwards are three different screens of the same gig.

**Type and colour**
- Five text sizes in the whole app, plus the display face. No more than four on one screen.
- Colour carries meaning and nothing else. Pink: the one thing to do. Green: settled or done. Amber: needs you. Flyer colours: gigs only.
- If more than a third of the words on a screen are grey helper text, cut words until they aren't.

**Words**
- No paragraph longer than two lines on a screen someone uses. Explanations go where the question arises, or nowhere.
- Never show our vocabulary: booking, allocation, provider, "Other", scan, alias.
- Never show a blank as a value. No "£0.00", no "Other", no "Venue not recorded". Leave it out, or ask.
- A button says what happens: "Give Sam this ticket", not "Save".

**Touch and movement**
- Designed at 375px first, for one thumb. Everything tappable is at least 44px.
- Show the state; reveal the controls when someone reaches for them. Tap a ticket to change who has it.
- Movement explains. A sheet comes from the thing that opened it; a paid debt leaves the list rather than blinking out. 150 to 250ms, and none at all when the system asks for reduced motion.
- Changes show at once and confirm quietly. Nobody waits on a spinner to see their own tap.

**The unglamorous parts**
- Every screen has a designed empty state, loading state and error state before it ships.
- Text meets WCAG AA contrast, focus is always visible, and everything works from a keyboard and a screen reader.
- Spacing sits on a 4px grid, and corners come from one short set of radii.
- Fast is part of the design: no layout shift, and nothing blocks the first paint.

## How to work

1. **Write the question** the screen answers, and what the person does next.
2. **Look at what's there** at 375px. Take a screenshot. Count the panels, buttons and type sizes.
3. **Design the smallest version** that answers the question. For anything structural, mock it in `public/mockups/` and get a decision before building.
4. **Do the removal pass.** For each element: if it were gone, would anyone notice? If not, it goes.
5. **Build it, then look again** at 375px and at desktop width, in the browser, with real-looking data, an empty account and an error.
6. **Show before and after** in the pull request, with the counts from step 2.

A change to the interface isn't done until someone has looked at it on a phone-sized screen and can say what was removed.

Use Fox for a second pair of eyes on a design, and say so when you disagree with him.

## Where to start

In this order, each as its own piece of work with a mockup first:

1. **The gig page.** It is the heart of the product and the busiest screen. Lead with the ticket, show who has each ticket as people rather than dropdowns, and make it change with time.
2. **Navigation.** Get from six items to four: Gigs, What's on, Money, People (decided 2026-12-07). Been folds into Gigs as past gigs. To do is a state of Gigs, not a place. People and Circle are the same idea seen twice. What's on lands with this change, never as a seventh item.
3. **The foundations.** One type scale, one spacing scale, one set of radii, the colour meanings above, and a small set of motion primitives, all in `src/app/globals.css`. Then remove what they replace.
4. **Money.** One number per friend, and one tap to settle.
5. **People.** Probably not a destination at all: you meet it when you give someone a ticket.
6. **Every empty, loading and error state**, as a pass across the app.

## How we'll know

- A friend who has never seen it can give someone a ticket and see what they're owed without reading any instructions.
- The counts in the table above go down with every piece of work, and none goes up.
- You can describe any screen in one sentence, and it's the sentence at the top of its file.
- Nothing on a screen is there because it was easy to add.

## What this does not change

The principles in `CLAUDE.md` come first: no advertising or tracking, minimal read-only email access, public pages opt-in, paying never buys a better score. A beautiful screen that breaks one of those is wrong. Good design here also means the privacy choice is the obvious one and the honest wording is the short one.

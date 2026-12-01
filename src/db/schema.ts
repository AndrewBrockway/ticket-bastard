import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  real,
  date,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

/**
 * Every table enables Row Level Security. The app connects as the table owner, which bypasses RLS,
 * so this only closes Supabase's public Data API. scripts/test-flow.mts fails if a table is added without it.
 */

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/* ---------- Identity ---------- */

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name"),
  image: text("image"),
  /** Connected Gmail mailbox (read-only mail, calendar events). Separate from signing in with Google, which keeps no tokens. */
  googleEmail: text("google_email"),
  googleRefreshTokenEnc: text("google_refresh_token_enc"),
  googleAccessTokenEnc: text("google_access_token_enc"),
  googleTokenExpiresAt: timestamp("google_token_expires_at", { withTimezone: true }),
  lastScanAt: timestamp("last_scan_at", { withTimezone: true }),
  /** Connected Outlook or Microsoft 365 mailbox (Graph, Mail.Read). A mail source only, never a sign-in method. */
  microsoftEmail: text("microsoft_email"),
  microsoftRefreshTokenEnc: text("microsoft_refresh_token_enc"),
  microsoftAccessTokenEnc: text("microsoft_access_token_enc"),
  microsoftTokenExpiresAt: timestamp("microsoft_token_expires_at", { withTimezone: true }),
  microsoftLastScanAt: timestamp("microsoft_last_scan_at", { withTimezone: true }),
  /** Secret part of the user's forwarding address (tickets+ALIAS@...). Created on first use. */
  inboundAlias: text("inbound_alias").unique(),
  /** When we last told the user a forwarded email was dropped. Limits those notices to one a day. */
  inboundNoticeAt: timestamp("inbound_notice_at", { withTimezone: true }),
  /** When the user finished or skipped first-run setup (/welcome). Null sends them there. */
  onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
  /** Carried in every session cookie. "Sign out everywhere" adds one, which makes every older cookie invalid. */
  sessionVersion: integer("session_version").notNull().default(0),
  /** When the user asked to delete their account. The daily cron purges it 14 days later; signing in before then can undo it. */
  deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
  createdAt: createdAt(),
}).enableRLS();

/** One-time sign-in links sent by email. Only a SHA-256 of the token is stored. */
export const loginTokens = pgTable(
  "login_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    email: text("email").notNull(),
    next: text("next"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("login_tokens_email_idx").on(t.email)],
).enableRLS();

export const households = pgTable("households", {
  id: id(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: createdAt(),
}).enableRLS();

/** A person in a user's address book. Members link to a user; guests are name and contact only. */
export const people = pgTable(
  "people",
  {
    id: id(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    isSelf: boolean("is_self").notNull().default(false),
    linkedUserId: uuid("linked_user_id").references(() => users.id, { onDelete: "set null" }),
    householdId: uuid("household_id").references(() => households.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("people_owner_idx").on(t.ownerId), index("people_linked_idx").on(t.linkedUserId)],
).enableRLS();

export const circles = pgTable("circles", {
  id: id(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}).enableRLS();

export const circleMembers = pgTable(
  "circle_members",
  {
    circleId: uuid("circle_id").notNull().references(() => circles.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    joinedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.circleId, t.userId] })],
).enableRLS();

export const circleInvites = pgTable("circle_invites", {
  token: text("token").primaryKey(),
  circleId: uuid("circle_id").notNull().references(() => circles.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** The guest in the inviter's address book this link is for. Accepting links that row, so their tickets and debts follow. */
  personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
  acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}).enableRLS();

/* ---------- Reference data: first-class Artist and Venue ---------- */

export const artists = pgTable("artists", {
  id: id(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  /** External identity for later enrichment (MusicBrainz, setlist.fm). */
  mbid: text("mbid"),
  /** Set by a verified manager of this page (see claims). */
  bio: text("bio"),
  websiteUrl: text("website_url"),
  createdAt: createdAt(),
}).enableRLS();

export const venues = pgTable("venues", {
  id: id(),
  name: text("name").notNull(),
  city: text("city"),
  address: text("address"),
  postcode: text("postcode"),
  lat: real("lat"),
  lng: real("lng"),
  geocodedAt: timestamp("geocoded_at", { withTimezone: true }),
  /** Set by a verified manager of this page (see claims). Capacity feeds the grassroots definition. */
  bio: text("bio"),
  websiteUrl: text("website_url"),
  capacity: integer("capacity"),
  nameKey: text("name_key").notNull().unique(),
  createdAt: createdAt(),
}).enableRLS();

export const events = pgTable(
  "events",
  {
    id: id(),
    title: text("title").notNull(),
    venueId: uuid("venue_id").references(() => venues.id, { onDelete: "set null" }),
    eventDate: date("event_date").notNull(),
    doorsTime: text("doors_time"),
    startTime: text("start_time"),
    eventKey: text("event_key").notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index("events_date_idx").on(t.eventDate)],
).enableRLS();

export const eventArtists = pgTable(
  "event_artists",
  {
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    artistId: uuid("artist_id").notNull().references(() => artists.id, { onDelete: "cascade" }),
    billing: integer("billing").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.artistId] })],
).enableRLS();

/* ---------- Community: opt-in attendance on public gig pages ---------- */

/**
 * "I was there" / "I'm going". A row exists only because the fan pressed the button.
 * Public pages show the count and never who. Nothing is derived from bookings or tickets.
 */
export const attendances = pgTable(
  "attendances",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventId] }), index("attendances_event_idx").on(t.eventId)],
).enableRLS();

/**
 * What a fan liked about a gig they went to, picked from a short fixed list (src/lib/been.ts). Positive only by design:
 * there are no stars, no free text and nothing to mark a gig down with, so one rough night can't stick to a small venue or a new band.
 * Private to the fan for now; nothing here is shown on a public page.
 */
export const gigPraise = pgTable(
  "gig_praise",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventId, t.tag] })],
).enableRLS();

/**
 * A request to manage a venue or artist page. Exactly one of venueId / artistId is set.
 * status: pending | approved | rejected. An approved claim makes the user a manager of that page.
 * Approval is a human decision by an admin (ADMIN_EMAILS); nothing is verified automatically.
 */
export const claims = pgTable(
  "claims",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    venueId: uuid("venue_id").references(() => venues.id, { onDelete: "cascade" }),
    artistId: uuid("artist_id").references(() => artists.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    evidence: text("evidence").notNull(),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("claims_user_venue_idx").on(t.userId, t.venueId),
    uniqueIndex("claims_user_artist_idx").on(t.userId, t.artistId),
    index("claims_status_idx").on(t.status),
  ],
).enableRLS();

/* ---------- Transactions ---------- */

/** kind: purchase | transfer_in. status: confirmed | postponed | cancelled | refunded */
export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("purchase"),
    provider: text("provider").notNull(),
    orderRef: text("order_ref"),
    dedupeKey: text("dedupe_key").notNull(),
    sourceMessageId: text("source_message_id"),
    quantity: integer("quantity").notNull(),
    ticketType: text("ticket_type"),
    pricePerTicketPence: integer("price_per_ticket_pence"),
    faceValuePerTicketPence: integer("face_value_per_ticket_pence"),
    orderFeesPence: integer("order_fees_pence"),
    totalPence: integer("total_pence"),
    currency: text("currency").notNull().default("GBP"),
    status: text("status").notNull().default("confirmed"),
    statusNote: text("status_note"),
    transferFromName: text("transfer_from_name"),
    manageUrl: text("manage_url"),
    confidence: real("confidence"),
    uncertainFields: text("uncertain_fields"),
    needsReview: boolean("needs_review").notNull().default(false),
    shared: boolean("shared").notNull().default(true),
    calendarEventId: text("calendar_event_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bookings_owner_dedupe_idx").on(t.ownerId, t.dedupeKey),
    index("bookings_event_idx").on(t.eventId),
  ],
).enableRLS();

/** status: held | spare | listed | sold */
export const tickets = pgTable(
  "tickets",
  {
    id: id(),
    bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    label: text("label"),
    status: text("status").notNull().default("held"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tickets_booking_idx").on(t.bookingId, t.idx)],
).enableRLS();

/** Ticket files live in the owner's Gmail; we keep a pointer, never a copy. */
export const ticketFiles = pgTable("ticket_files", {
  id: id(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  messageId: text("message_id").notNull(),
  attachmentId: text("attachment_id").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type"),
  createdAt: createdAt(),
}).enableRLS();

/** status: undecided | going | not_going */
export const allocations = pgTable("allocations", {
  id: id(),
  ticketId: uuid("ticket_id").notNull().unique().references(() => tickets.id, { onDelete: "cascade" }),
  personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("going"),
  createdAt: createdAt(),
}).enableRLS();

/** Money owed by debtor to creditor. One entry per allocated ticket, plus manual entries. */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: id(),
    bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
    creditorPersonId: uuid("creditor_person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    debtorPersonId: uuid("debtor_person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    amountPence: integer("amount_pence").notNull(),
    note: text("note"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ledger_ticket_idx").on(t.ticketId), index("ledger_booking_idx").on(t.bookingId)],
).enableRLS();

/** channel: circle | twickets | provider | other. status: listed | sold */
export const resales = pgTable("resales", {
  id: id(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
  channel: text("channel").notNull(),
  status: text("status").notNull(),
  pricePence: integer("price_pence"),
  proceedsPence: integer("proceeds_pence"),
  externalRef: text("external_ref"),
  sourceMessageId: text("source_message_id"),
  createdAt: createdAt(),
}).enableRLS();

/* ---------- Capture bookkeeping ---------- */

/** outcome: booking | transfer | resale | change | ignored | unmatched | error */
export const processedMessages = pgTable(
  "processed_messages",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    outcome: text("outcome").notNull(),
    subject: text("subject"),
    detail: text("detail"),
    /** For outcome "error": which step failed. fetch | model | schema | persist */
    errorKind: text("error_kind"),
    processedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.messageId] })],
).enableRLS();

/**
 * One row per scan run, for spotting failed runs and tracking what Claude costs. Counts only: no user is named.
 * A row with no finished_at is a run that threw or was cut off by the function time limit.
 * trigger: cron | manual
 */
export const scanRuns = pgTable(
  "scan_runs",
  {
    id: id(),
    trigger: text("trigger").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    usersOk: integer("users_ok").notNull().default(0),
    usersFailed: integer("users_failed").notNull().default(0),
    /** Users with a mailbox that needs reconnecting. */
    usersReauth: integer("users_reauth").notNull().default(0),
    /** Users whose backlog didn't fit in the per-run message budget. */
    usersMore: integer("users_more").notNull().default(0),
    /** Summed ScanSummary counts: scanned, newBookings, transfers, resales, changes, ignored, needsAttention, errors. */
    outcomes: jsonb("outcomes").$type<Record<string, number>>().notNull().default({}),
    /** Errors by processed_messages.error_kind. */
    errorKinds: jsonb("error_kinds").$type<Record<string, number>>().notNull().default({}),
    claudeCalls: integer("claude_calls").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    claudeMs: integer("claude_ms").notNull().default(0),
    purged: integer("purged").notNull().default(0),
    purgeFailed: integer("purge_failed").notNull().default(0),
    inboundCleared: integer("inbound_cleared").notNull().default(0),
  },
  (t) => [index("scan_runs_started_idx").on(t.startedAt)],
).enableRLS();

/* ---------- Forwarded email ---------- */

/**
 * Ticket emails forwarded to a user's Ticket Bastard address. Unlike Gmail there is no mailbox to point back at,
 * so the readable text and ticket files are kept here. Message IDs elsewhere use the form "in_<id>".
 */
export const inboundMessages = pgTable(
  "inbound_messages",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    providerMessageId: text("provider_message_id"),
    fromAddress: text("from_address").notNull(),
    subject: text("subject").notNull().default(""),
    text: text("text").notNull().default(""),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("inbound_messages_user_idx").on(t.userId),
    uniqueIndex("inbound_messages_provider_idx").on(t.userId, t.providerMessageId),
  ],
).enableRLS();

export const inboundAttachments = pgTable("inbound_attachments", {
  id: id(),
  messageId: uuid("message_id").notNull().references(() => inboundMessages.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull().default("application/octet-stream"),
  size: integer("size").notNull(),
  dataB64: text("data_b64").notNull(),
  createdAt: createdAt(),
}).enableRLS();

/* ---------- Running costs ---------- */

/**
 * One row per Claude call, so we can see what the service costs to run. Token counts and the outcome only:
 * never email text, subjects, addresses or extracted ticket data. The user link is dropped, not deleted,
 * when an account is purged, so the cost history survives without identifying anyone.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** The email's ticket PDFs were sent too, which costs far more input tokens. */
    withPdf: boolean("with_pdf").notNull().default(false),
    /** The classification the model gave (purchase, not_a_ticket, ...). Lets us see how much is spent on non-tickets. */
    outcome: text("outcome"),
    createdAt: createdAt(),
  },
  (t) => [index("ai_usage_created_idx").on(t.createdAt)],
).enableRLS();

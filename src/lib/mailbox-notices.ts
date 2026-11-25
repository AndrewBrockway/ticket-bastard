/** What to tell someone coming back from connecting a mailbox, keyed by the query the callback adds. */
const NOTICES: Record<string, { ok: boolean; text: string }> = {
  "connected=gmail": { ok: true, text: "Gmail connected. Press the button to find your tickets there." },
  "error=gmail_denied": { ok: false, text: "You cancelled connecting Gmail." },
  "error=gmail_scope": { ok: false, text: "Ticket Bastard needs read access to Gmail to find your tickets. Tick the Gmail box when Google asks." },
  "error=gmail_failed": { ok: false, text: "Connecting Gmail didn't work. Try again." },
  "error=gmail_off": { ok: false, text: "Connecting Gmail isn't set up on this server." },
  "connected=outlook": { ok: true, text: "Outlook connected. Press the button to find your tickets there." },
  "error=outlook_denied": { ok: false, text: "You cancelled connecting Outlook." },
  "error=outlook_scope": { ok: false, text: "Ticket Bastard needs read access to your mail to find tickets. Allow it when Microsoft asks." },
  "error=outlook_failed": { ok: false, text: "Connecting Outlook didn't work. Try again." },
  "error=outlook_off": { ok: false, text: "Connecting Outlook isn't switched on yet." },
  "error=state": { ok: false, text: "That took too long. Try connecting your mailbox again." },
};

export function mailboxNotice(params: Record<string, string | string[] | undefined>) {
  return Object.entries(params)
    .map(([k, v]) => NOTICES[`${k}=${typeof v === "string" ? v : ""}`])
    .find(Boolean);
}

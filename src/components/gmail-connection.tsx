import { ActionForm, Submit } from "@/components/action-form";
import { disconnectGmail } from "@/app/actions";

/**
 * Connect or disconnect a Gmail mailbox as a source of ticket emails. Separate from signing in:
 * someone who signed in by email link can connect Gmail, and someone who signed in with Google needn't.
 * `lead` makes the button the main call to action, for an account with no mailbox yet.
 */
export function GmailConnection({ mailbox, lead = false }: { mailbox: string | null; lead?: boolean }) {
  if (!mailbox) {
    return (
      <div>
        <h2 className="font-bold">Tickets in Gmail?</h2>
        <p className="mt-1 text-sm text-muted">
          Connect it and we&apos;ll find your ticket emails. Read-only: we never send, move or delete anything. Google also asks about
          your calendar, which we use to add gigs and invite the people going.
        </p>
        <a href="/api/auth/google/connect" className={`btn mt-2 ${lead ? "btn-pink" : "btn-ghost btn-small"}`}>
          Connect Gmail
        </a>
      </div>
    );
  }
  return (
    <ActionForm action={disconnectGmail} className="flex flex-wrap items-center gap-3 text-sm">
      <span>
        Gmail connected: <strong className="break-all">{mailbox}</strong>
      </span>
      <a href="/api/auth/google/connect" className="btn btn-ghost btn-small">
        Reconnect
      </a>
      <Submit className="btn btn-ghost btn-small">Disconnect</Submit>
    </ActionForm>
  );
}

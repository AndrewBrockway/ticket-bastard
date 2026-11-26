import { ActionForm, Submit } from "@/components/action-form";
import { disconnectGmail } from "@/app/actions";

/**
 * The inside of the Gmail row: connect, or reconnect and disconnect. Separate from signing in:
 * someone who signed in by email link can connect Gmail, and someone who signed in with Google needn't.
 * `lead` makes the button the main call to action, for an account with no mailbox yet.
 */
export function GmailConnection({ connected, lead = false }: { connected: boolean; lead?: boolean }) {
  if (!connected) {
    return (
      <div>
        <p className="text-sm text-muted">
          We find your ticket emails for you, every morning. Read-only: we never send, move or delete anything, and we only read emails
          that look like ticket orders. Google also asks about your calendar, which we use to add gigs and invite the people going.
        </p>
        <a href="/api/auth/google/connect" className={`btn mt-3 min-h-11 ${lead ? "btn-pink" : "btn-ghost"}`}>
          Connect Gmail
        </a>
      </div>
    );
  }
  return (
    <ActionForm action={disconnectGmail} className="flex flex-col gap-3 text-sm">
      <p className="text-muted">Read-only. Calendar access adds gigs and invites the people going.</p>
      <span className="flex flex-wrap gap-2">
        <a href="/api/auth/google/connect" className="btn btn-ghost min-h-11">
          Reconnect
        </a>
        <Submit className="btn btn-ghost min-h-11">Disconnect</Submit>
      </span>
    </ActionForm>
  );
}

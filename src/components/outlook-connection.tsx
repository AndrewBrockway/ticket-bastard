import { ActionForm, Submit } from "@/components/action-form";
import { disconnectOutlook } from "@/app/actions";

/** Connect or disconnect an Outlook, Hotmail, Live or Microsoft 365 mailbox as a source of ticket emails. */
export function OutlookConnection({ mailbox }: { mailbox: string | null }) {
  if (!mailbox) {
    return (
      <div>
        <h2 className="font-bold">Tickets in Outlook, Hotmail or a work Microsoft 365 inbox?</h2>
        <p className="mt-1 text-sm text-muted">
          Connect it and we&apos;ll find ticket emails there too. Read-only: we never send, move or delete anything.
        </p>
        <a href="/api/auth/microsoft" className="btn btn-ghost btn-small mt-2">
          Connect Outlook
        </a>
      </div>
    );
  }
  return (
    <ActionForm action={disconnectOutlook} className="flex flex-wrap items-center gap-3 text-sm">
      <span>
        Outlook connected: <strong className="break-all">{mailbox}</strong>
      </span>
      <Submit className="btn btn-ghost btn-small">Disconnect</Submit>
    </ActionForm>
  );
}

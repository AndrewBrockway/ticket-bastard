import { ActionForm, Submit } from "@/components/action-form";
import { disconnectOutlook } from "@/app/actions";

/** The inside of the Outlook row once the Microsoft connector is switched on: connect, or disconnect. */
export function OutlookConnection({ connected }: { connected: boolean }) {
  if (!connected) {
    return (
      <div>
        <p className="text-sm text-muted">
          Works with Outlook.com, Hotmail, Live and work Microsoft 365 inboxes. Read-only: we never send, move or delete anything.
        </p>
        <a href="/api/auth/microsoft" className="btn btn-ghost mt-3 min-h-11">
          Connect Outlook
        </a>
      </div>
    );
  }
  return (
    <ActionForm action={disconnectOutlook} className="flex flex-col gap-3 text-sm">
      <p className="text-muted">Read-only. We look for ticket emails every morning.</p>
      <span>
        <Submit className="btn btn-ghost min-h-11">Disconnect</Submit>
      </span>
    </ActionForm>
  );
}

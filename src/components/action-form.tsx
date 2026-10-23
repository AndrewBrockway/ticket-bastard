"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/app/actions";

type Props = {
  action: (form: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
  /** Shows the result message under the form. Off for tiny inline forms. */
  feedback?: boolean;
};

export function ActionForm({ action, children, className, feedback = true }: Props) {
  const [state, run] = useActionState<ActionResult | null, FormData>(async (_prev, fd) => action(fd), null);
  return (
    <form action={run} className={className}>
      {children}
      {feedback && state?.message && (
        <p role="status" className={`mt-2 text-sm ${state.ok ? "text-ok" : "text-warn"}`}>
          {state.message}{" "}
          {state.link && (
            <a className="link" href={state.link} target="_blank" rel="noreferrer">
              Open in Google Calendar
            </a>
          )}
        </p>
      )}
      {!feedback && state && !state.ok && state.message && (
        <span role="status" className="ml-2 text-xs text-warn">
          {state.message}
        </span>
      )}
    </form>
  );
}

export function Submit({
  children,
  className = "btn btn-primary",
  pendingText,
  name,
  value,
}: {
  children: React.ReactNode;
  className?: string;
  pendingText?: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} name={name} value={value}>
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

/** A select that submits its form as soon as it changes. */
export function AutoSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const { pending } = useFormStatus();
  return <select {...props} disabled={pending || props.disabled} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

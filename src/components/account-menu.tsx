"use client";

import Link from "next/link";
import { useRef, useState } from "react";

/** Pages that belong to "me" rather than to the gigs. Add gig history here when it's built. */
const ITEMS = [
  ["/mailboxes", "Mailboxes"],
  ["/account", "Account"],
] as const;

/**
 * The avatar at the top right and the menu behind it: a bottom sheet on phones, a dropdown under the avatar from `sm` up.
 * A modal <dialog> does the work: it traps focus, closes on Escape and hands focus back to the avatar.
 */
export function AccountMenu({ name, email, initials, admin = false }: { name: string | null; email: string; initials: string; admin?: boolean }) {
  const items = admin ? [...ITEMS, ["/admin", "Admin"] as const] : ITEMS;
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => dialog.current?.close();

  return (
    <>
      <button
        type="button"
        aria-label="Account menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
        className="-m-1 grid h-11 w-11 cursor-pointer place-items-center rounded-full"
      >
        <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full bg-paper text-xs font-extrabold ring-[1.5px] ring-line ring-inset">
          {initials}
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-label="Account"
        className="account-menu"
        onClose={() => setOpen(false)}
        // The dialog itself has no padding, so a click that lands on it rather than its contents is a click on the backdrop.
        onClick={(e) => e.target === e.currentTarget && close()}
      >
        <div className="px-5 pt-3 pb-4 sm:px-4 sm:pt-4 sm:pb-3">
          <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-line sm:hidden" />
          <p className="border-b border-line pb-3">
            {name && <strong className="block break-words">{name}</strong>}
            <span className={`block break-all ${name ? "text-sm text-muted" : "font-bold"}`}>{email}</span>
          </p>
          <nav aria-label="Account" className="border-b border-line py-1">
            {items.map(([href, label]) => (
              <Link key={href} href={href} onClick={close} className="flex min-h-12 items-center font-semibold hover:text-pink">
                {label}
              </Link>
            ))}
          </nav>
          <form action="/api/auth/logout" method="post" className="pt-1">
            <button className="flex min-h-12 w-full cursor-pointer items-center text-left font-semibold text-muted hover:text-ink">Sign out</button>
          </form>
        </div>
      </dialog>
    </>
  );
}

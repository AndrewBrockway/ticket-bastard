/** "No Gmail? Sign in by email" form, used on the home and invite pages. Posts to /api/auth/email. */
export function EmailSignIn({ next, sent }: { next?: string; sent?: string }) {
  if (sent) {
    return (
      <p role="status" className="mt-6 max-w-xl rounded-xl bg-concrete px-4 py-3">
        Check {sent} for a sign-in link. It works once and expires in 15 minutes.
      </p>
    );
  }
  return (
    <form action="/api/auth/email" method="post" className="mt-6 flex max-w-xl flex-wrap items-end gap-3">
      {next && <input type="hidden" name="next" value={next} />}
      <label className="min-w-0 flex-1">
        <span className="block text-sm text-muted">No Gmail? Sign in with any email address</span>
        <input name="email" type="email" required autoComplete="email" placeholder="you@icloud.com" className="field mt-1 w-full" />
      </label>
      <button className="btn btn-ghost">Email me a link</button>
    </form>
  );
}

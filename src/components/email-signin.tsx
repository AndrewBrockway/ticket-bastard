import { linkSentTo } from "@/lib/magic";

/**
 * The one sign-in block, used on the home and invite pages: Google or an email link.
 * There is no separate sign-up: the first sign-in by either route creates the account, which is what the heading says.
 * `sent` is the page's ?sent= flag; the address itself comes from a cookie, never the URL.
 */
export async function SignIn({ next, sent, heading = "Sign in or create an account" }: { next?: string; sent?: boolean; heading?: string }) {
  const google = next ? `/api/auth/google?next=${encodeURIComponent(next)}` : "/api/auth/google";
  return (
    <section aria-labelledby="sign-in" className="panel w-full max-w-md">
      <h2 id="sign-in" className="text-2xl">
        {heading}
      </h2>
      <a href={google} className="btn btn-google mt-4 min-h-12 w-full">
        <GoogleG />
        Sign in with Google
      </a>
      <p aria-hidden className="my-4 flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
        or
      </p>
      <EmailSignIn next={next} sent={sent} />
      <p className="mt-4 text-sm text-muted">New here? Either one sets up your account. We only get your name and email address.</p>
    </section>
  );
}

/** The "email me a sign-in link" form. Posts to /api/auth/email. */
async function EmailSignIn({ next, sent }: { next?: string; sent?: boolean }) {
  if (sent) {
    const to = await linkSentTo();
    return (
      <p role="status" className="rounded-xl bg-concrete px-4 py-3">
        Check {to ?? "your inbox"} for a sign-in link. It works once and expires in 15 minutes.
      </p>
    );
  }
  return (
    <form action="/api/auth/email" method="post" className="grid gap-3">
      {next && <input type="hidden" name="next" value={next} />}
      <label>
        <span className="block text-sm text-muted">Email address</span>
        <input name="email" type="email" required autoComplete="email" placeholder="you@icloud.com" className="field mt-1 min-h-12 w-full" />
      </label>
      <button className="btn btn-ghost min-h-12 w-full">Email me a sign-in link</button>
    </form>
  );
}

/** Google's "G". Its branding guidelines require the standard colour mark on a white, dark or neutral button. */
function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className="h-5 w-5 flex-none">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

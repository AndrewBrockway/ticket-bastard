"use client";

/** The gig couldn't be loaded. Say so plainly, say the tickets are fine, and offer the one thing that helps. */
export default function GigError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="gig">
      <div className="gig-ticket gig-ghost" aria-hidden>
        <div className="gig-card">
          <div className="gig-side">
            <div className="gig-face" />
            <div className="gig-tear" style={{ borderColor: "var(--color-line)" }} />
          </div>
        </div>
      </div>
      <h1 className="gig-answer font-sans normal-case" style={{ fontFamily: "var(--font-sans)", textTransform: "none", letterSpacing: 0 }}>
        We couldn&apos;t load this gig.
      </h1>
      <p className="text-muted">Your tickets are safe. This is us, not them.</p>
      <div className="gig-dock">
        <button type="button" className="gig-primary" onClick={() => retry()}>
          Try again
        </button>
      </div>
    </main>
  );
}

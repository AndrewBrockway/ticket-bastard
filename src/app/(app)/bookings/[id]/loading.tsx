/** While the gig loads: the shape of the page, with nothing pretending to be content. No spinner. */
export default function Loading() {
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
      <p className="sr-only" role="status">
        Loading this gig
      </p>
      <ul className="gig-rows" style={{ marginTop: "3.4rem" }} aria-hidden>
        {[70, 55, 62].map((w) => (
          <li key={w}>
            <div className="gig-row">
              <span className="gig-avatar" />
              <span className="gig-who">
                <span className="gig-bar" style={{ width: `${w}%` }} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}

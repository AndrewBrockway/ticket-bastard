import Link from "next/link";

type Props = {
  kind: "venue" | "artist";
  id: string;
  verified: boolean;
  bio: string | null;
  websiteUrl: string | null;
  isManager: boolean;
};

export function VerifiedBadge() {
  return <span className="rounded-full bg-ok-soft px-2 py-0.5 align-middle text-xs font-semibold text-ok">Verified</span>;
}

/** The manager-written profile on a public venue or artist page, and the way in for claiming or editing it. */
export function PageProfile({ kind, id, verified, bio, websiteUrl, isManager }: Props) {
  let host: string | null = null;
  try {
    host = websiteUrl ? new URL(websiteUrl).hostname.replace(/^www\./, "") : null;
  } catch {
    host = null;
  }
  return (
    <>
      {verified && bio && <p className="mt-4 max-w-2xl whitespace-pre-line">{bio}</p>}
      {verified && websiteUrl && host && (
        <p className="mt-3">
          <a href={websiteUrl} className="link" target="_blank" rel="noopener noreferrer nofollow">
            {host}
          </a>
        </p>
      )}
      <p className="mt-4 text-sm text-muted">
        {isManager ? (
          <Link href="/claims" className="link">
            Edit this page
          </Link>
        ) : (
          <>
            {kind === "venue" ? "Run this venue?" : "Is this you, or do you manage them?"}{" "}
            <Link href={`/claims/new?kind=${kind}&id=${id}`} className="link">
              Claim this page
            </Link>
          </>
        )}
      </p>
    </>
  );
}

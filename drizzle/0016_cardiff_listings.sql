-- What's on, Cardiff: data only, no schema change.
-- 1. Fold "Tramshed Cardiff" into "Tramshed": the same room, stored twice because a seller put the city in the name.
-- 2. The Cardiff venues, in the "cardiff" area.
-- 3. Where each one's listings are read from. No permission is recorded here, so the importer reads none of them
--    until an admin records that the venue agreed (on /admin). Contact names are never stored.

DO $$
DECLARE
  keep uuid;
  dup uuid;
BEGIN
  SELECT id INTO keep FROM venues WHERE name_key = 'tramshed|cardiff';
  SELECT id INTO dup FROM venues WHERE name_key = 'tramshed cardiff|cardiff';
  IF keep IS NOT NULL AND dup IS NOT NULL THEN
    -- The same gig stored at both rows would need its bookings merged by hand: stop rather than guess.
    IF EXISTS (
      SELECT 1 FROM events a JOIN events b ON a.event_date = b.event_date AND lower(a.title) = lower(b.title)
      WHERE a.venue_id = keep AND b.venue_id = dup
    ) THEN
      RAISE EXCEPTION 'Tramshed and Tramshed Cardiff hold the same gig; merge it by hand first';
    END IF;
    UPDATE events SET venue_id = keep WHERE venue_id = dup;
    UPDATE claims SET venue_id = keep WHERE venue_id = dup;
    UPDATE listing_sources SET venue_id = keep WHERE venue_id = dup;
    DELETE FROM venues WHERE id = dup;
  ELSIF keep IS NULL AND dup IS NOT NULL THEN
    UPDATE venues SET name_key = 'tramshed|cardiff' WHERE id = dup;
  END IF;
  UPDATE venues SET name = 'Tramshed' WHERE name_key = 'tramshed|cardiff';
END $$;
--> statement-breakpoint

INSERT INTO venues (name, city, name_key, area) VALUES
  ('Clwb Ifor Bach', 'Cardiff', 'clwb ifor bach|cardiff', 'cardiff'),
  ('Fuel Rock Club', 'Cardiff', 'fuel rock club|cardiff', 'cardiff'),
  ('The Gate', 'Cardiff', 'gate|cardiff', 'cardiff'),
  ('Acapela Studio', 'Cardiff', 'acapela studio|cardiff', 'cardiff'),
  ('DEPOT', 'Cardiff', 'depot|cardiff', 'cardiff'),
  ('Tramshed', 'Cardiff', 'tramshed|cardiff', 'cardiff'),
  ('Great Hall, Cardiff Students Union', 'Cardiff', 'great hall cardiff students union|cardiff', 'cardiff'),
  ('Y Plas, Cardiff Students Union', 'Cardiff', 'y plas cardiff students union|cardiff', 'cardiff'),
  ('Chapter', 'Cardiff', 'chapter|cardiff', 'cardiff'),
  -- No listings page of their own: they come in when they claim their page and add gigs.
  ('The Globe', 'Cardiff', 'globe|cardiff', 'cardiff'),
  ('Porter''s', 'Cardiff', 'porter s|cardiff', 'cardiff')
ON CONFLICT (name_key) DO UPDATE SET area = 'cardiff';
--> statement-breakpoint

INSERT INTO listing_sources (venue_id, kind, url)
SELECT v.id, s.kind, s.url
FROM (VALUES
  ('clwb ifor bach|cardiff', 'page', 'https://clwb.net/whats-on/'),
  ('fuel rock club|cardiff', 'page', 'https://fuelrockclub.co.uk/events/'),
  ('gate|cardiff', 'page', 'https://thegate.org.uk/whats-on'),
  ('acapela studio|cardiff', 'page', 'https://acapela.co.uk/whats-on/'),
  ('depot|cardiff', 'tribe_api', 'https://depotcardiff.com/wp-json/tribe/events/v1/events?categories=live-music'),
  ('tramshed|cardiff', 'page', 'https://www.tramshedcardiff.com/livemusic/'),
  -- One page lists both Students' Union rooms; each source keeps only its own room's gigs.
  ('great hall cardiff students union|cardiff', 'page', 'https://www.cardiffstudents.com/whatson/live-music/'),
  ('y plas cardiff students union|cardiff', 'page', 'https://www.cardiffstudents.com/whatson/live-music/'),
  ('chapter|cardiff', 'page', 'https://www.chapter.cymru/whats-on/events')
) AS s(name_key, kind, url)
JOIN venues v ON v.name_key = s.name_key
ON CONFLICT (venue_id, kind) DO NOTHING;

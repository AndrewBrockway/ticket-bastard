-- Tramshed: read all of /events/ rather than /livemusic/ (Andy, 8 December 2026). /livemusic/ left gigs out; club nights,
-- comedy and the like on /events/ are still dropped, because the extraction labels each item and only gigs are kept.
-- The stored hash, ETag and Last-Modified belonged to the old page, so they're cleared and the next read starts fresh.
UPDATE listing_sources
SET url = 'https://www.tramshedcardiff.com/events/', content_hash = NULL, etag = NULL, last_modified = NULL
WHERE kind = 'page'
  AND venue_id = (SELECT id FROM venues WHERE name_key = 'tramshed|cardiff');

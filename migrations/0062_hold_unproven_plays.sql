-- Plays that are not yet proven to be music (services/lastfm/admission.ts).
-- They wait here, outside the listening tables, so no public route can read
-- them. A play moves into the history once Apple Music lists the song.
CREATE TABLE lastfm_held_plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  artist_name TEXT NOT NULL,
  artist_mbid TEXT,
  album_name TEXT NOT NULL,
  album_mbid TEXT,
  track_name TEXT NOT NULL,
  track_mbid TEXT,
  track_url TEXT NOT NULL,
  scrobbled_at TEXT NOT NULL,
  held_at TEXT NOT NULL,
  -- NULL once a song has gone unproven for 30 days and is no longer checked.
  next_check_at TEXT
);
CREATE UNIQUE INDEX idx_lastfm_held_plays_play
  ON lastfm_held_plays (user_id, artist_name, track_name, scrobbled_at);
CREATE INDEX idx_lastfm_held_plays_next_check
  ON lastfm_held_plays (user_id, next_check_at);

-- Hide the audiobook that was admitted before this check existed. Its plays
-- are kept. Search and feed rows are derived and carry no filter flag, so
-- they are removed.
UPDATE lastfm_artists SET is_filtered = 1
WHERE user_id = 1 AND name IN ('Peter Fritzsche');

UPDATE lastfm_albums SET is_filtered = 1
WHERE user_id = 1 AND artist_id IN (
  SELECT id FROM lastfm_artists
  WHERE user_id = 1 AND name IN ('Peter Fritzsche')
);

UPDATE lastfm_tracks SET is_filtered = 1
WHERE user_id = 1 AND artist_id IN (
  SELECT id FROM lastfm_artists
  WHERE user_id = 1 AND name IN ('Peter Fritzsche')
);

DELETE FROM activity_feed
WHERE domain = 'listening' AND user_id = 1 AND source_id IN (
  SELECT 'artist:' || id FROM lastfm_artists
  WHERE user_id = 1 AND name IN ('Peter Fritzsche')
  UNION ALL
  SELECT 'album:' || al.id FROM lastfm_albums al
  JOIN lastfm_artists a ON a.id = al.artist_id
  WHERE a.user_id = 1 AND a.name IN ('Peter Fritzsche')
);

DELETE FROM search_index
WHERE domain = 'listening' AND (
  (entity_type = 'artist' AND entity_id IN (
    SELECT CAST(id AS TEXT) FROM lastfm_artists
    WHERE user_id = 1 AND name IN ('Peter Fritzsche')
  ))
  OR (entity_type = 'album' AND entity_id IN (
    SELECT CAST(al.id AS TEXT) FROM lastfm_albums al
    JOIN lastfm_artists a ON a.id = al.artist_id
    WHERE a.user_id = 1 AND a.name IN ('Peter Fritzsche')
  ))
  OR (entity_type = 'track' AND entity_id IN (
    SELECT CAST(t.id AS TEXT) FROM lastfm_tracks t
    JOIN lastfm_artists a ON a.id = t.artist_id
    WHERE a.user_id = 1 AND a.name IN ('Peter Fritzsche')
  ))
);

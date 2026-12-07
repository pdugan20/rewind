-- Permanently exclude the "Steve Jobs in Exile" audiobook, which Prologue
-- scrobbled as one file credited to Michael Azerrad. Last.fm has no tags for
-- that name and the track carries no chapter counter, so none of the sync
-- filters recognized it. Remove every listening side effect already made.
-- Every statement is idempotent: production ran this file before deploy.
INSERT INTO lastfm_filters (
  filter_type,
  pattern,
  scope,
  reason,
  user_id,
  created_at
)
SELECT
  'audiobook',
  'michael azerrad',
  'artist',
  'Audiobook credit - Steve Jobs in Exile',
  1,
  datetime('now')
WHERE NOT EXISTS (
  SELECT 1
  FROM lastfm_filters
  WHERE user_id = 1
    AND filter_type = 'audiobook'
    AND scope = 'artist'
    AND LOWER(pattern) = 'michael azerrad'
);

UPDATE lastfm_artists
SET is_filtered = 1
WHERE user_id = 1
  AND LOWER(name) = 'michael azerrad';

UPDATE lastfm_albums
SET is_filtered = 1
WHERE user_id = 1
  AND artist_id IN (
    SELECT id FROM lastfm_artists
    WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
  );

UPDATE lastfm_tracks
SET is_filtered = 1
WHERE user_id = 1
  AND artist_id IN (
    SELECT id FROM lastfm_artists
    WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
  );

DELETE FROM activity_feed
WHERE domain = 'listening'
  AND user_id = 1
  AND (
    source_id IN (
      SELECT 'artist:' || id
      FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    )
    OR source_id IN (
      SELECT 'album:' || id
      FROM lastfm_albums
      WHERE user_id = 1
        AND artist_id IN (
          SELECT id FROM lastfm_artists
          WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
        )
    )
  );

DELETE FROM search_index
WHERE domain = 'listening'
  AND (
    (entity_type = 'artist' AND entity_id IN (
      SELECT CAST(id AS TEXT)
      FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    ))
    OR (entity_type = 'album' AND entity_id IN (
      SELECT CAST(id AS TEXT)
      FROM lastfm_albums
      WHERE user_id = 1
        AND artist_id IN (
          SELECT id FROM lastfm_artists
          WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
        )
    ))
  );

DELETE FROM images
WHERE domain = 'listening'
  AND (
    (entity_type = 'artists' AND entity_id IN (
      SELECT CAST(id AS TEXT)
      FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    ))
    OR (entity_type = 'albums' AND entity_id IN (
      SELECT CAST(id AS TEXT)
      FROM lastfm_albums
      WHERE user_id = 1
        AND artist_id IN (
          SELECT id FROM lastfm_artists
          WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
        )
    ))
  );

DELETE FROM lastfm_top_tracks
WHERE track_id IN (
  SELECT id
  FROM lastfm_tracks
  WHERE user_id = 1
    AND artist_id IN (
      SELECT id FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    )
);

DELETE FROM lastfm_top_albums
WHERE album_id IN (
  SELECT id
  FROM lastfm_albums
  WHERE user_id = 1
    AND artist_id IN (
      SELECT id FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    )
);

DELETE FROM lastfm_top_artists
WHERE artist_id IN (
  SELECT id FROM lastfm_artists
  WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
);

DELETE FROM lastfm_scrobbles
WHERE track_id IN (
  SELECT id
  FROM lastfm_tracks
  WHERE user_id = 1
    AND artist_id IN (
      SELECT id FROM lastfm_artists
      WHERE user_id = 1 AND LOWER(name) = 'michael azerrad'
    )
);

-- The MusicBrainz release id a later play reported for an album that already
-- had a different one (identity_conflict). The shelf refresh compares the two
-- release groups and settles an edition swap (services/lastfm/album-conflicts.ts).
ALTER TABLE lastfm_albums ADD COLUMN conflicting_mbid TEXT;

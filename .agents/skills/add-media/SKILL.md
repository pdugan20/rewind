---
name: add-media
description: Adds movies and music to Patrick's Rewind collection, and looks up TMDb and Discogs IDs and details. Use when the user asks to "add a movie", "add a vinyl", "add physical media", "add a Blu-ray", "add a CD" or "bought these records", or to "search TMDb", "search Discogs", "look up a film", "find a record" or "what's the TMDb ID for".
---

# Add or look up media

- **Movies** (Blu-ray, 4K UHD, DVD) resolve through TMDb, sync to Trakt and are stored in Rewind.
- **Music** (vinyl, CD, cassette) resolves through Discogs, is added to the Discogs collection and is stored in Rewind.

A request that only looks something up never writes. Use the searches in
[references/lookup.md](references/lookup.md), show the results in a table and stop.

A request that names the items to add authorizes those exact additions. Otherwise, show the parsed items and
formats and get approval before sending any production POST request. Never show keys from `.dev.vars` in output.

## Setup

Read keys from `.dev.vars`. Adding uses `REWIND_ADMIN_KEY`. Lookups use `TMDB_API_KEY` and
`DISCOGS_PERSONAL_TOKEN`. Rewind calls go to `https://api.rewind.rest/v1`.

## Read the request

Pull items out of receipts, lists or single titles. Drop prices and quantities. Work out whether each one is a
movie or music from its format, title or artist, and ask when it's unclear. If most items share a format, use it as
the default and point out the exceptions.

Confirm the list first when there are more than 5 items.

## Add a movie

```bash
curl -s -X POST https://api.rewind.rest/v1/admin/collecting/media \
  -H "Authorization: Bearer <key>" \
  -H "Content-Type: application/json" \
  -d '{"title":"<title>","year":<year>,"media_type":"<format>"}'
```

`media_type` is required. Identify the movie with `tmdb_id`, `imdb_id` or `title`. `resolution`, `hdr`, `audio` and
`audio_channels` are optional. The accepted values are in [references/lookup.md](references/lookup.md).

Always send `year` when you know it. With a year, the API takes the first match without asking, so compare the title
and year in the response with what the user asked for. Without one, several matches return `status: "ambiguous"` and a
list of candidates.

## Add music

```bash
curl -s -X POST https://api.rewind.rest/v1/admin/collecting/vinyl \
  -H "Authorization: Bearer <key>" \
  -H "Content-Type: application/json" \
  -d '{"title":"<title>","artist":"<artist>","year":<year>}'
```

This endpoint takes every music format. Send `discogs_id`, or `title` and `artist` with an optional `year`. As with
movies, sending a year returns the first match, so check the pressing in the response.

## Finish

1. When a match is ambiguous or wrong, show the candidates. If the right one isn't there, search directly. Then call
   the endpoint again with `tmdb_id` or `discogs_id`.
2. Report a table with title, format and status, which is added, already there or failed.

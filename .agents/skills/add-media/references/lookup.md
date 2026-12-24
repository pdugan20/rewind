# Lookups and accepted values

## Search TMDb for a movie

```bash
curl -s "https://api.themoviedb.org/3/search/movie?query=<title>&language=en-US" \
  -H "Authorization: Bearer <TMDB_API_KEY>"
```

Add `&year=<year>` to narrow the results. The filter can miss a film whose TMDb release date is in another year, so
retry without it when nothing fits. Show the TMDb ID, title and release date.

For one movie's details, request `https://api.themoviedb.org/3/movie/<tmdb_id>?language=en-US` with the same header.

## Search Discogs for a release

```bash
curl -s "https://api.discogs.com/database/search?q=<query>&type=release&per_page=10" \
  -H "Authorization: Discogs token=<DISCOGS_PERSONAL_TOKEN>" \
  -H "User-Agent: RewindAPI/1.0"
```

Add `&artist=<artist>` or `&year=<year>` to narrow the results. Discogs lists many pressings of one album, so show the
Discogs ID, title, year, format and country, and match the pressing the user bought.

For one release's details, request `https://api.discogs.com/releases/<discogs_id>` with the same headers.

## Movie Media Type Values

| User Input                        | `media_type` Value |
| --------------------------------- | ------------------ |
| Blu-ray                           | `bluray`           |
| 4K UHD, UHD, 4K UHD+Blu-ray Combo | `uhd_bluray`       |
| DVD                               | `dvd`              |
| HD-DVD                            | `hddvd`            |
| Digital                           | `digital`          |

## Movie Optional Metadata

### Resolution

`uhd_4k`, `hd_1080p`, `hd_720p`, `sd_480p`

### HDR

`dolby_vision`, `hdr10`, `hdr10_plus`, `hlg`

### Audio

`dolby_atmos`, `dts_x`, `dolby_truehd`, `dts_hd_ma`, `lpcm`

### Audio Channels

`7_1`, `5_1`, `2_0`

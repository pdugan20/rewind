# Changelog

## [1.1.1](https://github.com/pdugan20/rewind/compare/v1.1.0...v1.1.1) (2026-12-26)


### Bug Fixes

* **deps:** patch high-severity dependency alerts ([#384](https://github.com/pdugan20/rewind/issues/384)) ([75413f9](https://github.com/pdugan20/rewind/commit/75413f9c3043d27d1532a945b9d784ddc1189064))
* **listening:** recover catalog matches and artwork status ([#363](https://github.com/pdugan20/rewind/issues/363)) ([d88a772](https://github.com/pdugan20/rewind/commit/d88a77216cf4cc53151416f3474033dbdc7b8a44))
* **mcp:** generate UI bundles from installed dependencies ([#447](https://github.com/pdugan20/rewind/issues/447)) ([55395cb](https://github.com/pdugan20/rewind/commit/55395cb86f38d6c564b9eb7416be37f71aa25d04))
* **mcp:** regenerate UI bundles for vite 8.3.2 ([#350](https://github.com/pdugan20/rewind/issues/350)) ([52baca9](https://github.com/pdugan20/rewind/commit/52baca9b89102848a84a7ecca4aa558ac1781992))

## [1.1.0](https://github.com/pdugan20/rewind/compare/v1.0.1...v1.1.0) (2026-10-12)


### Features

* **listening:** add reviewed CD artwork pipeline and MCP attachments ([#299](https://github.com/pdugan20/rewind/issues/299)) ([c8f4695](https://github.com/pdugan20/rewind/commit/c8f4695ea3e3c6eff753c8a1a85d3d874a02843d))
* serve prepared Lately snapshots ([#277](https://github.com/pdugan20/rewind/issues/277)) ([ba6dc0a](https://github.com/pdugan20/rewind/commit/ba6dc0aff57e4f46f1cdf809ba98a7c84741ce2a))


### Bug Fixes

* **deps:** consolidate MCP security patches ([#282](https://github.com/pdugan20/rewind/issues/282)) ([40a5082](https://github.com/pdugan20/rewind/commit/40a508209fd13c80b59604362c744e9fe78c1b90))
* **deps:** update Prettier and apply formatting ([#240](https://github.com/pdugan20/rewind/issues/240)) ([5b608a6](https://github.com/pdugan20/rewind/commit/5b608a64c5ff9c5d8e5c1c8f7186417cc99aef18))
* **listening:** import reviewed CD masters into the durable registry ([#301](https://github.com/pdugan20/rewind/issues/301)) ([d409a0d](https://github.com/pdugan20/rewind/commit/d409a0d3e5c95775f06e4436f54754cc86f03aa8))
* **mcp:** report the package version during initialization ([#307](https://github.com/pdugan20/rewind/issues/307)) ([da40c89](https://github.com/pdugan20/rewind/commit/da40c8911777775fe32a33558b7ca2d9f16976e9))

## [1.0.1](https://github.com/pdugan20/rewind/compare/mcp-server-v1.0.0...mcp-server-v1.0.1) (2026-08-15)


### Bug Fixes

* **ci:** fail closed on stale MCP bundles ([#226](https://github.com/pdugan20/rewind/issues/226)) ([40f5b34](https://github.com/pdugan20/rewind/commit/40f5b34d77ee992f8015f39e42bfd0013b6e9d83))
* **deps:** repair current security alerts ([#221](https://github.com/pdugan20/rewind/issues/221)) ([0ab4130](https://github.com/pdugan20/rewind/commit/0ab4130a3ed9058edd555c038c0cd3bc46b8fad6))

## [1.0.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.11.0...mcp-server-v1.0.0) (2026-08-14)


### ⚠ BREAKING CHANGES

* standardize Node and TypeScript contracts ([#212](https://github.com/pdugan20/rewind/issues/212))

### Build System

* standardize Node and TypeScript contracts ([#212](https://github.com/pdugan20/rewind/issues/212)) ([4eb43a0](https://github.com/pdugan20/rewind/commit/4eb43a009cb9b48fa6e198e699394338eee50eae))

## [0.11.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.10.0...mcp-server-v0.11.0) (2026-07-21)


### Features

* **mcp:** outputSchema for all MCP server tools ([#109](https://github.com/pdugan20/rewind/issues/109)) ([084c8a8](https://github.com/pdugan20/rewind/commit/084c8a87d21864550f2686bcb3a16c83767b62c2))


### Bug Fixes

* **images:** normalize CDN transform URLs ([96dd608](https://github.com/pdugan20/rewind/commit/96dd60849503176e53aa9ddad57043d9dbbd3406))
* **mcp-server:** bump hono and qs to patch runtime CVEs ([#138](https://github.com/pdugan20/rewind/issues/138)) ([14c112c](https://github.com/pdugan20/rewind/commit/14c112c1a43c99454b30359b83d44bd44a7b7377))
* **mcp:** live output-schema audit, and the two bugs it found ([#112](https://github.com/pdugan20/rewind/issues/112)) ([9fa77f3](https://github.com/pdugan20/rewind/commit/9fa77f334ccee5f597ef573014953af1d82ced95))
* **mcp:** rewrite web image transforms ([497b2fc](https://github.com/pdugan20/rewind/commit/497b2fcd99e9a9321cbb21e905ecb263659bbbfb))

## [0.10.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.9.0...mcp-server-v0.10.0) (2026-05-15)


### Features

* **listening:** date-range filters on top tracks/artists + 7day sparklines ([ae8accc](https://github.com/pdugan20/rewind/commit/ae8accc6976e3ed0766e1756895f2d0af622692c))
* **tools:** every tool, resource, and prompt now has a human-readable display title ("Now playing", "Recent runs") instead of a raw snake_case name ([d63cc8a](https://github.com/pdugan20/rewind/commit/d63cc8ac3aa9f27ea521eb8852261457d6da9715))


### Bug Fixes

* **mcp-ui:** drop sparkline opacity 0.7 → 0.4 for subtler trend hint ([f6c2efb](https://github.com/pdugan20/rewind/commit/f6c2efb4b665c30c091b500d5535df98eb86f447))
* **mcp-ui:** sparklines invisible on iOS in top-artists/top-albums rows ([a4b10b1](https://github.com/pdugan20/rewind/commit/a4b10b1df4870395554af7e8a79d1ec511bfd4d5))

## [0.9.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.15...mcp-server-v0.9.0) (2026-04-29)


### Features

* **attending:** add season_attended_summary to player detail ([f0c38de](https://github.com/pdugan20/rewind/commit/f0c38defd92e4e5e34034fc29127b5c60168e786))
* **reading-search:** bump body_excerpt cap 3K → 12K + SQL-paginate reindex ([#95](https://github.com/pdugan20/rewind/issues/95)) ([b7d9866](https://github.com/pdugan20/rewind/commit/b7d9866c9822dd22de5d154ee13b84cbbd6760dd))


### Bug Fixes

* **card-tokens:** drop card border on iOS so full-bleed children are flush ([650f21f](https://github.com/pdugan20/rewind/commit/650f21f2855ac92bae67286d8be0161e0566836f))

## [0.8.15](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.14...mcp-server-v0.8.15) (2026-04-29)


### Bug Fixes

* **build:web:** inline bg style on &lt;html&gt; tag for earliest possible paint ([fbedb9b](https://github.com/pdugan20/rewind/commit/fbedb9b0bf6dcfb6dd2ae8a76234e1d0b5c0d52b))

## [0.8.14](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.13...mcp-server-v0.8.14) (2026-04-29)


### Bug Fixes

* **build:web:** hoist loading-bg style to top of &lt;head&gt; ([57f3598](https://github.com/pdugan20/rewind/commit/57f3598cd2e8693bae80983dc30d833eb3fe744e))

## [0.8.13](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.12...mcp-server-v0.8.13) (2026-04-29)


### Bug Fixes

* **athlete-card:** tone down stat values + tighten splits subtext ([7a0faca](https://github.com/pdugan20/rewind/commit/7a0faca2ee58b47aa9833c5245906ad41c9db614))
* **build:web:** inject loading-bg style into every HTML head at build time ([bc8a581](https://github.com/pdugan20/rewind/commit/bc8a58107f377dee55690506f9f61df8bec90866))

## [0.8.12](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.11...mcp-server-v0.8.12) (2026-04-29)


### Bug Fixes

* **web:** use light-dark() for card text/surface tokens; pin loading bg to Claude colors ([fb2c3a6](https://github.com/pdugan20/rewind/commit/fb2c3a644e346d1e233075ac6ed301edc4bb4a1c))

## [0.8.11](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.10...mcp-server-v0.8.11) (2026-04-29)


### Bug Fixes

* **web:** return null for transient loading states; let host shimmer carry the wait ([5eea77f](https://github.com/pdugan20/rewind/commit/5eea77fe5676f7113bcfd49c7946736de5449ac0))

## [0.8.10](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.9...mcp-server-v0.8.10) (2026-04-29)


### Bug Fixes

* **web:** transparent body bg + centralized stateStyle for loading states ([87187af](https://github.com/pdugan20/rewind/commit/87187afd28ef68d8ea2965ad1f759f64578081b5))

## [0.8.9](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.8...mcp-server-v0.8.9) (2026-04-29)


### Bug Fixes

* **athlete-card:** pack bio strip as content-width chips so missing fields close cleanly ([467d8a3](https://github.com/pdugan20/rewind/commit/467d8a3e35e345bf75e13bfe1f1007b4e5313484))

## [0.8.8](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.7...mcp-server-v0.8.8) (2026-04-29)


### Bug Fixes

* **game-card:** hide ticket block behind a SHOW_TICKETS flag for now ([62f3cfc](https://github.com/pdugan20/rewind/commit/62f3cfc112810ff22e2f842df8934af1f58eb1c8))

## [0.8.7](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.6...mcp-server-v0.8.7) (2026-04-29)


### Bug Fixes

* **attending:** expose event id in get_attended_events / get_attended_season text rows ([204601a](https://github.com/pdugan20/rewind/commit/204601a8d48563f78eb79aaf23bcffc0036d7a1d))

## [0.8.6](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.5...mcp-server-v0.8.6) (2026-04-29)


### Bug Fixes

* **web:** drop card border on iOS so Claude host edge is the only one ([34d38cb](https://github.com/pdugan20/rewind/commit/34d38cb07fdecc9f11c30c4e995c463d3ff4f5ea))

## [0.8.5](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.4...mcp-server-v0.8.5) (2026-04-29)


### Bug Fixes

* **web:** trigger 0.8.5 release for diagnostic strip ([bd540a9](https://github.com/pdugan20/rewind/commit/bd540a9836e6582abaedd3b6facf8bac19fdbbc3))

## [0.8.4](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.3...mcp-server-v0.8.4) (2026-04-29)


### Bug Fixes

* **web:** broaden iOS detection for the card-radius override ([26b4756](https://github.com/pdugan20/rewind/commit/26b4756e43c609871a709f8664df90c601978f2e))

## [0.8.3](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.2...mcp-server-v0.8.3) (2026-04-29)


### Bug Fixes

* **web:** host-aware card radius + kill iOS tap-highlight rectangle ([ed8c9bc](https://github.com/pdugan20/rewind/commit/ed8c9bc0ec5ca39361e7e4dc4451ac8a54cdfea3))

## [0.8.2](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.1...mcp-server-v0.8.2) (2026-04-28)


### Bug Fixes

* **article-card:** add hero/body divider; drop redundant per-highlight timestamp ([ef442dd](https://github.com/pdugan20/rewind/commit/ef442ddba6bb76eeee078f623a3c5edf2215247a))

## [0.8.1](https://github.com/pdugan20/rewind/compare/mcp-server-v0.8.0...mcp-server-v0.8.1) (2026-04-28)


### Bug Fixes

* **web:** drop iframe body margin + rootStyle padding so cards sit flush in iOS host ([46f1653](https://github.com/pdugan20/rewind/commit/46f165318692617e0fc231f8b20dc25e67405127))

## [0.8.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.7.0...mcp-server-v0.8.0) (2026-04-28)


### Features

* **article-card:** drop blue bar + italic for serif highlight treatment ([d85fa3a](https://github.com/pdugan20/rewind/commit/d85fa3a64c9219996ab7e7d3ff4a753074946c4f))
* **article-card:** tighten lockup to instapaper chrome; align CTAs ([feca860](https://github.com/pdugan20/rewind/commit/feca8604980fa0f8cd8808cedc61d096826993ff))
* **artist-card:** add tab nav (all/stats/music/similar) ([0c1d6a5](https://github.com/pdugan20/rewind/commit/0c1d6a5959aa8636e5b437aa23750e5ba7ec8185))
* **artist-card:** align with athlete-card chrome — drop dividers, box stat strip ([7f64896](https://github.com/pdugan20/rewind/commit/7f648968196cc4c3226a730a292fbafa614e0a92))
* **artist-card:** genre subline on similar-artists rows ([62d749a](https://github.com/pdugan20/rewind/commit/62d749a80e9fbedb859f6049e5dc5d89a211b4c6))
* **athlete-card:** tab nav + soft career table + game-log polish ([714c08d](https://github.com/pdugan20/rewind/commit/714c08d3178179174c2d18ffd9e96213774726c1))
* **attending:** align attended hitter to season; curate hero to AVG/HR/RBI/OPS ([cf3f32c](https://github.com/pdugan20/rewind/commit/cf3f32c75da40cd182426c2e469c8e200e240156))
* **attending:** hydrate player bio + awards from MLB Stats /people ([e62cd3e](https://github.com/pdugan20/rewind/commit/e62cd3ede20e9c2ecc088b7adb57e6ed91000551))
* **attending:** teams reference table + Team shape on responses ([823cadb](https://github.com/pdugan20/rewind/commit/823cadb36420b915bb276d48bc071e5a1b843674))
* **attending:** year-by-year career + current-season splits ([5608880](https://github.com/pdugan20/rewind/commit/56088801e2d3ec6aa42b4e0d3418bf509d96bf00))
* **attending:** year-in-review endpoint + MCP tool ([#75](https://github.com/pdugan20/rewind/issues/75)) ([ca4f9b1](https://github.com/pdugan20/rewind/commit/ca4f9b1644bcc883bbc505274cd4bdb5bed97132))
* **game-card:** align attended-event with the athlete card ([d9114f1](https://github.com/pdugan20/rewind/commit/d9114f10063ae5c05697dc245f4186940da3741d))
* **mcp-server:** add web-workbench design viewer ([dd4aef4](https://github.com/pdugan20/rewind/commit/dd4aef4487389f65caf4d9c61dd3c232cf2a3a4a))
* **mcp:** attending tools + season-grid card UI ([#55](https://github.com/pdugan20/rewind/issues/55)) ([1900805](https://github.com/pdugan20/rewind/commit/19008053ee469502b27c19b8817aa512d8933b29))
* **top-albums:** card chrome + list/grid toggle + canonical thumb borders ([0155e47](https://github.com/pdugan20/rewind/commit/0155e4743fa7d1ca207ead307d2c0d284d2f8c59))
* **top-artists:** card chrome + row layout + smoothed sparkline ([83ec86d](https://github.com/pdugan20/rewind/commit/83ec86d42c80d78969ee9515510661d3c2b41b3c))
* **top-tracks:** album-grouped view + Apple Music catalog enrichment ([7af69d1](https://github.com/pdugan20/rewind/commit/7af69d19e03f6e3da5c6a3ff05cc931c38d9249f))
* **web:** refactor existing card fixtures to load seeded JSON ([a22caa0](https://github.com/pdugan20/rewind/commit/a22caa0ecfe9cf3c9bf04c47507bc73b854c397e))
* **web:** TeamLogo primitive + GameCard scoreboard logos and color tint ([126ab3f](https://github.com/pdugan20/rewind/commit/126ab3fb1df1a483b220c73240527efd077e71ea))
* **workbench:** align cards across watching, listening, reading, attending ([cd94ae1](https://github.com/pdugan20/rewind/commit/cd94ae15e9d3ab66611d61b38ad1f1c233ac46d5))
* **workbench:** centralize card chrome + workbench surface palette ([675877b](https://github.com/pdugan20/rewind/commit/675877b598dd77b1d416b9987abe91bd2b38d2fa))
* **workbench:** two attended-player variants for side-by-side review ([42ccead](https://github.com/pdugan20/rewind/commit/42ccead358199e2ca186b68be9072a39c0b99c3e))


### Bug Fixes

* **artist-card:** album playcount from scrobbles + tighter grid + 1-line title ([5e8f4c1](https://github.com/pdugan20/rewind/commit/5e8f4c1e2a31af464cd74a0fde7b0f7808be7406))
* **artist-card:** drop guest-tracks, fluid albums, similar as rows ([f8a6dd1](https://github.com/pdugan20/rewind/commit/f8a6dd1d360fa83f4365adb64089d1ac45f77471))
* **artist-card:** top albums — first-party only, 3-col grid, tighter lockup ([9efbbc8](https://github.com/pdugan20/rewind/commit/9efbbc8cd9cdec41faf1f33e052f4afb8eb415aa))
* **attended-player:** nudge Claude to follow up with get_attended_player(id) ([1ee0aae](https://github.com/pdugan20/rewind/commit/1ee0aaee708e867ef4721f4b55ea75733d9be643))
* **attended-player:** production entry uses AthleteDetailA, matching workbench ([0b8ee0c](https://github.com/pdugan20/rewind/commit/0b8ee0c6be74e6bf0926fca21d71b263fb9371c1))
* **attending:** nudge Claude to follow up with get_attended_event for single-game queries ([05e9b75](https://github.com/pdugan20/rewind/commit/05e9b75cbedc8511bcc6df2c4418bd2d8eb5b5a8))
* **mcp-ui:** wire TeamLogo on athlete card + allow mlbstatic in CSP ([eaf0ab0](https://github.com/pdugan20/rewind/commit/eaf0ab0a527369aa0ac0dfdef797b33f38ed7e19))
* **mcp:** allowlist ui://rewind/attended-event.html in check-docs ([b189f62](https://github.com/pdugan20/rewind/commit/b189f62222a65651e281a1b58c5a38fb37194399))
* **reading:** nudge Claude to follow up with get_article(id) after search ([777efa8](https://github.com/pdugan20/rewind/commit/777efa864f57672f12b02c54012f2a20484ee5bf))
* **team-logo:** default to plain logo_url, drop &lt;picture&gt; color-scheme swap ([ee08bb8](https://github.com/pdugan20/rewind/commit/ee08bb804835fe268460f0cd716ea2623f8f68ec))


### Performance Improvements

* **build:web:** use Vite programmatic API; ~90s -&gt; ~0.3s ([70db5f6](https://github.com/pdugan20/rewind/commit/70db5f6f313087f10f505346020d732b31d5a07f))

## [0.7.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.6.0...mcp-server-v0.7.0) (2026-04-25)


### Features

* **mcp:** render artist sparklines inline in ui://rewind/top-artists.html ([6049a45](https://github.com/pdugan20/rewind/commit/6049a45bd2735732ee50a45988f077d13b136f66))

## [0.6.0](https://github.com/pdugan20/rewind/compare/mcp-server-v0.5.0...mcp-server-v0.6.0) (2026-04-25)


### Features

* **mcp:** forward include_sparklines flag through get_top_artists ([9930d5a](https://github.com/pdugan20/rewind/commit/9930d5a05e4b8caac8cf7a5a8cb47a20a7fa3969))


### Bug Fixes

* **ci:** unblock release-please PR + sync drifted snapshots ([a4e4704](https://github.com/pdugan20/rewind/commit/a4e470409afe607d81ba1b89a72383ada6f1ba57))

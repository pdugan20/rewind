# Repository skills

These are Rewind-specific workflows and remain **project-scoped**:

- `add-media` looks up movies and releases on TMDb and Discogs, and adds physical media through Rewind's live admin API. Lookups never write. The user's add request supplies the mutation intent, and ambiguous or large batches require confirmation as documented in the skill.
- `verify` runs every CI check with one command and lists what to look at afterward. It never deploys.

`.agents/skills` is the canonical source for Codex and Claude. Claude's `.claude/skills` entries are relative symlinks to these directories. `add-media` is maintained with Rewind because its endpoints, credentials and domain model are not general-purpose.

For changelog entries, use the shared `write-mintlify-changelog` skill.

Before adding a skill, check it against the [shared skill standard](https://github.com/pdugan20/skills/blob/main/docs/skill-authoring.md#decide-whether-a-skill-should-exist). CI fails when a skill names an npm script or file that doesn't exist.

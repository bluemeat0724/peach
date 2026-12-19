<!-- translated-from: docs/zh-CN/adr/0193-official-sources-lead-local-nfo-and-settle-by-chain.md sha256:570fbb0c54e9 -->

# ADR-0193: Official sources take precedence over local NFO by default, settling verification differences by chain order

**English** · [简体中文](../zh-CN/adr/0193-official-sources-lead-local-nfo-and-settle-by-chain.md)

- Status: Accepted
- Date: 2026-12-19
- Revises: [ADR-0038](0038-field-priority-chain-settles-dissent.md) (places official sources ahead of `local_nfo` on the field priority chain), [ADR-0139](0139-verification-differences-settle-by-rule.md) (automatically settles `local_nfo` dissent, inter-official disagreement, and performer/studio/series verification differences by the leading official source with batch revertability)

## Context

ADR-0038 ranked `local_nfo` at the top of the field priority chain, and ADR-0139 routed `local_nfo` vs. official dissent, inter-official disagreement, and official dissent on `performers`, `studio`, and `series` to the manual review queue.

In real libraries, most `.nfo` sidecars come from older external scrapers (often containing machine-translated titles with code prefixes or stale data). When online verification finds official metadata, those assets all land in the "Metadata fields" manual review queue, accumulating thousands of pending items.

The user chose a global default policy: official sources take precedence over `local_nfo` across all metadata fields without requiring manual review, and disagreements among official sources settle automatically by the first source on the official priority chain.

## Decision

**1. Official sources outrank `local_nfo` on the priority chain.** The `metadata_policy` tiers from highest to lowest become:

1. Field-level priority exceptions and preferred tag source (`FIELD_SOURCE_PRIORITY`, `preferred_tag_source`);
2. Official sources (`CHAIN_OFFICIAL`, including `official_mirror`);
3. Local NFO (`CHAIN_LOCAL_NFO`);
4. Preferred community source (`javdb`);
5. Other community sources;
6. Fallback sources (`javbus`).

`local_nfo` still outranks community sources for filling empty fields when no official source is present. User-edited and human-reviewed fields (`user:`, `review:`) remain protected and are never overwritten automatically.

**2. Verification differences settle automatically by the leading official source across all fields.** When `verification_outcome` evaluates a verification difference:

- `local_nfo` vs. official dissent is no longer routed to manual review (`adr-0139-nfo-dissent`); the leading official source overwrites automatically;
- When multiple official sources disagree, the first source in `FIELD_SOURCE_ORDER` wins automatically; only a single official source contradicting itself stays in manual review;
- Automatic replacement covers all verification fields (`title`, `original_title`, `release_date`, `performers`, `studio`, `series`); `tags` continue to use union settlement;
- Code identity checks (`_auto_apply_targets`, Korean MIB restriction) and date-code checks remain enforced.

**3. Entity replacements remain batch-revertible (ADR-0052).** When `_land_verification` replaces `performers`, `studio`, or `series`, `review_decision.note` records the replaced scraped links (`previous_links`), performer tags (`previous_tags`), and newly created entity IDs (`created_entity_ids`) alongside `previous`. Reverting restores links and tags from the snapshot and deletes newly created entities only when no foreign keys still reference them; assets modified afterward are left untouched.

**4. Existing backlogs settle on upgrade.** `upgrade_rules.VERIFICATION_SETTLEMENT` increments to `2` so the background upgrade repair re-settles existing `requires_review` candidates after backing up the ledger.

## Rationale

- Sidecar `.nfo` files from external scrapers are typically historical scrape outputs rather than hand-curated truth; ranking them above publisher metadata creates large review backlogs;
- Hand-edited and manually reviewed fields are already protected by `user:` / `review:` ownership and do not need `local_nfo` to block official updates;
- Snapshotting entity links and cleaning up unreferenced created entities keeps all automatic replacements compliant with ADR-0052 and directly usable from the review page revert UI (ADR-0141).

## Consequences

- Pending review items caused by `local_nfo` vs. official dissent, inter-official disagreement, and official entity dissent are settled automatically and removed from the queue;
- Assets relying on old NFOs for translated titles will revert to official original titles (previous values remain in decision snapshots and can be reverted via the review page or `scripts/revert_auto_landing.py`);
- Existing installations settle their backlog automatically after upgrade with a pre-write ledger backup.

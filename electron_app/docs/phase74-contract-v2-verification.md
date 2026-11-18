# Phase 7.4 rendering contract v2

Implemented on 2026-11-11 following the architecture audit. Changes are local; no AI generation, Airtable edits or publishing were performed as part of implementation.

## Implemented

- Canonical `contentUnits` are the sole title wording in new API schemas. Duplicate segment `value` and `compactValue` are no longer requested. Parser adapters retain compatibility with historical logs/responses.
- Independent `decisionCoverage`, `fitmentRowAssessments` and `ruleSelfAudit` output objects are no longer requested. Required evidence/qualifier inspection remains in instructions; vehicle/product/side decisions, genuine blockers and applicable material/restricted-term decisions remain.
- The material restriction schema uses mutually exclusive disposition branches: safe omission cannot claim changed buyer selection; not-applicable must refer to an excluded application.
- AI-selected included material facts can be bound into the configured target field when duplicate segment metadata omitted them. This uses AI's existing inclusion decision, not a new inferred fact or another API call.
- Literal polarity, date direction and numeric/alphanumeric identifiers are preserved during shortening. AI-proposed semantic equivalence is labeled as AI authority, not independently proven by code.
- Duplicate reduction no longer treats a negative assertion as a positive duplicate. Canonical side behavior is retained.
- Conditional terminology includes its actual configured criterion/alternatives in the request, takes the selected supported outcome, and does not blindly replace an unresolved conditional source term. Configured remove actions are supported.
- Unsupported advertised year scopes are distinguished from verified ranges. Resolved priority disagreement is distinguished from equal/unknown-priority conflict.
- Vehicle coverage accepts exact configured terminology aliases without adding automotive knowledge or IPN-specific exceptions.
- Seeded SR-08 has structured removal priorities. New structured priorities take precedence; old prose-only snapshots remain compatible. Units declared material or representing selected included material facts are not treated as optional removal candidates.
- Required wording is rendered before optional selection; one-at-a-time removal/recount remains. Optional details have no automatic source-title preference: the AI selects only verified valuable facts, subordinate to applicable UI rules and material preservation.
- Repeated stable-policy and embedded SKU-rule copies were removed from the outgoing prompt while retaining their tested requirements in the consolidated workflow. Conflicting scope-narrowing wording was corrected.
- About 300 lines of unreachable semantic retry/reviewer execution were removed. One normal semantic call and bounded transport/schema recovery remain.
- A batch uses one detached configuration snapshot.
- JSONL events include app/contract/build identity. Results include configuration and prompt metadata. Separate per-record persistence events report successful or failed Airtable write attempts. Logging failure does not change a successful write into an application write failure.
- Category evidence excerpts are populated from supplied source rows when the cited ID exists. Empty Category configuration cannot produce invented category-detail entries in the new schema.
- Genuine unresolved AI product identity still creates review after removing duplicate coverage objects.

## Verification

Run from `electron_app`:

```powershell
npm.cmd test
node scripts/evaluate-phase74-fixtures.cjs
git -c core.safecrlf=false diff --check
```

The offline fixture evaluator never calls AI or writes Airtable. It accepts an optional JSON fixture file with `aiResult`, `ruleResolution`, `sourceResolution`, and expected title constraints. Its supplied cases are renderer regressions, not a claim of semantic accuracy across inventory.

## Release limitations and intentional boundaries

- The latest saved 100-response log predates contract v2. Replaying it cannot test the new prompt/schema or establish a live improvement percentage.
- A fresh no-write/controlled batch must check semantic accuracy, avoidable review, material preservation and idempotency, including held-out listings. Passing unit tests does not certify model semantics.
- Do not change model while measuring this contract change.
- Existing end-of-processing Airtable batching is retained. Incremental flushing/resume was an operational recommendation, not needed to fix title meaning, and is not bundled with the semantic change.
- Broad automotive keyword validation, per-IPN patches, a second semantic AI request, relaxed UI restrictions and automatic publishing were not added.
- Literal guards cannot prove all natural-language equivalence. The AI remains responsible for semantic selection and must be evaluated on supplied evidence; no zero-error or zero-review guarantee is made.

## Follow-up from the 11:18 saved run

- Typed per-segment API schemas limit identity, product, side, literal and MPN fields to one unit. Literal/year/approved-MPN values are restricted to supplied choices where available. Segment descriptions and destination guidance prevent qualifiers being hidden in identity fields.
- Explicit selected material qualifiers are relocated before identity binding can erase them. This does not infer new facts.
- Required fact reconciliation avoids duplicating reordered positive facts and expands missing positive wording in place where safe. Genuinely absent restrictions are preserved; they are not silently discarded to avoid review.
- Duplicate configured product aliases can use an AI-supplied canonical rendering when only configured alias words remain and literal invariants/material restrictions are preserved.
- Historical bundles of verified alternative MPNs are reduced to one approved primary rather than forcing the whole bundle into the title. New schemas request a single verified MPN.
- Separate advertised year ranges are exposed as ambiguous instead of reduced to the first year. A donor model cannot borrow a different model's advertised range from separate evidence fields.
- Notes for a rewritten title cannot incorrectly report that the existing title was retained.
- The extracted qualifier checklist is explicitly non-exhaustive: AI must inspect complete source and selected fitment evidence, not only the regex-extracted items.

The saved responses remain useful renderer regressions, but still contain AI omissions and classification errors that require fresh generation to evaluate. Replays are not claims that all legacy responses are now semantically correct.

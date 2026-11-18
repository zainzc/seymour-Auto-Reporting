# Phase 7.4 V3 Contract Consistency Design

## Intent

Remove avoidable Needs Review decisions caused by contradictions inside one AI response while preserving genuine fitment, identity, restricted-term, SKU, and length safety.

## Chosen approach

Keep the one-call, one-title V3 architecture. Each required fact has a semantic `fact` and one concise `titleText` that must appear in `finalTitle`. The response schema limits `finalTitle` to 80 characters. Restricted-term decisions use the exact configured term, even when that term appears inside a longer title phrase.

## Alternatives considered

- Fuzzy runtime matching was rejected because it can silently treat meaning-changing omissions as equivalents.
- Removing required-fact validation was rejected because it would permit false Completed titles.
- A second AI repair call was rejected because the workflow is intentionally one call per listing.

## Required behavior

- AI classifies a fact as required only when omission materially changes identity or buyer-selectable compatibility.
- `fact` explains the semantic requirement; `titleText` is the exact buyer-facing wording used in `finalTitle`.
- A Completed response cannot declare required wording that is absent from `finalTitle`.
- `finalTitle` is never longer than 80 characters.
- The AI compacts required wording before declaring a length blocker and removes optional facts first.
- Configured AI Evidence Check terms used in the title receive a decision keyed by the exact configured term and supported evidence IDs.
- Runtime continues objective validation and does not add fuzzy semantic equivalence.

## Non-goals

- No IPN-specific rules.
- No second AI call.
- No removal of UI rules, source priority, fitment scope, SKU, no-degrade, or restricted-term safety.
- No changes to legacy V1/V2 compatibility.


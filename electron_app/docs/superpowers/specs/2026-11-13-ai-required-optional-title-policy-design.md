# AI Required/Optional Title Policy Design

## Intent

Prevent Phase 7.4 from treating every verified listing detail as mandatory title content. The AI remains responsible for semantic classification; runtime remains responsible for configured ordering, deduplication, SKU placement, incremental optional budgeting, and the 80-character mechanical limit.

## Required behavior

- A fact is `REQUIRED` only when omitting it could misidentify the product or materially broaden/change buyer compatibility, side, or selectable configuration.
- Verification establishes eligibility, not necessity.
- Composite evidence phrases must be split into the smallest meaningful facts before classification.
- Useful verified facts that are not required become `OPTIONAL_SELECTED` only while the complete rendered title remains within 80 characters.
- Remaining verified facts become `OPTIONAL_OMITTED`; omitting them alone must not create Needs Review.
- Existing source-title facts receive preference among equally useful verified optional facts, but remain optional unless omission changes identity or compatibility.
- Genuine unresolved conflicts or required content that cannot truthfully fit remain `BLOCKING` and require review.
- Applicable UI rules remain authoritative.

## Non-goals

- No second AI call.
- No keyword-based semantic validator.
- No weakening of genuine fitment restrictions.
- No change to the policy that a Needs Review draft is written to Item Title.

## Approach

Strengthen the existing one-call prompt and structured-output contract. Require independent atomic decisions for product identity, fitment restrictions, and optional features; prohibit marking a combined marketing/features phrase required when only a subset affects compatibility. Preserve runtime as a defensive mechanical renderer.


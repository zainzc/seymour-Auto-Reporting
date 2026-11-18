# Phase 7.4 V5 Handover Design

## Intent

Finish the eBay title-optimization pipeline against `eBay Title Optimization — Production Instructions v5.docx`, preserving existing correct behavior and changing only verified gaps. The release must reduce avoidable review without allowing unsupported vehicle, fitment, side, part, restricted-term, MPN, length, or SKU claims.

## Authoritative policy

- Production Instructions v5 is the baseline.
- Enabled UI configuration remains authoritative where v5 makes behavior configurable.
- Two later user-approved overrides remain binding:
  - A Needs Review result may write its safe proposed draft to `Item Title`; source `Title` remains unchanged.
  - A compliant retained existing title is Completed with a concise retention explanation.
- The superseded v2 Airbag lock is removed. Airbags use the normal evidence-driven pipeline.

## Goals

- Apply v5 consistently across Playground and automation.
- Keep one semantic AI decision per listing.
- Restrict code enforcement to objective/configuration contracts.
- Preserve supported advertised scope and buyer-critical information.
- Make behavior reproducible across installations.
- Establish measurable release acceptance instead of record-by-record prompt tuning.

## Non-goals

- No IPN-specific patches.
- No external live fitment lookup.
- No second semantic AI reviewer.
- No redesign of unrelated automations or UI areas.
- No automatic mutation of client configuration merely to satisfy tests.

## Existing behavior to preserve

- Canonical listing context and evidence IDs.
- Dynamic Source Priority, Terminology, Synonyms, Prefix, Category, Restricted Terms, Title Structure, Flag Reasons, and System Rules.
- Prefix 300 Engine classification.
- Narrow complete-transmission identity classification that excludes modules, valve bodies, and generic parts.
- Configured title assembly, canonical vehicle binding, 80-character runtime count, SKU once at end, and prefix-257 `#SKU`.
- AI Evidence Check and Never Introduce restricted-term behavior.
- Manual override protection, request/response/result JSONL diagnostics, and concise notes.
- Existing automated regression coverage that remains compatible with v5.

## Required behavior changes

### Airbags

- Remove Phase 7.4 Airbag skip/lock behavior and its bypass status from the active pipeline.
- Process Airbags normally using explicit evidence.
- Do not infer side from possessive or vehicle-context wording.

### Canonical side wording

- AI selects side only from supplied evidence.
- Runtime binds a supported driver/left family to `Driver Left LH` and passenger/right to `Passenger Right RH`.
- Placement remains separate and is preserved when material.
- An unresolved material opposite-side conflict remains Needs Review.

### Specialized family classification

- Prefix 300 remains Engine authority.
- Recognize genuine 400-series complete transmissions without classifying transmission modules, valve bodies, or parts as assemblies.
- Trusted exact part identity remains valid family evidence.

### Expected specialized details

- Engine size/code/VIN and transmission code/speed/drivetrain remain conditional fields.
- AI must decide whether an unavailable value is non-applicable, safely optional, or genuinely expected/material.
- Only an unresolved expected/material value creates the applicable v5 review reason.

### Contract and prompt consolidation

- Keep one final semantic disposition and one normal AI call.
- Keep transport/schema retry separate from semantic retry.
- Remove dormant semantic correction/reviewer paths after equivalent coverage exists.
- Send only applicable rules and relevant evidence, without repeated policy text.
- Preserve the same v5 behavior while reducing prompt size.

### Configuration portability

- Add versioned export/import for the complete Title Optimization configuration.
- Validate imports atomically and preserve a backup.
- Display and log an active configuration digest.
- Ensure Playground and automation identify the same snapshot.

### Evaluation and release gate

- Add a no-write benchmark runner for a fixed representative dataset.
- Evaluate mandatory facts, forbidden claims, status, length, SKU, structure, and approved title variants.
- Release requires zero unsupported identity/fitment/side claims, zero prohibited terms, zero Completed titles over 80, correct SKU placement, no manual-override changes, and no regression on approved cases.

### Observability and operations

- Add run/config identifiers and aggregate outcome counts.
- Add log retention/rotation without logging credentials.
- Keep Airtable notes concise while retaining full local diagnostics.
- Separate Phase 7.4 changes from unrelated work before release.
- Verify the packaged app and a second-PC configuration import before handover.

## Implementation approach

Use incremental, test-first changes against the existing architecture. Before each change, prove whether the behavior already exists. Reuse it when correct; add or modify code only for a failing v5 case. Do not bundle unrelated refactors.

## Acceptance

- Focused Phase 7.4 and full automated suites pass.
- `git diff --check` passes for the release change set.
- The packaged application passes smoke testing.
- A fixed no-write benchmark meets the release thresholds.
- A Sandbox write pilot succeeds.
- The final representative batch is reviewed for both false Completed and avoidable Needs Review outcomes.

## Approaches considered

1. Strictly revert to every v5 output behavior. Rejected because two later user-approved writeback/retention decisions intentionally supersede v5.
2. Use v5 plus explicitly documented later overrides. Selected because it preserves current approved workflow while removing accidental legacy behavior.
3. Patch only the latest failing records. Rejected because it would continue the record-specific regression cycle.

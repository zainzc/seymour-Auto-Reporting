# Phase 7.4 segment contract v3

This follow-up addresses the failures in the 2026-11-11 11:18 saved run. No IPN-specific conditions are used.

## Contract

- AI chooses vehicle identity once in vehicleDecision, supported side once in sideDecision, and editable product/fitment/descriptor/MPN units only.
- Runtime-owned Year, Make, Model, Side, SKU, required literal, and authoritative Prefix Part are not independently returned as title segments. This removes the path where a qualifier was hidden in Model or Year and then overwritten.
- Editable fields have listing-specific schema branches and segment-role descriptions. Core product and primary MPN slots accept one unit. Approved MPN choices come from structured authoritative values, not the source title alone.
- Material and explicit-source-qualifier decisions reference exact units through titleUnitRefs, rather than producing a second wording. Runtime derives the rendered representation from those references.
- Included mandatory material references are protected from optional removal. If a referenced fact was mistakenly placed in an omitted segment, only the referenced units are selected; unrelated omitted content stays omitted.
- Runtime-owned slots are populated before both the retain check and assembly, so valid retained titles are not forced into rewrites by missing duplicate AI identity fields.
- Missing references are not silently accepted as Completed. Older prose-based responses remain supported through a compatibility path, but ambiguous association is not treated as proof of a fact.
- Optional details have no automatic source-title preference. AI assesses evidence, item applicability and buyer value under applicable UI rules. Required material preservation remains unchanged.

## Rendering fixes

- Legacy selected qualifiers are moved to the declared material destination before identity binding can erase them.
- Audit wording cannot be pasted over already represented complete units. Missing positive context can be reconciled in place without repeating the entire qualifier paragraph; genuinely absent restrictions remain preserved.
- Deduplication preserves polarity and whole-unit relationships. Scattered position/configuration words cannot establish a different combined fact.
- AI-supplied canonical wording can remove repeated configured product aliases when the remaining words are only configured alias vocabulary and material/literal invariants remain intact.
- Historical bundled alternative MPNs are reduced to one approved primary, rather than creating avoidable length that removes the whole bundle.
- Separate advertised ranges are exposed as ambiguous. A different donor/model field cannot inherit the original model's advertised multi-year range without supporting application evidence.
- Changed titles cannot report that the old title was retained. The extracted qualifier checklist is explicitly non-exhaustive.

## Verification boundary

Automated tests include the transmission detail loss, duplicate qualifier repair, malformed terminology replacement, bundled MPN, disjoint years, mixed model/range, unit references into omitted segments, and preservation of genuinely absent negative material facts.

Offline saved-response replay tests rendering only. It does not establish how a fresh model follows v3 instructions. No live model calls, Airtable changes, publishing, model changes or additional semantic reviewer calls were made during this implementation. A fresh controlled sample and held-out evaluation remain necessary; zero errors or zero length reviews are not promised.

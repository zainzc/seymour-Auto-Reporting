# Minimal Title Planning Design

## Intent

Phase 7.4 must make the AI design a truthful title inside the actual 80-character budget before runtime assembly. Runtime optional removal remains a fallback, not the normal optimization strategy.

## Required behavior

- Apply only the enabled UI rules applicable to the current listing.
- Reserve runtime-rendered identity, configured literals, authoritative Prefix Rule wording, canonical side, spaces, and final SKU before selecting editable wording.
- Select required identity and material fitment facts first.
- Optional facts have no fixed count limit, but each selected optional fact must be evidence-supported, applicable, useful to buyer identification or search, nonredundant, and able to fit the remaining budget.
- Evaluate optional facts one at a time and stop adding them when the next candidate would exceed 80 characters.
- Do not select optional facts merely because they are available in evidence or the existing title.
- Return concise complete-unit renderings. Required facts do not make every synonym or explanatory word mandatory.
- Keep the runtime one-unit-at-a-time removal and AI-approved short rendering as defensive fallbacks.
- Genuine unresolved material conflicts and truthful mandatory titles that cannot fit may still require review.

## Non-goals

- No IPN- or category-specific patch.
- No fixed maximum number of optional facts.
- No additional AI call.
- No relaxation of UI rules, evidence requirements, SKU placement, or the 80-character maximum.

## Approach

Keep the existing one-call fact-plan plus deterministic renderer architecture. Tighten the prompt contract and its tests so the AI performs budget-aware minimal selection first; do not redesign the response schema in this focused change.

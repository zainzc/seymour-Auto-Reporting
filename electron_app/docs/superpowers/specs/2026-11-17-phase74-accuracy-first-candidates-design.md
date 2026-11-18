# Phase 7.4 Accuracy-First Candidate Contract

## Intent

Improve semantic title quality without returning to broad deterministic title generation or increasing avoidable Needs Review decisions. Important identity, side, placement, fitment restrictions, and configuration must never be removed merely to shorten a title. Optional content is removable only when omission cannot affect buyer selection.

## Architecture

The AI returns two finished titles in one call. `BEST` is the authoritative optimized title and `SAFE_FALLBACK` is an emergency compact title. Runtime always prefers a mechanically valid BEST and uses SAFE_FALLBACK only when BEST fails objective checks such as the 80-character limit or SKU placement. Runtime no longer ranks candidates from optional metadata.

The selected application owns year, make, model, and one canonical product identity. These concepts must not be duplicated in required or optional facts. Required facts contain only material buyer-selection qualifiers. Side is required when evidence establishes a side-specific product; placement is separate only when it adds distinct meaning. Optional facts must be evidenced, useful, nonredundant, and safe to omit.

## Mandatory behavior

- Follow selected Title Structure order in both titles.
- Use one canonical product identity exactly once; never stack acronym and expansion.
- Preserve all required material qualifiers in BEST and SAFE_FALLBACK.
- Remove optional facts one at a time, lowest buyer value first, only when length requires it.
- Preserve meaningful supported source-title optionals ahead of new enrichment when space permits.
- Never narrow or change the advertised application merely to fit 80 characters.
- Keep objective evidence-ID, restricted-term, application, year-scope, SKU, and length checks.
- Review only genuine unresolved semantic blockers or when no truthful fallback fits.

## Non-goals

- No second AI call.
- No code-generated final title.
- No broad keyword validator.
- No IPN-specific exceptions.

## Success evidence

- BEST wins over a shorter fallback when both are mechanically valid.
- Over-limit BEST falls back to SAFE_FALLBACK.
- Candidate selection does not depend on optional IDs.
- Prompt explicitly prohibits identity aliases in required/optional facts.
- Prompt protects side and other material qualifiers from length reduction.
- Existing runtime and full regression suites remain green.

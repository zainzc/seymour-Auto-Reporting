# Phase 7.4 Batch-Audit Corrections Design

## Intent

Correct the root causes found in the 2026-11-16 twenty-record run without adding another semantic code validator or another AI call. The pipeline must keep one AI request, preserve the client-configured UI rules, reduce avoidable reviews, and avoid silently changing the advertised application or supported year scope.

## Selected approach

Use a smaller, listing-relevant prompt contract and keep runtime validation mechanical. Terminology, synonym, and restricted-term rules are sent only when their configured term/scope is relevant to the listing evidence; global never-introduce rules remain active. AI remains responsible for semantic title completeness. Runtime validates evidence references, selected application, advertised year scope, restricted claims, 80 characters, and SKU placement, but no longer rejects a title merely because AI omitted a duplicate `includedRequiredFactIds` audit reference.

## Alternatives considered

- Keep all rules and strengthen prompt wording: rejected because the audited prompts remained 11k-33k tokens and unrelated rules diluted the decision.
- Add deterministic keyword coverage for every required fact: rejected because wording equivalence and combined phrases recreate false reviews.
- Add a second reviewer call: rejected because the user requires one AI request per listing.

## Required behavior

- Preserve the advertised vehicle and supported year scope unless stronger supplied evidence explicitly establishes a correction.
- Treat disconnected advertised year groups as unresolved application scope instead of silently narrowing to one donor/structured year.
- BEST and SAFE_FALLBACK must each be independently usable. Runtime may select either after objective checks.
- Candidate semantic completeness is owned by AI's single final disposition; duplicate ID-list mismatches are diagnostic only.
- Review notes are one concise user-facing sentence.
- No change to the hard 80-character limit, SKU-at-end rule, configured prohibited terms, or evidence-ID validation.

## Success criteria

- The observed false `required-fact-coverage` reviews no longer occur.
- Unrelated terminology/synonym/restricted rules are absent from the prompt payload.
- Disconnected existing year scopes cannot silently become a single year.
- Over-80 BEST can fall back to a valid SAFE_FALLBACK without review.
- Existing regression tests and new batch-derived tests pass.

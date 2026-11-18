# Phase 7.4 Single-Title Contract Design

## Intent

Remove contradictory duplicate AI representations that turn usable titles into false Needs Review decisions, while preserving evidence safety, UI rules, the 80-character maximum, and SKU placement.

## Goals

- AI selects one advertised application scope backed by one or more supplied fitment rows.
- AI returns one final title and one canonical representation for each required fact.
- Runtime performs objective checks only: nonblank title, 80 characters, SKU once at end, supplied evidence IDs, and configured restricted terms.
- Genuine unresolved semantic conflicts remain Needs Review.

## Non-goals

- Do not weaken configured UI rules.
- Do not infer fitment, side, materiality, or no-degrade in runtime code.
- Do not add a second AI call.

## Approaches

1. Continue patching the two-candidate V2 contract. Rejected because duplicated status, fact, token, candidate, and application representations caused recurring contradictions.
2. Let AI return an unstructured title. Rejected because evidence traceability and configured restricted-term decisions would be lost.
3. Use a single structured V3 decision. Selected because it preserves traceability with one semantic source of truth and leaves only objective mechanics to runtime.

## Contract

`selectedApplicationScope` contains the advertised year scope, make, model, product identity, supporting application row IDs, and evidence IDs. `requiredFacts` contains only `id`, canonical `titleText`, and evidence IDs. `finalTitle` is the only title candidate. `finalDisposition` and `blockingIssues` remain dependency-driven: Completed requires no blockers; Needs Review requires at least one genuine blocker.

Runtime does not compare selected scope with a single row and does not infer required tokens from prose. It confirms that referenced IDs exist and checks the final title's mechanics and configured restricted-term authorization.

## Compatibility

V1 and V2 parsing remains available for old fixtures and historical logs. New production prompts use V3.

# Scoped-Claim Title Architecture Design

## Goal

Produce evidence-grounded eBay titles that follow the applicable UI configuration, remain within 80 characters whenever a safe title is possible, and use Needs Review only for conflicts that genuinely require human judgment.

## Decisions

- Use one AI request per listing.
- AI owns semantic decisions: advertised application, product identity, claim applicability, importance, concise wording, and genuine blockers.
- Runtime owns deterministic mechanics: configured order, whitespace, semantic alias suppression using AI metadata, exact SKU suffix, optional admission, approved compaction, and character counting.
- Existing Title is trusted starting evidence and a priority signal, but not sole verification.
- UI rules are authoritative and only applicable rules are sent.
- Runtime must never infer automotive compatibility with keyword heuristics.

## Evidence And Application Scope

Each fitment application retains a stable application ID and its own year/make/model/qualifiers. Claims returned by AI carry evidence IDs plus applicable application IDs and year scopes. Alternative applications cannot contribute qualifiers to the selected advertised application. A qualifier restricted to part of a combined continuous range remains year-scoped and cannot be rendered globally.

## Claim Contract

Every relevant claim is classified exactly once as `REQUIRED`, `OPTIONAL`, `NOT_APPLICABLE`, or `BLOCKING`. A claim includes canonical text, optional concise text, evidence IDs, application IDs, year scope, semantic aliases, importance, and reason. Source-title presence raises priority only after independent evidence verifies the claim.

`BLOCKING` is reserved for unresolved material contradictions. Final status is derived from blocking claims and objective mechanical failure, never from an independent AI status that can contradict its own decisions.

## Title Planning

AI selects one supported advertised application, one canonical product identity, canonical side/placement, and atomic claims. It populates required configured segments first, reserves the exact SKU suffix, and proposes only useful verified optional facts. It provides concise alternatives for verbose required units without changing codes, dates, negations, scope, or buyer meaning.

## Rendering And Budget

Runtime renders configured segments in UI order. It first builds required units plus SKU, semantically removes duplicate aliases declared by AI, and applies safe concise alternatives one at a time only when needed. It then attempts optional units one at a time in configured importance order, rerendering and recounting after each addition. Optional omission never causes Needs Review. If the required baseline remains above 80 after all approved compactions, Needs Review is appropriate and the best draft is still written.

## Status And Notes

- Any genuine `BLOCKING` claim: Needs Review.
- Required baseline still above 80: Needs Review.
- Exact SKU cannot be rendered once at the end: Needs Review.
- Otherwise: Completed.

Notes contain only the blocking issue or a concise completion summary. Item Title receives the best draft for both Completed and Needs Review; original Title is never overwritten.

## Diagnostics

Persist the source snapshot, applicable UI rules, scoped claims, selected application, AI response, required baseline, each compaction and optional admission, final title/count, blockers, and status in the existing JSONL diagnostics.

## Acceptance Cases

- ED6 and ED8 alternative applications are never merged into one global qualifier.
- A 2019-only LWB/3.3L restriction is not presented as applying to 2017-2019.
- Canonical side is rendered once; `Driver Left LH Front Driver` cannot occur.
- Verbose required radio wording uses an evidence-safe concise alternative before an overlength review.
- An AI response containing a blocking claim cannot complete.
- Optional MPN or descriptors are admitted sequentially only while the rendered title remains within 80 characters.
- Applicable UI structures and terminology remain dynamic; future UI changes require no code mapping.

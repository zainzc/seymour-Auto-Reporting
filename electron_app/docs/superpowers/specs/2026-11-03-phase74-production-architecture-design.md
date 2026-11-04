# Phase 7.4 Production Architecture Design

## Intent

Make eBay title optimization predictable, config-driven, and safe for large batches. The pipeline must improve supported titles with few avoidable reviews, without silently changing advertised vehicle identity, widening year scope, inventing details, or bypassing the client's UI rules.

## Binding client policy

- Never guess make, model, year, side, or part identity.
- Preserve an existing advertised vehicle and year scope when supplied evidence supports it.
- Wider compatibility is evidence, not permission to widen the advertised title.
- Use the configured Title Structure and applicable UI rules.
- Keep titles at or below 80 characters and place the verified SKU exactly once at the end.
- Preserve model identity exactly unless an approved terminology mapping authorizes normalization.
- Needs Review is reserved for unresolved material uncertainty, unavailable SKU, an impossible safety/configuration rule, unusable AI output, or a truthful title that cannot fit within 80 characters.
- Airbag source titles remain locked.

## Architecture

The production flow has three authorities:

1. `CanonicalListingContext`: deterministic evidence preparation and applicable UI configuration.
2. One AI semantic decision: application selection, part wording, qualifier importance, optional enrichment, and final semantic disposition.
3. Deterministic assembly/mechanics: canonical vehicle tuple, configured segment order, restricted configured terms, 80 characters, and SKU.

No later semantic reviewer or correction call may reinterpret a valid first AI response. Transport/schema failure may receive one retry without changing evidence or policy.

## Canonical context

The context records values as `VERIFIED`, `CONFLICTING`, `UNAVAILABLE`, or `OPTIONAL`. It includes existing advertised scope, eligible fitment rows, source winners, specific part identity, side evidence, MPN, SKU, selected structure, applicable rule IDs, conflicts, and evidence IDs.

Year, make, and model are one vehicle tuple. They cannot be independently mixed. The existing advertised scope binds the tuple when eligible evidence supports it.

## AI contract

AI returns one `finalDisposition`: `COMPLETED` or `NEEDS_REVIEW`. Blocking issues must agree with it. Qualifiers use `INCLUDED`, `SAFE_TO_OMIT`, `BLOCKING`, or `NOT_APPLICABLE`. A qualifier that changes buyer selection cannot be `SAFE_TO_OMIT`.

The AI returns semantic segment choices only. It does not own SKU placement, character counting, configured order, or canonical vehicle tuple insertion.

## Runtime enforcement

Code enforces only objective or contract-level facts:

- nonblank assembled title;
- canonical year/make/model tuple;
- configured required segments and order;
- supported evidence IDs;
- configured prohibited/evidence-required terms;
- buyer-selection qualifier contract consistency;
- title length at most 80;
- SKU exactly once at the end.

Legacy keyword heuristics and duplicated semantic review gates cannot change an otherwise consistent AI disposition.

## Observability

Each listing log records canonical context, applicable UI rule IDs, exact request/response, selected fitment rows, canonical bindings, assembled title, character count, omitted optional segments, objective failures, and final disposition. Airtable notes remain at most two concise sentences.

## Release gate

The implementation is ready for a production pilot only after the complete automated suite passes and a fixed representative evaluation batch confirms: no unsupported vehicle changes, no unsupported year widening, no over-80 titles, correct SKU placement, no prohibited configured terms, and no avoidable structure-only reviews.


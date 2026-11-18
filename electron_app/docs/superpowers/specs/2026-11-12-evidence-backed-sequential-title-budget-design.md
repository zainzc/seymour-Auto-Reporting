# Evidence-Backed Sequential Title Budget Design

## Intent

Generate accurate eBay titles that follow the applicable UI Title Structure, preserve required buyer-critical facts, use remaining space for valuable verified optional facts, and normally finish within the 80-character limit without runtime review.

## Goals

- Follow the selected UI Title Structure in its configured order.
- Reserve the exact rendered SKU ending before selecting optional content.
- Require the AI to identify atomic required facts and rank atomic optional facts.
- Prefer useful optional facts already present in the source title, but only after trusted evidence verifies them.
- Add optional facts one at a time and remeasure the complete rendered title after each addition.
- Stop before the next optional fact would exceed 80 characters.
- Preserve material fitment and product identity even when that requires Needs Review.
- Keep runtime code as the objective mechanical authority for rendering, SKU placement, and character count.

## Non-Goals

- Do not introduce a second AI call.
- Do not impose a fixed maximum number of optional facts.
- Do not treat the source title alone as authorization for side, MPN, fitment, or another critical fact.
- Do not redesign source resolution, category matching, prefix matching, restricted terms, or title structures.

## Anti-Goals

- Do not concatenate every available evidence detail.
- Do not remove required fitment merely to obtain Completed status.
- Do not let an AI-estimated character count override the actual rendered count.
- Do not create Needs Review for an optional fact that simply did not fit.

## Approaches Considered

### AI-only budgeting

The AI would provide a complete title plan expected to fit within 80 characters. This is simpler, but existing runs show that deterministic terminology, prefix rules, and structure rendering can make the actual title longer than the AI planned.

### Evidence-backed sequential runtime budgeting — selected

The AI supplies required facts and ranked optional facts. Runtime renders the required title using the applicable UI structure, then tentatively adds each optional fact in priority order and keeps it only when the complete title remains within 80 characters. This preserves AI semantic judgment and gives code exact mechanical control.

## Behavior

1. Resolve applicable UI rules and the selected Title Structure as today.
2. Reserve the verified SKU in its exact configured format at the end.
3. AI classifies evidence-backed atomic content units as required or optional.
4. Required means omitting the fact would change product identity, supported fitment, or another applicable UI requirement.
5. Optional facts receive a semantic priority based on buyer value, evidence strength, source-title presence, and nonredundancy.
6. Source-title presence raises priority only after the fact is verified by an approved source.
7. Runtime renders required segments in configured structure order and measures the actual title.
8. Runtime evaluates optional facts one at a time in AI priority order. After each tentative addition it rerenders and remeasures the complete title.
9. An optional fact is retained only when the rendered title remains at or below 80 characters. A rejected optional is logged as omitted-for-budget and does not cause Needs Review.
10. If the required-only title exceeds 80 characters, runtime may use an AI-provided evidence-equivalent short form for a required atomic fact. If no safe required-only rendering fits, the listing remains Needs Review.
11. Final code checks remain objective: nonblank title, configured required segments, prohibited/evidence-controlled terms, SKU exactly once at the end, and at most 80 characters.

## Diagnostics

For every optional fact, diagnostics record its evidence IDs, source-title presence, priority, tentative rendered length, and final outcome (`INCLUDED` or `OMITTED_FOR_BUDGET`). Required facts and any applied short forms are also recorded.

## Verification

Regression tests will cover:

- required segments appearing in configured UI order;
- source-title optionals being prioritized only when independently verified;
- optional facts admitted one at a time until the budget is exhausted;
- no review caused solely by an optional fact that does not fit;
- deterministic rendering changes being included in every length calculation;
- required fitment never being removed as an optional;
- required-only over-limit titles remaining Needs Review when no safe short form exists;
- representative failures from IPNs `638-04618`, `638-11399`, `241-13204`, and `440-10130`.

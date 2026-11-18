# Phase 7.4 title pipeline: architecture and production-readiness review

Date: 2026-11-11. Review only; no production behavior changed during this audit.

## Scope and evidence

- Current local source resolution, rule selection, canonical context, prompt builder, dynamic response schema/parser, segment assembly, title checks, runtime decision, logging, and Phase 7.4 writeback.
- Actual client document: `D:\Downloads OCT\eBay Title Optimization — Production Instructions v5.docx`, reopened and read in this audit.
- Later user-approved policies take precedence: review drafts may be written to Item Title, valid retained titles are Completed, AI Evidence Check does not require a separate human approval, and normal generation uses one call with semantic reviewer disabled.
- Saved run: `phase74-ai-requests-2026-11-11T09-50-51-927Z-23356.jsonl`: 100 requests, 100 responses, 100 runtime results; 64 Completed, 36 Needs Review. Its decisions predate the most recent local fixes and optional-selection instructions. It is historical evidence, not a live evaluation of current code.
- Current regression suite: 731 tests, 710 passed, 21 skipped, zero failures. Passing software tests does not certify semantic accuracy on unseen listings.
- Synthetic reproductions below test current code without API calls or Airtable writes. They establish reachable defects, not how often the model produces those inputs.

## Actual current flow

1. Phase 7.4 reads listing/master data and UI configuration.
2. Source resolution cleans structured values and selected legacy evidence, assigns configured source priorities, resolves fields, and retains alternative values/conflicts.
3. Classification and rule selection choose structure, prefix replacement, terminology, category priorities, synonyms, restricted terms, flag reasons, and System Rules.
4. Fitment selection constructs eligible applications and advertised scope; canonical context packages identity, provenance, allowed years, and applicable rule IDs.
5. Prompt builder sends policies, evidence, applicable configuration, existing title and description data. The evaluator generates a listing-specific JSON Schema.
6. One normal AI request returns vehicle/product decisions, qualifier assessments, category/restricted-term decisions, title action, segment values/content units, shorter alternatives, audit fields, notes, and descriptions.
7. Parsing synthesizes blockers from several returned semantic fields. Some contradictory fields become diagnostics rather than blockers.
8. Assembly can retain the source title or bind identity, replace terminology, normalize side, deduplicate units, remove optional units, apply shorter alternatives, and append SKU.
9. The default so-called mechanical validator also verifies vehicle evidence. Rule-contract checks can add failures for restricted claims and included qualifiers.
10. Runtime selects Completed or Needs Review, formats notes, and exposes a draft for review records. Semantic correction/compression/reviewer branches exist but are hard-disabled.
11. Phase 7.4 accumulates updates and PATCHes Airtable in batches of ten after processing. Logged runtime results precede confirmed Airtable persistence.

## Verdict

Keep the one-call, AI-selected-facts plus code-assembled-title architecture. Do not replace the entire application or switch back to unrestricted final-title generation.

The critical problem is overlapping ownership: the same meaning is independently expressed in several AI fields and then reinterpreted by parser, renderer, and validator. Prompt additions alone cannot repair unsafe transformations in code. Current local code is not yet ready for an unconditional production handover.

## Findings and recommended changes

### 1. Critical: compaction can reverse meaning

Location: `titleOptimizationTitleAssemblyService.js`, shorter-unit loop near line 593.

Reproduction: required unit `Without Power Folding`, with AI `shortText: Power Folding`, is accepted when the title is over 80. Diagnostics record `factPreserved: true`. The code checks length and configured must-preserve terms, not whether the alternative preserves the same fact.

Change: stop treating arbitrary alternative prose as proven equivalent. Represent a fact once, with its supported approved renderings and explicit scope/polarity. AI makes the semantic equivalence decision in the same call. Code selects an approved rendering and logs it as AI-declared equivalent, not independently verified. Until that contract exists, disable this unsafe path or limit it to exact configured equivalents. This is not a request for a broad keyword-based fitment validator.

### 2. Critical: duplicate removal can conceal contradictions

Location: `titleOptimizationTitleAssemblyService.js`, `seenUnits` loop near line 500.

Reproduction: required units `Without Sunroof` and `Sunroof` become `Without Sunroof`; the contradictory positive assertion disappears under substring deduplication. This may hide an upstream semantic conflict.

Change: deduplicate by shared fact identity and equivalent rendering, not substring containment. Preserve configured side canonicalization, but do not generalize it into deleting conflicting fact variants. The AI must resolve contradictory assertions from evidence/source priority; code must not silently choose one.

### 3. High: UI conditions are not fully executed

Locations: `titleOptimizationRuntimeRuleResolutionService.js:154`, `titleOptimizationTitleAssemblyService.js:80`, `titleOptimizationTerminologyRulesService.js` seed definitions.

`context-verified` rule selection checks whether the source term occurs in context. Seeded rules contain `conditionConfig.criterion`, `whenVerified`, and `otherwise`, but the renderer does not evaluate that decision; it applies replacement text. `Anti-Lock Brake Part` needs a verified Pump-vs-Module choice, not just source-phrase presence. `Coil / Ignitor` similarly requires identity confirmation. Renderer replacement handling also only implements `replace`; generic `remove` behavior relies on other layers.

Change: compile rule applicability and condition outcomes once. Supply the AI with permitted conditional alternatives and evidence; bind its supported condition decision to the renderer. Keep unconditional rules deterministic. Test each configured condition, remove action, disabled rule, scope, and fallback.

### 4. High: displayed canonical certainty can be false

Location: `titleOptimizationCanonicalContextService.js:75`.

Reproduction: source advertises 2000-2010 but eligible evidence covers only 2005-2006. `advertisedYearScope.state` still says VERIFIED, while allowed scopes contain only 2005-2006 and preferred scope is null.

Change: distinguish ADVERTISED from VERIFIED, UNSUPPORTED and UNAVAILABLE. Attach actual supporting row IDs. Never label source text verified solely because it exists. Keep donor year separate from advertised compatibility.

### 5. High: weaker-source disagreement is labeled like an unresolved conflict

Locations: `titleOptimizationRuntimeSourceResolutionService.js:797`, `titleOptimizationCanonicalContextService.js:37`.

Source resolution selects a priority winner but records any different lower-ranked value as conflict. Canonical context then labels the field CONFLICTING whenever that conflict record exists, without distinguishing resolved lower-priority disagreement from equal-authority unresolved conflict.

Change: represent RESOLVED_WITH_ALTERNATIVES versus UNRESOLVED_MATERIAL_CONFLICT. Keep all alternatives and provenance, but tell the AI whether the configured hierarchy already resolved them. Do not automatically mark every disagreement safe: specificity and application scope still matter.

### 6. High: fact ownership is duplicated in the output

Locations: evaluator runtime schema/parser and prompt builder.

The same fact can appear in segment value, contentUnits, compactValue, productDecision, explicitQualifierDecisions, materialRestrictions, sideDecision, coverage, self-audit and finalDisposition. Observed contradictions include Completed with a selected qualifier omitted or marked unsafe to omit.

Change: use one selected-fact collection. Each fact has ID, value, evidence IDs, applicability, required/optional role, scope, selected/omitted decision, and approved rendering. Segments reference those facts. Derive repeated audit fields internally or retire them under a versioned contract. Keep one final semantic decision and genuine blockers.

### 7. High: unsafe omission contradictions are deliberately diagnostic

Locations: `phase4AiEvaluatorService.js:1920`, `titleOptimizationRuleContractService.js:210` and self-audit warning paths.

SAFE_TO_OMIT paired with CHANGES_SELECTION can survive as Completed. The latest saved run includes this contradiction. Category details declared unverified but used also generate warnings. This lowers review counts but does not establish safety.

Change: prevent contradictory combinations in the output contract instead of converting every metadata problem into review. An optional fact is safe to omit by definition; an unresolved material restriction is not optional. Keep incomplete duplicate audit metadata diagnostic, while requiring actual selected facts and blockers to agree. No separate reviewer call is necessary.

### 8. High: length budgeting happens before final wording is fully determined

Locations: prompt titleBudget, terminology/side binding, unit compaction loops.

The saved run has 23 titles over 80, including verbose required synonyms, duplicated side, and expanded terminology. An optional-removal pass cannot fix a title when AI labels everything required. Some segments/units also cease to align after transformations, causing reduction paths to be skipped.

Change: compile configured literal, terminology, side and SKU rendering before AI selection where deterministic. Ask AI for a minimal complete required title, then rank only useful optional facts. Normalize each selected fact once; use the same renderer for budget and final title. Preserve one-removal/recount/stop behavior. Do not promise zero reviews when essential truthful content cannot fit.

### 9. High: removal order depends on parsing UI prose

Location: `titleOptimizationContentUnitsService.js`, `removalRank`.

SR-08 ordering is extracted using numbered text and keywords. Editing equivalent wording can change executable behavior; missing matches fall back to numeric priorities, including MPN-first behavior.

Change: store a structured removal-order list in configuration; keep human-readable rule text as its explanation. Validate/import the structured policy and log the effective order. Preserve the client's order: synonyms, redundant duplication, filler, optional MPN, trailing non-fitment descriptors.

### 10. High: vehicle validation remains a separate semantic authority

Locations: `titleOptimizationAiDecisionService.js:16`, `titleOptimizationVehicleDecisionService.js`.

The function called mechanical validation parses make/model/year support and can escalate AI Completed. It uses text/token matching, continuous coverage, candidate selection and fallback logic. Seven saved-run records hit vehicle evidence validation; they require individual distinction between real evidence gaps and normalization failures.

Change: keep objective evidence-ID existence and structured year coverage, but compare normalized identity IDs and approved equivalents instead of repeatedly interpreting prose. AI resolves ambiguous application meaning; code validates the supplied selected references. Make the responsibility explicit rather than describing this validator as length/SKU only.

### 11. High: preferred structure can conflict with preservation

The v5 structure is preferred and accuracy outranks structure. A transmission structure without a displacement segment can cause AI to omit source-title 2.4L even when there is ample room. The saved `400-05004` result demonstrates this loss.

Change: support material facts within an appropriate configured field segment, without requiring one UI segment per fact. If a genuinely mandatory configured structure cannot represent necessary information, identify a configuration issue, not a generic product-data problem. Do not silently lose a fact to satisfy ordering.

### 12. High: category and restricted-term evidence do not have identical guarantees

Restricted-term checking already rejects warranty-as-Tested and existing-title-only authorization. Category unverified-use checking is weaker. Additional prompt strength helps, but a cited row ID existing does not itself establish support for every attached fact.

Change: attach evidence to the single fact decision and let AI assess meaning. Populate quoted evidence from canonical source rows, not AI paraphrases. Preserve configured Prefix Rule authority as distinct from Category priority candidates. Unsupported optional claims should be omitted, not escalated just because optional corroboration is absent. Do not relax actual v5 claim restrictions accidentally.

### 13. Medium: prompt is large and policy is repeated

Saved run: model `gpt-5.1`; messages average 75,086 characters, range 68,296-92,031; usage averages 18,130 prompt tokens and 1,840 completion tokens. These measurements are for that run, not the newly edited prompt. Size alone does not prove the cause of any individual error.

Instructions are repeated across stable policy, evidence policy, System Rules, title policy, workflow steps, no-degrade context and later instruction additions. A workflow sentence about narrowing scope while preserving existing scope is difficult to apply consistently.

Change: one concise executable policy, one applicable-rule table, one deduplicated evidence collection, one output contract. Keep structured provenance and material qualifiers; do not truncate important evidence simply to hit a token target. Measure behavior before and after simplification.

### 14. Medium: retaining and rewriting have different rendering paths

Assembly has an early exact-retention return, while rewrite applies multiple transformations. Notes also combine generated claims with post-assembly changes. Recent local corrections address some contradictory notes, but raw retained-vs-rewritten paths remain distinct.

Change: evaluate both using the same fact/constraint contract; preserve original bytes when legitimately retained. Derive action labels from actual output equality. Keep AI's concise semantic explanation only when it agrees with the action and rendered result. Do not force rewrites to increase rewrite counts.

### 15. Medium: legacy decision and retry paths obscure the production path

`titleOptimizationRuntimeService.js` retains substantial semantic repair/compression/reviewer code behind constant false switches. Older direct-title/legacy-validator contracts remain in the codebase for compatibility.

Change: after regression coverage, remove or clearly isolate unreachable production branches and version legacy response adapters. Keep bounded transport/schema recovery separate. Do not enable extra semantic calls by accident during cleanup.

### 16. Medium: process success is logged before write success

Locations: `phase74TitleDescriptionService.js:1215`, `1397`.

A runtime result is logged before Airtable PATCH batches. Updates wait until all processing finishes. A later write failure can leave the run log's generated title/status different from persisted Airtable data. Delayed visibility also makes troubleshooting harder.

Change: retain generation logs but add explicit persistence events and per-record success/failure. Consider bounded incremental flushing with checkpoint/resume; this is an operational change and should be tested separately from semantic changes. Preserve manual override checks and prevent overlapping/stale writes before enabling it.

### 17. Medium: cross-PC reproduction lacks a complete build identity

Configuration digest and request payloads are useful, but do not establish that two PCs executed the same parser/renderer build. A local replay already produces a shorter result than one saved deployed output; this is a discrepancy, not proof of the exact cause.

Change: log app version, build/commit, contract version, renderer version, prompt digest, configuration digest, model ID and effective request settings together. Snapshot configuration consistently for a run. Confirm deployment identity before interpreting a rerun as evidence about a patch.

### 18. High release gap: no demonstrated labeled semantic acceptance gate

Many unit tests verify software behavior; an offline saved-response replay exists. Neither establishes that generated titles are accurate on unseen inventory, or that review precision is acceptable. Completion percentage alone rewards false completion.

Change: maintain representative approved cases plus a held-out set. Evaluate the original and final title against mandatory facts, forbidden claims, scope, status and rule applicability. Include contradictory sources, negation, date/year splits, all three structures, missing values, overrides and idempotency. Measure false Completed, avoidable Needs Review, degradation, length, cost and persistence failures separately. Use live one-call generation only for explicit no-write evaluation; no per-listing production reviewer is required.

## What to retain

- One normal semantic AI call and structured output.
- Dynamic UI configuration and exact applicable Prefix Rule authority.
- AI selection of supported product/application meaning and materiality.
- Deterministic assembly in configured order, SKU once at end, 80-character count.
- Incremental optional removal and whole-phrase protection.
- Manual override handling, original Title preservation, review drafts in Item Title under the later approved policy.
- Independent title/description failure handling and request/response/result logs.

## Target design, without a full rewrite

`UI snapshot + supplied evidence → compiled applicable rules and canonical evidence → one AI selected-fact plan → one renderer → objective contract checks → concise status/notes → confirmed Airtable write`

The AI owns semantic selection. Code owns rule applicability, approved rendering, bookkeeping and objective constraints. There must be one representation of each fact; code must not invent semantic equivalence during shortening or contradiction resolution during deduplication.

## Recommended sequence

1. Address unsafe compaction and contradiction-hiding deduplication first; add negative tests before implementation.
2. Correct canonical certainty, resolved disagreement labeling, and conditional terminology behavior.
3. Introduce a versioned single-fact output contract incrementally, keeping existing UI semantics.
4. Use the same normalized fact rendering for required-content budgeting, optional ranking and final assembly; make SR-08 order structured.
5. Consolidate prompt and isolate dormant/legacy paths after equivalence tests.
6. Add build/persistence traceability and a labeled benchmark; compare against baseline and held-out records before client handover.

Do not change model, relax safety rules, and refactor the contract at the same time. Model comparison is useful only on the same labeled cases and policy. No model change can fix a renderer that changes polarity or hides a contradiction.

## External technical references

- OpenAI Structured Outputs: schema adherence does not guarantee factual/semantic correctness: https://developers.openai.com/api/docs/guides/structured-outputs
- OpenAI Optimizing LLM Accuracy: evaluate context and prompt choices rather than assuming larger prompts improve accuracy: https://developers.openai.com/api/docs/guides/optimizing-llm-accuracy
- OpenAI Evaluation Best Practices: representative task-specific evaluation and continuous regression measurement: https://developers.openai.com/api/docs/guides/evaluation-best-practices

## Limits

No paid AI calls, live Airtable edits or publishing occurred. The whole 100-record result set informed aggregate behavior; this audit does not claim every Completed listing has been manually certified against all raw source fields. The latest prompt modifications have not yet been validated in a fresh live batch. Production readiness requires measured acceptance, not a test-count or prompt-strength assertion.

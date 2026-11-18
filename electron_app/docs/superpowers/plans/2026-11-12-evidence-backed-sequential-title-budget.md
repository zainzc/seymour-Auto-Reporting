# Evidence-Backed Sequential Title Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Phase 7.4 plan required configured title content first and admit evidence-backed optional facts sequentially only while the exact runtime rendering remains within 80 characters.

**Architecture:** Extend the existing AI output contract with source-title-presence metadata used only for optional ranking. Refactor the existing configured title assembler to render required units first, then tentatively add optional units in AI priority order while rerendering the full configured structure after each addition. Preserve the existing final mechanical checks and diagnostics.

**Tech Stack:** Node.js, Electron service modules, `node:test`, JSON-schema structured AI output

**Spec:** `docs/superpowers/specs/2026-11-12-evidence-backed-sequential-title-budget-design.md`

## Global Constraints

- Applicable enabled UI rules and configured Title Structure remain authoritative.
- The SKU appears exactly once at the end and is reserved before optional selection.
- Source-title presence raises optional priority only after trusted evidence verifies the fact.
- Required product identity and material fitment are never removed merely to fit optional content.
- Runtime 80-character counting is authoritative and no extra AI call is introduced.

## Review Focus

- Mixed required and optional units inside one configured segment must preserve required text and admit optionals independently.
- An optional source-title detail without trusted evidence must not be selected or prioritized.
- A high-priority optional that does not fit must not produce Needs Review.
- Deterministic terminology expansion must be included in every tentative length measurement.
- Required-only titles over 80 characters must still remain reviewable with complete diagnostics.

---

### Task 1: Align the AI planning contract

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: existing `titlePolicy.titlePlanning`, `titleSegments[].contentUnits[]`, and supplied evidence IDs.
- Produces: `contentUnits[].presentInSourceTitle: boolean` and policy instructions that prioritize verified source-title optionals after required content.

- [ ] **Step 1: Write failing prompt-contract tests**

Assert that optional policy prefers verified source-title details, does not treat source-title presence as verification, requires required-first budgeting, and exposes `presentInSourceTitle` in the output schema.

- [ ] **Step 2: Run the focused prompt tests and verify the expected failure**

Run: `node --test test/titleOptimizationRuntimePromptBuilder.test.js`

- [ ] **Step 3: Implement the minimal contract and prompt changes**

Remove the current “no source-title preference” conflict. Add source-title presence as a ranking signal only, preserve evidence requirements, and keep the single-call contract.

- [ ] **Step 4: Run the focused prompt tests**

Run: `node --test test/titleOptimizationRuntimePromptBuilder.test.js`
Expected: PASS

### Task 2: Assemble required-first and admit optionals sequentially

**Files:**
- Modify: `src/services/titleOptimizationContentUnitsService.js`
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`

**Interfaces:**
- Consumes: normalized content units with `required`, `retentionPriority`, `presentInSourceTitle`, evidence IDs, and configured segment order.
- Produces: an assembled title at most 80 characters when the required-only rendering fits, plus `optionalBudgetDecisions` diagnostics recording accepted and omitted optional units.

- [ ] **Step 1: Write failing assembler tests**

Cover required-first rendering, verified source-title optional priority, one-at-a-time full-title measurement, deterministic terminology expansion, no review caused by omitted optionals, and required-only over-limit behavior.

- [ ] **Step 2: Run the focused assembler tests and verify the expected failures**

Run: `node --test test/titleOptimizationTitleAssemblyService.test.js`

- [ ] **Step 3: Implement sequential optional admission**

Build a required-unit baseline, sort optional candidates by source-title presence then descending AI retention priority while retaining configured rendering order, tentatively add one candidate, rerender the complete title, retain it only at 80 characters or fewer, and record each decision. Keep the current removal/compaction path only as defensive fallback for legacy responses.

- [ ] **Step 4: Run focused assembler tests**

Run: `node --test test/titleOptimizationTitleAssemblyService.test.js`
Expected: PASS

### Task 3: Regression verification

**Files:**
- Modify if needed: `test/titleOptimizationContractHardening.test.js`
- Modify if needed: `test/fixtures/phase74-rendering-acceptance.json`

**Interfaces:**
- Consumes: the updated prompt and assembly contracts.
- Produces: regression evidence that existing UI-rule, SKU, terminology, restricted-term, and review behavior remains intact.

- [ ] **Step 1: Add representative regression cases**

Pin the avoidable over-limit patterns from `638-04618`, `638-11399`, and `241-13204`, plus the optional-metadata contradiction seen in `440-10130`, without hard-coding IPN-specific production logic.

- [ ] **Step 2: Run related Phase 7.4 suites**

Run the prompt, assembly, AI evaluator, contract-hardening, and title-description tests.
Expected: PASS

- [ ] **Step 3: Run the complete test suite and diff check**

Run: `npm test`
Run: `git diff --check`
Expected: zero failures and no whitespace errors.

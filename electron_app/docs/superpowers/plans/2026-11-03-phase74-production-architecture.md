# Phase 7.4 Production Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consolidate Phase 7.4 into canonical evidence preparation, one AI semantic decision, and deterministic mechanical assembly aligned with the client requirements.

**Architecture:** Introduce a canonical listing context consumed by the prompt builder and runtime. Keep AI ownership of semantics while code binds the selected vehicle tuple, UI structure, configured restrictions, 80-character cap, and SKU. Remove later semantic re-review/correction authority.

**Tech Stack:** Node.js, Electron, Node test runner, Airtable integration, OpenAI structured JSON output.

**Spec:** `docs/superpowers/specs/2026-11-03-phase74-production-architecture-design.md`

## Global Constraints

- Preserve unrelated dirty-worktree changes.
- One normal AI semantic call per listing; one retry only for transport/schema failure.
- Preserve supported existing advertised scope.
- UI configuration remains dynamic and authoritative.
- No IPN-specific fixes except configured prefix behavior.
- No new external dependencies.

## Review Focus

- Existing single-year title with broader compatible fitment remains single-year.
- Make/model from different fitment rows can never form one title.
- Material buyer-selection qualifiers cannot disappear as safe omissions.
- A valid first AI decision is not changed by legacy semantic validators or reviewer calls.
- Dynamic UI structure/rule edits appear in canonical context and prompt without code changes.

---

### Task 1: Canonical Listing Context

**Files:**
- Create: `src/services/titleOptimizationCanonicalContextService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationCanonicalContext.test.js`

**Interfaces:**
- Produces: `buildCanonicalListingContext({ listingResolution, ruleResolution, titleFitmentCandidates })`.
- Consumed by: prompt building and runtime diagnostics.

- [ ] Write failing tests for supported advertised scope, tuple integrity, conflicts, applicable rules, and evidence IDs.
- [ ] Run the focused test and verify RED.
- [ ] Implement canonical context creation without semantic keyword guessing.
- [ ] Run focused tests and verify GREEN.

### Task 2: Minimal Applicable Prompt Contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/phase4AiEvaluatorService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`
- Test: `test/phase4AiEvaluatorService.test.js`

**Interfaces:**
- Consumes: `canonicalListingContext`.
- Produces: one dependency-consistent structured response contract.

- [ ] Write failing tests proving only applicable UI rules and canonical facts are sent.
- [ ] Run tests and verify RED.
- [ ] Replace duplicated active prompt policy with concise canonical instructions.
- [ ] Run focused tests and verify GREEN.

### Task 3: Single Semantic Decision Path

**Files:**
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Modify: `src/services/titleOptimizationRuleContractService.js`
- Test: `test/titleOptimizationRuntimeService.test.js`
- Test: `test/titleOptimizationRuleContract.test.js`

**Interfaces:**
- Consumes: first valid AI response.
- Produces: semantic disposition unchanged except objective contract failure.

- [ ] Write failing tests proving no semantic repair/reviewer call occurs after a valid response.
- [ ] Run tests and verify RED.
- [ ] Disable later semantic correction/review paths while preserving one transport/schema retry.
- [ ] Enforce disposition/blocker/qualifier consistency.
- [ ] Run focused tests and verify GREEN.

### Task 4: Canonical Assembly and Mechanical Gate

**Files:**
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Modify: `src/services/titleOptimizationVehicleDecisionService.js`
- Modify: `src/services/titleOptimizationRuntimeValidatorService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`
- Test: `test/titleOptimizationVehicleDecision.test.js`
- Test: `test/titleOptimizationRuntimeValidator.test.js`

**Interfaces:**
- Consumes: canonical context plus AI semantic segments.
- Produces: final title and objective diagnostics.

- [ ] Write failing tests for canonical tuple binding, advertised scope, dynamic structures, 80 characters, SKU, and prohibited terms.
- [ ] Run tests and verify RED.
- [ ] Restrict runtime authority to the objective checks in the design.
- [ ] Run focused tests and verify GREEN.

### Task 5: Diagnostics, Notes, and Release Verification

**Files:**
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Modify: `src/services/titleOptimizationAiRequestLoggerService.js` if present, otherwise the existing Phase 7.4 logger owner.
- Test: `test/titleOptimizationRuntimeService.test.js`
- Test: relevant AI request logger tests.

**Interfaces:**
- Produces: complete per-listing diagnostics and concise Airtable notes.

- [ ] Write failing tests for canonical context/rule IDs/bindings in logs and two-sentence notes.
- [ ] Run tests and verify RED.
- [ ] Add diagnostics without exposing credentials or inflating Airtable notes.
- [ ] Run focused tests and verify GREEN.
- [ ] Run `npm.cmd test` and `git diff --check`.


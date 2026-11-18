# Phase 7.4 V5 Handover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Phase 7.4 conform to Production Instructions v5 plus the two approved later overrides, without duplicating behavior already implemented.

**Architecture:** Preserve canonical evidence preparation, one AI semantic decision, and deterministic configured assembly/mechanics. Add only missing v5 behavior, remove superseded Airbag/semantic-review paths, and add configuration/evaluation release controls around the existing pipeline.

**Tech Stack:** Node.js, Electron, node:test, electron-store, Airtable, OpenAI structured JSON.

**Spec:** `docs/superpowers/specs/2026-11-04-phase74-v5-handover-design.md`

## Global Constraints

- Production Instructions v5 is authoritative.
- Preserve Needs Review drafts in `Item Title`; never overwrite source `Title`.
- A compliant retained title is Completed with concise notes.
- No IPN-specific logic or external live fitment lookup.
- One semantic AI call; retry only transport/schema failures.
- Reuse existing compliant behavior and tests.
- Preserve unrelated dirty-worktree changes.

## Review Focus

- Airbag titles use normal generation but possessive `Driver's` never establishes side.
- Prefix 400 identifies only complete transmissions, not modules, valve bodies, or generic parts.
- Canonical side wording cannot reverse or invent side and retains material placement.
- Missing specialized details block only when AI marks them expected/material and unresolved.
- Imported configuration is atomic, versioned, digestible, and identical for Playground and automation.

---

### Task 1: Remove Superseded Airbag Lock

**Files:**
- Modify: `src/services/phase74TitleDescriptionService.js`
- Modify: `src/services/titleOptimizationCategoryRulesService.js`
- Test: `test/phase74TitleDescriptionService.test.js`
- Test: `test/titleOptimizationCategoryRulesService.test.js`

**Interfaces:**
- Consumes: source listing Title and normal Phase 7.4 generation path.
- Produces: Airbag listings processed normally; manual override remains the only pre-generation title bypass.

- [ ] Add failing tests proving source Airbag titles call the normal pipeline and possessive wording does not establish side.
- [ ] Run focused tests and verify RED.
- [ ] Remove Airbag skip/update behavior and update the seeded category note to v5.
- [ ] Run focused tests and verify GREEN.

### Task 2: Bind Canonical V5 Side Wording

**Files:**
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: `aiResult.sideDecision` plus evidenced side segment.
- Produces: supported driver/left as `Driver Left LH`, passenger/right as `Passenger Right RH`, with placement preserved separately.

- [ ] Add failing tests for driver, passenger, possessive, placement-only, and unresolved opposite-side inputs.
- [ ] Run focused tests and verify RED.
- [ ] Implement canonical wording only after AI selects a supported side family.
- [ ] Run focused tests and verify GREEN.

### Task 3: Complete Specialized Family Classification

**Files:**
- Modify: `src/services/titleOptimizationListingClassificationService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationListingClassification.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: IPN prefix, configured category references, and trusted part identity.
- Produces: Engine for 300; complete Transmission for 400 or exact trusted assembly identity; General for modules/valve bodies/parts.

- [ ] Add failing tests for genuine 400 transmissions and non-assembly 400 components.
- [ ] Run focused tests and verify RED.
- [ ] Implement conservative 400 classification and expose its evidence in diagnostics.
- [ ] Run focused tests and verify GREEN.

### Task 4: Expected Specialized Detail Contract

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/titleOptimizationRuleContractService.js`
- Test: `test/phase4AiEvaluatorService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`
- Test: `test/titleOptimizationRuleContract.test.js`

**Interfaces:**
- Consumes: applicable Engine/Transmission evidence and structured AI decisions.
- Produces: non-applicable/safe optional values do not review; unresolved expected/material size/code/VIN/transmission details do.

- [ ] Add failing schema/prompt/contract tests for optional, expected-material, included, and blocking outcomes.
- [ ] Run focused tests and verify RED.
- [ ] Extend the existing decision contract without introducing another AI call or keyword validator.
- [ ] Run focused tests and verify GREEN.

### Task 5: Consolidate the Single-Call Runtime Path

**Files:**
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimeService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: one valid structured semantic response.
- Produces: no dormant semantic correction/reviewer execution path; applicable-only prompt sections with unchanged policy.

- [ ] Add failing tests proving semantic follow-up APIs are absent and duplicate policy text is not emitted.
- [ ] Run focused tests and verify RED.
- [ ] Remove retired correction/reviewer branches and consolidate repeated prompt policy.
- [ ] Run focused tests and verify GREEN.

### Task 6: Versioned Configuration Portability

**Files:**
- Create: `src/services/titleOptimizationConfigurationPackageService.js`
- Modify: `src/main/index.js`
- Modify: `src/preload/preload.js`
- Modify: `src/renderer/pages/title-optimization/overview.html`
- Modify: `src/renderer/pages/title-optimization/overview.js`
- Test: `test/titleOptimizationConfigurationPackage.test.js`
- Test: `test/titleOptimizationOverviewPage.test.js`
- Test: `test/titleOptimizationOverviewIpc.test.js`

**Interfaces:**
- Produces: `buildConfigurationPackage(snapshot)`, `validateConfigurationPackage(package)`, stable SHA-256 digest, atomic import/export IPC, and Overview digest display.

- [ ] Add failing service and IPC/UI tests for complete export, digest stability, invalid import rejection, and atomic backup/restore.
- [ ] Run focused tests and verify RED.
- [ ] Implement package service and narrow IPC/preload/UI operations using existing repository loaders/savers.
- [ ] Run focused tests and verify GREEN.

### Task 7: Benchmark and Release Diagnostics

**Files:**
- Create: `src/services/titleOptimizationBenchmarkService.js`
- Create: `src/scripts/runTitleOptimizationBenchmark.js`
- Modify: `src/services/phase74AiRequestLog.js`
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Test: `test/titleOptimizationBenchmarkService.test.js`
- Test: `test/phase74AiRequestLog.test.js`

**Interfaces:**
- Produces: no-write evaluation of expected status/facts/forbidden claims/length/SKU and per-run configuration/run identifiers with aggregate diagnostics.

- [ ] Add failing tests for benchmark scoring and log run/config identifiers.
- [ ] Run focused tests and verify RED.
- [ ] Implement deterministic benchmark scoring and bounded operational metadata without credentials.
- [ ] Run focused tests and verify GREEN.

### Task 8: Release Verification and Documentation

**Files:**
- Modify: relevant Phase 7.4 documentation only.

**Interfaces:**
- Produces: verified release candidate and explicit remaining external acceptance steps.

- [ ] Run focused Phase 7.4 tests.
- [ ] Run `npm.cmd test` and verify zero failures.
- [ ] Run `git diff --check` on the Phase 7.4 change set and distinguish unrelated pre-existing failures.
- [ ] Run `npm.cmd package` and smoke-check package creation.
- [ ] Review the final diff against every spec section.
- [ ] Document the benchmark, Sandbox pilot, second-PC import, and final 100-record run still required before client handover.

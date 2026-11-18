# Scoped-Claim Title Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace contradictory flat qualifier handling with one scoped claim contract and deterministic configured rendering.

**Architecture:** Extend the existing one-call structured response with application-scoped atomic claims. Reuse the current segment contract and assembler, but derive status from claims, semantically deduplicate canonical fields, compact required units before optional admission, and keep code free of automotive inference.

**Tech Stack:** Electron, Node.js CommonJS, OpenAI structured JSON schema, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-12-scoped-claim-title-architecture-design.md`

## Global Constraints

- One AI generation call per listing.
- UI rules remain the only configurable business-rule authority.
- Runtime performs mechanics, not automotive compatibility inference.
- SKU appears exactly once at the end; rendered title maximum is 80 characters.
- Original Airtable Title is never overwritten.

## Review Focus

- Alternative fitment rows with different engine codes must remain separate.
- Year-scoped restrictions must not become range-global wording.
- Canonical side and equivalent aliases must render once.
- Required compaction must preserve identifiers, negations, and scope.
- Legacy responses and dynamic UI structures must remain compatible.

---

### Task 1: Scoped Claim Response Contract

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/phase4AiEvaluatorService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Produces: normalized `claimDecisions[]` with claim ID, disposition, evidence IDs, application IDs, year scope, segment/unit reference, aliases and concise wording.
- Produces: final disposition derived from blocking claims.

- [ ] Add failing schema and parser tests for scoped claims and blocker-derived status.
- [ ] Run focused tests and confirm expected failures.
- [ ] Implement the schema, parser normalization, and prompt instructions.
- [ ] Run focused tests and confirm they pass.

### Task 2: Scoped Claim Rendering And Semantic Deduplication

**Files:**
- Modify: `src/services/titleOptimizationContentUnitsService.js`
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Test: `test/titleOptimizationContentUnits.test.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`

**Interfaces:**
- Consumes: `claimDecisions[]` from Task 1.
- Produces: one configured title where only claims applicable to the selected application are renderable and aliases are represented once.

- [ ] Add failing tests for ED6/ED8 alternatives, 2019-only restrictions, and duplicate Driver/Left/LH wording.
- [ ] Run focused tests and confirm expected failures.
- [ ] Implement application filtering and alias-family deduplication using AI metadata.
- [ ] Run focused tests and confirm they pass.

### Task 3: Required Baseline Compaction And Optional Admission

**Files:**
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`

**Interfaces:**
- Consumes: required and optional atomic units with approved concise alternatives.
- Produces: required baseline, compaction diagnostics, sequential optional admission, and final exact character count.

- [ ] Add failing tests proving required compaction occurs before review and optionals are tried one at a time afterward.
- [ ] Run focused tests and confirm expected failures.
- [ ] Implement the ordered render/compact/admit pipeline.
- [ ] Run focused tests and confirm they pass.

### Task 4: Runtime Decision And Diagnostics Integration

**Files:**
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Modify: `src/services/titleOptimizationRuleContractService.js`
- Modify: `src/services/phase74AiRequestLog.js`
- Test: `test/titleOptimizationRuntimeService.test.js`
- Test: `test/titleOptimizationRuleContract.test.js`
- Test: `test/phase74AiRequestLog.test.js`

**Interfaces:**
- Consumes: assembled scoped title and blocker-derived disposition.
- Produces: final Airtable status/notes and replayable scoped-claim diagnostics.

- [ ] Add failing tests for contradictory AI Completed+BLOCKING, concise notes, and complete diagnostics.
- [ ] Run focused tests and confirm expected failures.
- [ ] Integrate status derivation and diagnostics without adding semantic keyword validation.
- [ ] Run focused tests and confirm they pass.

### Task 5: Regression Replay And Release Verification

**Files:**
- Modify: `scripts/audit-phase74-log.cjs`
- Modify: `test/titleOptimizationAcceptanceFixtures.test.js`
- Add fixtures only under: `test/fixtures/`

**Interfaces:**
- Consumes: saved November 12 responses and focused anonymized fixtures.
- Produces: reproducible acceptance report for the known failure families.

- [ ] Add failing fixtures for the observed alternative-scope, duplicate-side, overlength-required, and contradictory-blocker cases.
- [ ] Run acceptance tests and confirm expected failures.
- [ ] Update offline replay for scoped claims and make all acceptance fixtures pass.
- [ ] Run focused tests, full `npm.cmd test`, and `git diff --check`.

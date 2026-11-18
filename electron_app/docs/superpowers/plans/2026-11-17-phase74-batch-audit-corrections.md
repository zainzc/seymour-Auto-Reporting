# Phase 7.4 Batch-Audit Corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the confirmed false-review and prompt-dilution causes from the latest twenty-record run while preserving one-call semantic AI ownership and objective runtime safeguards.

**Architecture:** Filter UI rules against complete listing evidence before prompt construction. Simplify the V2 candidate contract by removing duplicate required-fact coverage references, strengthen advertised-scope binding, and keep runtime checks limited to objective mechanics and evidence integrity.

**Tech Stack:** Node.js, Electron service modules, `node:test`, strict OpenAI JSON schema.

**Spec:** `docs/superpowers/specs/2026-11-17-phase74-batch-audit-corrections-design.md`

## Global Constraints

- One AI request per listing.
- No broad semantic keyword validator.
- Preserve the 80-character and SKU-at-end checks.
- UI configuration remains authoritative when applicable.
- Do not commit unrelated dirty-worktree changes.

## Review Focus

- A global terminology rule whose terms never occur in listing evidence must not be sent.
- A restricted must-preserve term absent from listing evidence must not be sent; never-introduce remains active.
- Missing duplicate candidate fact IDs must not create Needs Review.
- Disconnected advertised year scopes must not silently narrow to one selected year.
- SAFE_FALLBACK must still pass mechanical, evidence, application, and restricted-term checks.

---

### Task 1: Listing-relevant UI rule filtering

**Files:**
- Modify: `src/services/titleOptimizationRuntimeRuleResolutionService.js`
- Test: `test/titleOptimizationRuntimeRuleResolution.test.js`

- [ ] Add failing tests for unrelated global terminology, synonym, and restricted rules.
- [ ] Verify the tests fail because unrelated rules are currently selected.
- [ ] Add complete listing evidence text and term-relevance filtering.
- [ ] Verify rule-resolution tests pass.

### Task 2: Remove duplicate required-fact candidate gate

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Modify: `src/services/titleOptimizationCandidateSelectionService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/phase4AiEvaluatorService.test.js`
- Test: `test/titleOptimizationCandidateSelectionService.test.js`

- [ ] Add failing tests proving a mechanically valid candidate is not rejected for omitted duplicate fact IDs.
- [ ] Verify failure is `required-fact-coverage`.
- [ ] Remove `includedRequiredFactIds` from the V2 schema and runtime gate.
- [ ] Update V2 prompt wording so each candidate is independently semantically complete.
- [ ] Verify focused contract and selection tests pass.

### Task 3: Preserve disconnected advertised scope

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/titleOptimizationCandidateSelectionService.js`
- Test: `test/titleOptimizationCandidateSelectionService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

- [ ] Add failing regression test for `2003, 2005-2006` being narrowed to `2005`.
- [ ] Expose preferred advertised scopes and reject silent narrowing when application resolution is required.
- [ ] Verify focused tests pass.

### Task 4: Concise decisions and full verification

**Files:**
- Modify only if required: `src/services/titleOptimizationRuntimeService.js`
- Test: `test/titleOptimizationRuntimeService.test.js`

- [ ] Add or retain tests limiting review notes to one concise sentence/240 characters.
- [ ] Run focused Phase 7.4 tests.
- [ ] Run the complete test suite.
- [ ] Run `git diff --check` and review only task-related diffs.

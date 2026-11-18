# Phase 7.4 Production Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase safe automatic completion while preventing contradictory AI decisions, duplicate wording, avoidable overlength reviews, generic review reasons, and unsupported description claims.

**Architecture:** Keep AI responsible for semantic selection and runtime responsible for objective consistency and assembly. Repair only decisions already supported by supplied evidence; unresolved material conflicts remain Needs Review.

**Tech Stack:** Node.js, Electron, `node:test`.

**Spec:** Approved in the November 4, 2026 conversation following the 100-record audit.

## Global Constraints

- One title-generation AI request per listing; no new reviewer call.
- UI configuration remains authoritative and dynamic.
- Preserve material fitment and product identity.
- SKU appears exactly once at the end and title maximum is 80 characters.
- Do not reduce reviews by silently accepting unresolved conflicts.

## Review Focus

- AI returns `COMPLETED` with a `BLOCKING` qualifier.
- Optional MPN or redundant segment wording causes an avoidable overlength title.
- Overlapping segments repeat the same buyer-facing concept.
- A genuine AI conflict is persisted with a generic reason.
- Descriptions introduce unsupported promotional, inclusion, installation, condition, or warranty claims.

---

### Task 1: Enforce a coherent final disposition

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/phase4AiEvaluatorService.test.js`

- [ ] Add failing tests for `COMPLETED` plus a blocking explicit qualifier.
- [ ] Derive Needs Review from genuine blocking qualifier decisions while preserving safe omissions.
- [ ] Verify focused tests.

### Task 2: Safely reduce avoidable overlength and duplicate titles

**Files:**
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`

- [ ] Add failing tests for semantic duplicate segments and optional MPN removal before material details.
- [ ] Implement containment-based duplicate suppression and configured reduction priority.
- [ ] Verify focused tests.

### Task 3: Persist actionable review reasons

**Files:**
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Test: `test/titleOptimizationRuntimeService.test.js`

- [ ] Add a failing test proving a specific AI blocker survives rule-contract review.
- [ ] Prefer the concise AI blocker over the generic validation label.
- [ ] Verify focused tests.

### Task 4: Keep descriptions within supplied evidence

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Test: `test/titleOptimizationRuntimeService.test.js`

- [ ] Add failing tests for unsupported installation, included-component, and warranty claims.
- [ ] Remove only unsupported claim sentences or phrases without altering supported facts.
- [ ] Verify focused tests.

### Task 5: Regression verification

- [ ] Run all title-pipeline tests.
- [ ] Run `npm.cmd test`.
- [ ] Run `git diff --check`.

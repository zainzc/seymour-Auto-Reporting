# Phase 7.4 Final Scope and Identity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve a supported existing advertised year scope and prevent broad category wording from replacing a more specific supported product identity.

**Architecture:** Extend the existing one-call prompt payload with explicit advertised-scope and identity-specificity guidance. Keep semantic selection with the existing AI call, configured title assembly, and current mechanical checks; add no reviewer call or broad semantic validator.

**Tech Stack:** Node.js, CommonJS, `node:test`.

**Spec:** Approved conversation design: preserve supported existing year/range, preserve specific supported part identity, keep broader compatibility in descriptions, and retain complete titles only.

## Global Constraints

- No additional AI call.
- No IPN-specific rules.
- UI configuration remains authoritative.
- Keep the 80-character and SKU behavior intact.
- Do not modify unrelated dirty-worktree changes.

## Review Focus

- A leading single year remains the advertised scope when fitment also supports wider compatibility.
- A `Fits` range remains the advertised range and is not mistaken for donor context.
- Model-first legacy titles still expose their supported four-digit advertised year.
- A specific existing part identity is not replaced by a broad Category/Conditions label.
- Stronger direct evidence or an authoritative Prefix Rule may still correct product identity.

---

### Task 1: Advertised year scope

**Files:**
- Modify: `src/services/titleOptimizationFitmentSelectionService.js`
- Test: `test/titleOptimizationFitmentSelection.test.js`

- [ ] Write failing tests for leading-year, model-first-year, and `Fits` range scope.
- [ ] Run the focused test and confirm the new assertions fail.
- [ ] Add explicit advertised year-scope metadata without filtering out compatible evidence rows.
- [ ] Run the focused tests and confirm they pass.

### Task 2: Specific product identity policy

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

- [ ] Write a failing test requiring specific supported identity to outrank broad category wording.
- [ ] Run the focused test and confirm it fails for the missing contract.
- [ ] Add structured identity-source roles and concise prompt guidance.
- [ ] Run the focused tests and confirm they pass.

### Task 3: Regression verification

**Files:**
- Verify only.

- [ ] Run focused Phase 7.4 tests.
- [ ] Run the complete test suite.
- [ ] Run `git diff --check` and report any pre-existing failures separately.

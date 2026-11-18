# Phase 7.4 Decision Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the existing single AI call explicitly assess trusted side, selected-row qualifiers, and stronger product identity before completing or retaining a title.

**Architecture:** Add a compact evidence checklist to the existing runtime payload and require the current AI response fields to resolve it. Keep semantic judgment with AI; retain runtime checks for structure, restricted-term authorization, title length, and SKU mechanics.

**Tech Stack:** Node.js, JSON Schema structured output, `node:test`.

**Spec:** User-approved final correction in the October 27, 2026 Phase 7.4 audit.

## Global Constraints

- One title-generation API call per listing.
- UI configuration remains authoritative and dynamic.
- No broad keyword-based semantic validator.
- Genuine unresolved identity or fitment conflicts remain Needs Review.

## Review Focus

- Explicit side evidence must be presented as a required AI decision.
- Every fitment row available for the selected application must be visible in the checklist.
- A vague existing part must not be retained over stronger specific fitment evidence.
- Alternative applications must not be combined as cumulative qualifiers.
- Missing checklist evidence must not be invented.

### Task 1: Runtime Evidence Checklist

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

- [x] Add failing tests for side, fitment-row, and product-identity checklist data.
- [x] Run the focused test and confirm failure.
- [x] Build the checklist exclusively from already supplied trusted evidence.
- [x] Run the focused test and confirm success.

### Task 2: One-Call Decision Contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/phase4AiEvaluatorService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`
- Test: `test/phase4AiEvaluatorService.test.js`

- [x] Add failing tests for mandatory checklist assessment instructions and structured response fields.
- [x] Run the focused tests and confirm failure.
- [x] Require one assessment per selected fitment row, an explicit side disposition, and an identity decision in the same response.
- [x] Preserve AI `NEEDS_REVIEW` and derive additional review only from incomplete objective coverage or AI `BLOCKING` decisions; do not add semantic keyword validation.
- [x] Run focused tests, then the full suite and `git diff --check`.

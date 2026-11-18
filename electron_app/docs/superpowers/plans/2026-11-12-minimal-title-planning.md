# Minimal Title Planning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make first-call AI title planning minimal, evidence-backed, and aware of the exact runtime character budget before optional selection.

**Architecture:** Preserve the current AI-selected facts and deterministic assembly design. Strengthen and deduplicate the executable prompt policy; retain runtime removal only as a fallback.

**Tech Stack:** Node.js, Electron service modules, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-12-minimal-title-planning-design.md`

## Global Constraints

- No fixed optional-fact count.
- One semantic AI call.
- UI rules remain authoritative when applicable.
- Runtime still enforces 80 characters and SKU placement.
- No per-IPN logic.

## Review Focus

- Verified but low-value optional evidence must not be selected merely because it exists.
- Source-title optional wording receives no automatic preference.
- More than two optional facts remain permitted when all are useful and fit.
- Runtime-expanded identity and SKU are included in the budget.
- Required facts remain protected by the fallback removal loop.

---

### Task 1: Prompt contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: current runtime budget and `optionalSelection` payload.
- Produces: one executable minimal-sufficient-title policy for the existing dynamic AI schema.

- [ ] Add failing tests for exact-budget-first planning, evidence plus buyer-value requirements, no fixed optional limit, and fallback-only removal.
- [ ] Run the focused test and verify the new assertions fail.
- [ ] Update the prompt payload and workflow instructions with the minimal policy.
- [ ] Run the focused test and verify it passes.
- [ ] Run related evaluator, assembly, and runtime tests.

### Task 2: Regression verification

**Files:**
- Test: existing Phase 7.4 suite.

**Interfaces:**
- Consumes: Task 1 prompt contract.
- Produces: evidence that existing schema, assembly, UI-rule, and runtime behavior remains compatible.

- [ ] Run the complete test suite.
- [ ] Run `git diff --check`.
- [ ] Review the final diff for accidental policy or schema changes.

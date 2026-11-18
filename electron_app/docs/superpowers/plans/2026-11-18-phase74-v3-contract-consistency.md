# Phase 7.4 V3 Contract Consistency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make V3 required facts, final-title length, and restricted-term audits internally consistent in one AI response.

**Architecture:** Extend the existing V3 schema rather than replacing it. Keep exact mechanical validation and move semantic wording choice into an explicit fact-versus-representation contract.

**Tech Stack:** Node.js, strict JSON Schema, node:test

**Spec:** `docs/superpowers/specs/2026-11-18-phase74-v3-contract-consistency-design.md`

## Global Constraints

- One AI call per listing.
- Maximum title length is 80 characters.
- SKU appears exactly once at the end.
- UI configuration remains authoritative.
- No IPN-specific rules.
- V1/V2 remain backward compatible.

## Review Focus

- Required semantic facts must not be silently omitted.
- Formatting differences must be chosen by AI as the exact `titleText`, not guessed by runtime.
- Overlength titles must be impossible in V3 schema output.
- Restricted terms embedded in longer phrases must still receive the exact configured decision.
- Genuine AI blockers must remain Needs Review.

### Task 1: Tighten the V3 schema

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Test: `test/phase4AiEvaluatorService.test.js`

- [x] Add failing tests for required fact semantics and the 80-character schema maximum.
- [x] Run the targeted test and confirm RED.
- [x] Require `fact` and set `finalTitle.maxLength` to 80.
- [x] Run the targeted test and confirm GREEN.

### Task 2: Align the V3 prompt

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

- [x] Add failing tests for exact representation, compaction order, and exact configured restricted-term decisions.
- [x] Run the targeted test and confirm RED.
- [x] Update the production V3 workflow instructions.
- [x] Run the targeted test and confirm GREEN.

### Task 3: Preserve objective runtime validation

**Files:**
- Modify: `src/services/titleOptimizationCandidateSelectionService.js`
- Test: `test/titleOptimizationCandidateSelectionService.test.js`

- [x] Add a failing test proving semantic `fact` is not treated as literal title wording.
- [x] Run the targeted test and confirm RED.
- [x] Keep exact validation on `titleText` only and improve the diagnostic to identify the semantic fact.
- [x] Run the targeted test and confirm GREEN.

### Task 4: Verification

- [x] Run focused Phase 7.4 tests.
- [x] Run the full test suite.
- [x] Run `git diff --check`.
- [x] Request a fresh code review and address Critical/Important findings with RED-GREEN tests.

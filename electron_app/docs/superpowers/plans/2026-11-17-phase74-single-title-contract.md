# Phase 7.4 Single-Title Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the contradictory two-candidate production contract with one evidence-backed final title and application scope.

**Architecture:** Add V3 alongside legacy V1/V2 parsing, switch production prompts to V3, and route V3 through a mechanical-only selector. Preserve semantic decisions from the AI and all configured UI rules.

**Tech Stack:** Node.js, strict JSON Schema, node:test

**Spec:** `docs/superpowers/specs/2026-11-17-phase74-single-title-contract-design.md`

## Global Constraints

- One AI call per listing.
- Maximum title length is 80 characters.
- SKU appears exactly once at the end.
- No IPN-specific rules.
- V1/V2 remain backward compatible.

## Review Focus

- Multi-row application scope must not be rejected as a single-row mismatch.
- A required fact has one canonical title representation.
- AI Completed is overridden only by objective V3 failures.
- Genuine AI blocking issues remain Needs Review.
- Restricted terms still require configured evidence decisions.

---

### Task 1: V3 response schema and parser

**Files:**
- Modify: `src/services/phase4AiEvaluatorService.js`
- Test: `test/phase4AiEvaluatorService.test.js`

- [x] Write failing schema/parser tests.
- [x] Run targeted test and confirm failure.
- [x] Add V3 schema selection and normalization.
- [x] Run targeted test and confirm pass.

### Task 2: V3 prompt contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

- [x] Write failing prompt tests for one scope, one title, and one fact representation.
- [x] Run targeted test and confirm failure.
- [x] Replace production V2 workflow with V3 instructions and metadata.
- [x] Run targeted test and confirm pass.

### Task 3: Mechanical-only V3 selection

**Files:**
- Modify: `src/services/titleOptimizationCandidateSelectionService.js`
- Modify: `src/services/titleOptimizationRuntimeService.js`
- Test: `test/titleOptimizationCandidateSelectionService.test.js`
- Test: `test/titleOptimizationRuntimeService.test.js`

- [x] Write failing tests for multi-row scope acceptance and objective failures.
- [x] Run targeted tests and confirm failure.
- [x] Implement V3 selection and runtime routing.
- [x] Run targeted tests and confirm pass.

### Task 4: Regression verification

- [x] Run all title optimization tests.
- [x] Run full test suite.
- [x] Run `git diff --check`.

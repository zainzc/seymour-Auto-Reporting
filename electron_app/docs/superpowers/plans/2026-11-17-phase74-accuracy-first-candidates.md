# Phase 7.4 Accuracy-First Candidates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make BEST authoritative, reserve SAFE_FALLBACK for mechanical failure, and strengthen semantic title construction without another API call.

**Architecture:** Simplify candidate selection to fixed priority and remove optional-ID ranking. Strengthen the one-call prompt so application identity is atomic, required facts contain only material qualifiers, optionals are safe-to-omit enrichment, and both candidates strictly follow the configured structure.

**Tech Stack:** Node.js, Electron services, strict OpenAI JSON schema, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-17-phase74-accuracy-first-candidates-design.md`

## Global Constraints

- One AI call per listing.
- No deterministic semantic title assembly.
- Keep 80 characters, SKU placement, evidence IDs, restricted terms, and advertised-scope checks.
- General behavior only; no fixed IPN rules.

## Review Focus

- Both candidates valid but fallback shorter: BEST must win.
- BEST over 80: SAFE_FALLBACK must win.
- Optional metadata disagreement must not control selection.
- Product identity aliases must not be requested as separate facts.
- Side-specific products must preserve side in both candidates.

---

### Task 1: Fixed candidate priority

**Files:**
- Modify: `src/services/titleOptimizationCandidateSelectionService.js`
- Test: `test/titleOptimizationCandidateSelectionService.test.js`

- [ ] Write failing tests for BEST-first selection and metadata-independent selection.
- [ ] Run and confirm the current optional ranking selects the wrong candidate.
- [ ] Implement BEST-first, fallback-only-on-failure selection.
- [ ] Run focused tests.

### Task 2: Accuracy-first AI contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Modify: `src/services/phase4AiEvaluatorService.js` only if schema metadata is no longer consumed.
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`
- Test: `test/phase4AiEvaluatorService.test.js`

- [ ] Write failing behavioral prompt/schema assertions.
- [ ] Require atomic application identity, strict configured order, material side protection, and safe optional reduction.
- [ ] Remove optional metadata from runtime selection responsibility.
- [ ] Run focused tests.

### Task 3: Verification

**Files:**
- Test: relevant Phase 7.4 suites and full suite.

- [ ] Run focused runtime, prompt, schema, and selection tests.
- [ ] Run `npm.cmd test`.
- [ ] Run `git diff --check` and inspect task-related changes.

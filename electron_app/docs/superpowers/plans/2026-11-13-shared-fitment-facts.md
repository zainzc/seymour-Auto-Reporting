# Shared Fitment Facts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render only fitment facts shared across the selected advertised scope.

**Architecture:** Strengthen the AI scope instructions and add a deterministic application-coverage guard at canonical title assembly. The guard uses structured application IDs and year scopes, not automotive keywords.

**Tech Stack:** Node.js, built-in `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-13-shared-fitment-facts-design.md`

## Global Constraints

- Preserve UI-configured rules and title structures.
- Preserve SKU and 80-character behavior.
- Do not merge mutually exclusive application details.

## Review Focus

- Multi-year range with different engine variants: include only common facts.
- Single-year selection: ignore applications outside that year.
- One application: preserve its material qualifiers.
- Stronger item-specific variant evidence: leave AI authority intact.
- Empty application metadata: preserve existing behavior.

---

### Task 1: Shared-scope rendering

**Files:**
- Modify: `src/services/titleOptimizationTitleAssemblyService.js`
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationTitleAssemblyService.test.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: `vehicleDecision`, `claimDecisions`, canonical `titleSegments`.
- Produces: an assembled title containing only facts valid across the selected scope.

- [x] Add failing range and single-year regression tests.
- [x] Confirm failures reproduce variant leakage.
- [x] Implement structured selected-scope coverage filtering.
- [x] Update prompt policy to require intersection semantics.
- [x] Run focused and complete test suites.

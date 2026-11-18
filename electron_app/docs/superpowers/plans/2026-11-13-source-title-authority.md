# Source Title Authority Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow uncontradicted ordinary source-title facts under the client-v5 source hierarchy without weakening protected-claim safeguards.

**Architecture:** Change the runtime prompt contract at the source-authority boundary and preserve existing deterministic restricted-term and MPN controls. Prove the distinction with prompt and rule-contract regressions.

**Tech Stack:** Node.js, built-in `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-13-source-title-authority-design.md`

## Global Constraints

- Preserve configured source priority.
- Stronger supplied evidence wins conflicts.
- Source title alone cannot authorize MPN or evidence-controlled restricted terms.
- Do not add another AI call.

## Review Focus

- Ordinary source-title qualifier with no contradiction is usable.
- Higher-priority contradictory value wins.
- Tested/warranty/condition claims remain evidence-controlled.
- MPN remains limited to approved structured sources.
- Existing title cannot broaden selected fitment.

---

### Task 1: Source-title authority contract

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`
- Test: `test/titleOptimizationRuleContract.test.js`

**Interfaces:**
- Consumes: configured source priority and supplied evidence IDs.
- Produces: one-call AI instructions distinguishing ordinary source facts from protected claims.

- [x] Add failing prompt-contract tests for uncontradicted source facts and protected claims.
- [x] Run focused tests and confirm the old universal-corroboration language fails.
- [x] Update the prompt contract with hierarchy-aware source-title rules.
- [x] Run related and full test suites.
- [x] Run `git diff --check`.

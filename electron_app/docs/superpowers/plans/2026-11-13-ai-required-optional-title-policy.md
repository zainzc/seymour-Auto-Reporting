# AI Required/Optional Title Policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the first AI response classify only identity-changing or compatibility-changing facts as required while treating other verified useful details as budgeted optionals.

**Architecture:** Tighten the existing runtime prompt and schema semantics without adding another model call or deterministic semantic decisions. Keep the title assembler responsible only for mechanical rendering and fallback reduction.

**Tech Stack:** Node.js, Electron, node:test

**Spec:** `docs/superpowers/specs/2026-11-13-ai-required-optional-title-policy-design.md`

## Global Constraints

- Applicable UI rules remain authoritative.
- One AI request per listing.
- Runtime retains the hard 80-character check and SKU placement.
- Verification alone never makes a fact required.
- Needs Review remains valid for genuine unresolved conflicts or required content that cannot fit.

## Review Focus

- Navigation/radio feature bundles must be atomized rather than all marked required.
- Year-scoped restrictions remain required when omission broadens compatibility.
- Verified MPN remains optional unless a UI rule explicitly requires it.
- Source-title optional facts receive preference but not automatic required status.
- Unsupported or irrelevant facts are omitted without creating review.

---

### Task 1: Strengthen AI classification and budgeting instructions

**Files:**
- Modify: `src/services/titleOptimizationRuntimePromptBuilderService.js`
- Test: `test/titleOptimizationRuntimePromptBuilder.test.js`

**Interfaces:**
- Consumes: existing `titlePolicy.instructions`, `optionalSelection`, and `titlePlanning` payload fields.
- Produces: an unambiguous one-call atomic required/optional classification contract.

- [x] **Step 1: Write failing prompt-contract tests**

Assert that the prompt requires atomic fact splitting, defines required by omission impact, forbids making an entire feature bundle required, and requires optional budgeting against the fully rendered title.

- [x] **Step 2: Run the focused test and verify RED**

Run: `node --test --test-name-pattern "atomic required and optional classification" test/titleOptimizationRuntimePromptBuilder.test.js`

- [x] **Step 3: Implement the minimal prompt-contract change**

Update the controlling instructions and policy metadata; remove or supersede contradictory broad-required wording without changing UI rule precedence.

- [x] **Step 4: Run focused and related title tests**

Run: `node --test test/titleOptimizationRuntimePromptBuilder.test.js test/titleOptimizationTitleAssemblyService.test.js`

### Task 2: Regression verification

**Files:**
- Test: existing project suite

**Interfaces:**
- Consumes: Task 1 prompt contract.
- Produces: evidence that unrelated Phase 7.4 and delivery automation behavior remains intact.

- [x] **Step 1: Run complete regression suite**

Run: `npm.cmd test`

- [x] **Step 2: Check patch integrity**

Run: `git diff --check`


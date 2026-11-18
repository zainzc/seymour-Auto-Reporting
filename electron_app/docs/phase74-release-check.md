# Phase 7.4 release verification

## Active contract: AI segments and runtime assembly

The direct-final-title experiment was reverted at the user's request. AI returns
titleSegments and descriptions. Runtime assembles the final title and applies
the existing mechanical and rule-contract checks. The direct-title prompt and
schema switch are no longer active.

The runtime assembles the title from configured segments, counts the actual
rendered text, and appends the verified SKU. AI selects facts and supplies
optional shorter equivalent wording through `compactValue` in the same call.
Each nonempty field also supplies ordered `contentUnits` with text, required,
retentionPriority and evidenceIds. Units are the rendering source for that field.
Runtime removes one optional unit in priority order (optional MPN first), recounts
the complete title, and immediately stops at 80 or fewer. Required units cannot
be removed. Unit responses do not trigger semantic phrase-appending repairs.
Every removal and before/after length is logged under lengthAdjustments.

If mandatory content still exceeds 80, runtime leaves a review draft rather than
silently dropping identity or fitment. Zero length failures cannot be promised
for arbitrary configurations and evidence. A fresh run exercises the unit schema;
old responses do not contain these decisions and their replay cannot predict it.

Description-only generation failures are counted separately and preserve a
writable title decision plus the existing description. They do not erase Item
Title or manufacture a title Needs Review. Prompt instructions require nonempty
descriptions even for retained titles.
Canonical side wording, configured literals and authoritative Prefix Rule parts
remain binding. Shorter wording is tried one segment at a time, recounting after
each change, before safely removable optional segments are dropped.

An unsupported AI Evidence Check phrase can be removed from a mixed segment only
when AI explicitly marks that same phrase SAFE_TO_OMIT with NO_CHANGE to buyer
selection. Other segment content remains. True conflicts remain reviewable.

Transmission components use General unless classification establishes a complete
transmission. A category containing the word Transmission does not itself select
the complete-transmission structure. Engine classification remains prefix 300.

## Offline checks

Run `npm.cmd test` and `git diff --check` from electron_app.

Replay saved request/response decisions without network or Airtable writes:

```powershell
node scripts/audit-phase74-log.cjs 'C:\path\to\run.jsonl'
```

This replay uses the configuration and evidence in each saved request. It does
not regenerate decisions or reselect structures, and cannot evaluate compact
alternatives absent from the original response. Its passing count measures
objective checks on saved responses; it is not a semantic accuracy score.

The November 10 09:51 log contains 100 responses. The recorded run completed 79;
the updated replay passes 82. Remaining blockers include 15 over-length titles,
three vehicle-evidence failures, and one AI material blocker (one record has two
blockers). Source discrepancies such as XC90 versus a cited 80 Series application
must not be accepted merely to reduce review counts.

## Release gate

A fresh representative run is required to exercise the new model output schema.
Inspect both Completed and Needs Review examples, checking source identity,
advertised year scope, material qualifiers, configured rules, restricted terms,
80 characters, SKU, and concise review explanations. In particular, verify the
Engine Tested omission, bell-housing structure, source-title displacement, long
canonical-side titles, build-date duplicates, and actual model conflicts.

Do not declare client handover readiness from unit tests or replay totals alone.
Confirm the packaged application uses the tested configuration digest and passes
the representative run with no unsupported Completed titles or avoidable reviews
in the agreed acceptance set. No live AI or Airtable batch was run for this change.

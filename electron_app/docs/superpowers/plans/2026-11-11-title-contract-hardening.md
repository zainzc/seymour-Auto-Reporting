# Title contract hardening implementation plan

Approved scope: the 2026-11-11 architecture audit. Preserve one normal AI call, applicable UI policy, review drafts and manual overrides.

1. Add failing regressions for polarity-changing shortening, contradiction-hiding deduplication, false canonical certainty and configured conditional terminology.
2. Make content units canonical facts under contract version 2. Keep compatibility adapters for old saved responses. Shortening must retain literal polarity/identifiers and be supported by the same supplied evidence; do not label AI equivalence independently verified.
3. Normalize source disagreement states and advertised scope certainty. Retain evidence and expose the difference between an advertised claim and supported application.
4. Pass conditional terminology alternatives and evidence decisions through the one-call contract. Apply only the selected configured outcome; implement remove actions.
5. Prevent contradictory material dispositions by schema. Keep missing duplicate audit metadata diagnostic. Preserve real blockers.
6. Compile structured length priorities and rendering metadata for both prompt and renderer, removing reliance on prose when structured policy exists. Keep one-at-a-time removal and recount.
7. Add build/contract identity and explicit per-record persistence events; retain existing write batching behavior to avoid unrelated concurrency changes.
8. Add an offline labeled acceptance runner and fixtures for objective constraints and known semantic failures. Run focused and full suites, diff checks, and document what still requires live held-out evaluation.

Do not change model or introduce a second semantic call. Do not change client policies while reducing redundant runtime paths.

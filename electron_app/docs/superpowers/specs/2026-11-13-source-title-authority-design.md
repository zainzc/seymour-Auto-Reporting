# Source Title Authority Design

## Intent

Align Phase 7.4 with client v5 source hierarchy. The current eBay title and raw Hollander/source title are approved lower-authority sources, so an ordinary listing fact already stated there may be preserved when no higher-authority evidence contradicts it.

## Policy

- Higher-priority configured evidence always wins.
- An ordinary source-title fact may be included when it is relevant, internally coherent, and not contradicted by stronger supplied evidence.
- Lack of repetition in another source is not itself a contradiction.
- Source-title evidence alone cannot authorize an MPN or a configured evidence-controlled claim such as Tested, warranty, Rebuilt, Remanufactured, or Complete.
- Source-title evidence cannot override a conflicting structured value or selected fitment application.
- UI-configured source priority, terminology, restricted terms, title structures, SKU rules, and the 80-character limit remain unchanged.

## Approach

Update the one-call AI contract so it applies the configured source hierarchy to existing-title qualifiers instead of requiring universal corroboration. Keep the existing deterministic guards for MPN and configured evidence-controlled terms. This is preferable to promoting all source-title text to authoritative status or adding keyword-specific exceptions.

## Success Criteria

- An uncontradicted ordinary source-title qualifier can be INCLUDED with its source evidence ID.
- A higher-priority contradiction prevents the source-title value from winning.
- MPN and configured evidence-controlled claims retain their stricter authorization rules.
- No extra AI call is introduced.

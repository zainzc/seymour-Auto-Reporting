# Shared Fitment Facts Design

## Intent

Build titles from facts shared by every fitment application inside the selected advertised year or year range. Do not concatenate mutually exclusive variant details or arbitrarily select one variant.

## Behavior

- For a selected range, a fitment qualifier is title-required only when every selected application supports it.
- For a selected single year, compare only applications covering that year.
- Variant-only facts are `NOT_APPLICABLE` to the shared title unless stronger item-specific evidence uniquely selects that variant.
- Core identity, configured UI rules, SKU placement, title structure, and the 80-character limit remain unchanged.
- Claim audit metadata cannot promote optional canonical title content.

## Approach

The preferred approach is a one-call AI contract that explicitly computes the selected-scope intersection, backed by a runtime scope guard using application IDs and year scopes. Prompt-only enforcement is too fragile; keyword comparison cannot safely understand fitment variants.


# @agent-ledger/engine

This is the pure TypeScript ROI engine. It has no runtime dependencies and does no I/O.

- The **server** uses it for authoritative numbers: analysis, the org roll-up and scenario comparisons.
- The **web** app uses the same code for the live preview while someone edits a draft model, so the preview and the saved result can't drift apart.

```bash
pnpm --filter @agent-ledger/engine test            # Vitest, hand-checked fixtures
pnpm --filter @agent-ledger/engine test:coverage   # V8 coverage
```

## Parameters

`resolveParams(orgDefaults, modelVersionParams)` builds `RoiParams`. It applies these layers in order, each overriding the one before:

1. built-in scalar defaults;
2. the org defaults (labour rates and token prices);
3. the model version's overrides.

`computeScenario(base, overrides)` then layers a scenario on top:

1. maps are merged key by key;
2. scalars are replaced;
3. `labour_rate_multiplier` and `token_price_multiplier` scale every rate and price.

| Param | Meaning | Default |
|---|---|---|
| `labour_rates` | Loaded $/hour: a `default` key plus optional per-category keys | org default ($85) |
| `token_prices` | Per model: `{input, output, cached_input}` in $ per 1M tokens. An `unknown` key acts as a fallback. | org defaults |
| `category_baselines` | Human-only minutes per task, used when a record has none | none |
| `default_review_minutes` | Human oversight per agent run | 2 |
| `partial_credit` | Value credited for a `partial` outcome (0..1) | 0.5 |
| `failure_rework_minutes` | Extra human minutes when a run fails | 5 |
| `platform_cost_monthly` | Fixed licences/infra allocated to the workspace | 0 |
| `adoption_multiplier` | Scenario lever that scales volume | 1 |

## Per agent run (`computeRun`)

```
rate          = labour_rates[category] ?? labour_rates.default
credit        = success: 1 | partial: partial_credit | failed: 0
baseline_min  = record.human_baseline_minutes ?? category_baselines[category] ?? null
                (null => excluded from value and hours, counted in excluded_count, warning "missing baseline")
value_usd     = credit × baseline_min / 60 × rate
token_cost    = ((tokens_in − cached) × input + cached × cached_input + tokens_out × output) / 1e6
                (model without a price => token_prices.unknown if present, else 0 and a warning "unpriced model")
review_cost   = (record.review_minutes ?? default_review_minutes) / 60 × rate
rework_cost   = failed ? failure_rework_minutes / 60 × rate : 0
cost_usd      = token_cost + review_cost + rework_cost
net_usd       = value_usd − cost_usd
hours_saved   = credit × baseline_min / 60 − (review_minutes + rework_minutes) / 60
```

## Per direct task (`computeDirect`)

```
labour_cost   = duration_minutes / 60 × rate          (outcome defaults to success)
```

## Aggregates (`analyze`, `computeResults`, `sumTotals`)

Totals are built per workspace, per category, per model and per month from additive components. They are derived the same way at every level, so an org roll-up equals the sum of its workspaces.

```
months        = Σ fraction of each calendar month covered by the period
platform      = platform_cost_monthly × months
runs, value, token, review, rework, hours  are each × adoption_multiplier
variable_cost = token + review + rework
cost          = variable_cost + platform
net           = value − cost
roi_ratio     = value / cost                          (null when cost = 0)
success_rate  = successes / runs
cost_per_successful_task = variable_cost / successes
payback_months = platform / (value − variable_cost)   (0 with no platform cost; null if never)
```

Every aggregate also carries `excluded_count` and `warnings[]` (unpriced models, missing baselines), so the UI can surface data quality.

**Agent vs direct comparison (`compareChannels`).** This covers each category present in both channels. It compares:

- the median agent cost per successful task with the median direct labour cost;
- the median human minutes per agent run (review + rework) with the median direct duration.

## Other exports

- `compareScenarios`: metric deltas between the base and up to three scenarios.
- `diffObjects`: path-level before/after changes, used for model diffs and audit events.
- `validateParams`: range checks on params and overrides.
- Period helpers: `monthsInPeriod`, `previousPeriod`, `daysInPeriod`.

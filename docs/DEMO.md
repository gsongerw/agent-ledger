# Two-minute demo

A script for showing Agent Ledger end to end. Start from a freshly seeded database (`pnpm db:seed --reset`) so the numbers match. You are signed in automatically as Avery Chen.

Before the demo, check that `demo-screens/demo-import.csv` has recent dates. Its dates fall in the 45 days before the day it was generated. To refresh it, run `pnpm --filter @agent-ledger/seed demo-csv`.

## 1. Overview: the answer first (20 s)

Open **Overview**. Read the headline aloud: across 4 teams, agents returned about $75K net at 2.2× ROI, and 60% of agent runs are in categories rated **Useful**, meaning cheaper than doing the task directly and about as reliable.

Point at the verdict chips under each team in the table. Engineering has 2 Useful, 1 Marginal and 1 Not useful categories. Then scroll to the savings chart. Bars are coloured by verdict, and Useful categories come first. The red bar left of the zero line is Engineering's Dependency upgrade: there the agent costs more per success than a person.

## 2. Engineering: four questions (30 s)

Select **Engineering Productivity**. Each section opens with its question and a one-sentence answer:

1. **Do agents pay for themselves?** Yes: net value and ROI for the period.
2. **How much are agents used?** Runs per week and the busiest categories.
3. **How reliable are they?** Success rate by category. Bug fix is the least reliable.
4. **Is an agent better than doing the task directly?** Walk the verdict table:
   - **Code review** is *Useful*: about 90% cheaper per success, with a success rate within 5 points of direct work.
   - **Bug fix** is *Marginal*: cheaper, but its success rate is far lower than direct work.
   - **Dependency upgrade** is *Not useful*: heavy review makes each successful agent run cost more than doing the upgrade by hand.

## 3. ROI assumptions: what if failures cost more? (25 s)

Select **ROI assumptions** (top right). Change **Rework per failure** from 5 to 60 min. The **Live impact** panel updates as you type: cost rises and net value falls, before anything is saved. Point out that the cost change is shown in a neutral colour; red appears only if net value goes negative.

Select **Discard** to keep the seeded numbers. Or select **Save** to apply the change everywhere straight away; the change then appears in **Activity**.

## 4. Add dataset: the verdict flips (35 s)

Select **Add dataset** at the top of the sidebar:

1. Choose **Engineering Productivity** and name the dataset "Upgrade bot runs". Leave the kind as *Agent runs*.
2. Upload `demo-screens/demo-import.csv`. The mapping step recognises the messy headers ("When", "Workflow", "LLM", "Input toks", ...) and keeps "Notes" as extra data.
3. Select **Review rows**. 3 rows have errors: an impossible date, a missing category and text in a token column. They are skipped. One run uses `internal-llm-v2`, a model with no token price, so it is flagged as a warning.
4. Select **Import 321 valid rows**, then **See the Engineering Productivity analysis**.

Dependency upgrade is now **Useful**: 300 lightly reviewed runs bring its cost per success well under direct work. Engineering's share of runs in Useful categories rises from about 63% to about 80%.

## 5. Benchmarks: the outside view (10 s)

Open **Benchmarks** and switch tabs:

- **Anthropic Economic Index**: agents automate far more tasks than chat use does.
- **METR task length**: agent success drops on long tasks.
- **Exgentic agent traces**: what an agent session costs.

Each tab links to its public source.

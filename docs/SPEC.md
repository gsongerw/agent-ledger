# Agent Ledger: demo specification (v2, simplified)

This replaces the enterprise spec. The enterprise version is kept on the `enterprise-v1` branch.

## Purpose
A focused, easy-to-use app that answers one question with evidence:

**Are AI agents worth it compared with people doing the same work directly in software?**

It answers that question from public benchmark data and from per-team datasets, and it lets the user add their own dataset and get the same analysis. It is meant for desktop use and must be quick to demo and easy to explain.

## Questions the app must answer
For each question, the app shows the chart or table, the computed answer, and the caveat that applies.

1. **ROI.** What net value do agents create after token, review, rework and platform costs? What is the ROI ratio, and how many hours do they save?
2. **Usage.** How often are agents used (runs per week, trend), and on which task categories?
3. **Reliability.** How often do agent runs succeed vs fail, overall and by category? What does a failure cost in rework?
4. **Usefulness vs using the software directly.** For each task category done both ways, compare agent runs with direct human tasks on:
   - human minutes per successful task (agent: review plus rework time; direct: hands-on duration), and the time saved;
   - cost per successful task (agent: tokens plus review plus rework labour; direct: labour);
   - success rate, agent vs direct;
   - a verdict per category, using these exact rules:
     - **Useful:** the agent is cheaper per success AND its success rate is at most 5 points below direct;
     - **Marginal:** the agent is cheaper but its success rate is more than 5 points lower, OR it saves less than 20% of the cost;
     - **Not useful:** the agent costs the same or more per success;
     - **Not enough data:** fewer than 30 tasks on either side, or no baseline.

   Also show a headline **usefulness share**: the percentage of agent runs that fall in Useful categories.
5. **Benchmarks.** What do the three public datasets say?
   - **Anthropic Economic Index:** agent (API) vs direct chat. Automation share and speed-up.
   - **METR:** agent success rate by task length, set against timed human baselines.
   - **Exgentic agent traces:** cost, tokens, calls and duration per session, by workload.

   A dataset switcher (tabs) moves between the three. The data is in `seed/reference.json`.

## Users and access
- **One admin user** (Avery Chen), signed in automatically. There is no login page, no roles and no user management.
- No sharing features of any kind.

## Structure
- **Workspaces** stay as they are now, one per team or industry: HR Service Delivery, Finance Operations, Engineering Productivity, Customer Support. Each holds datasets.
- **Datasets** have a kind: `agent_runs` or `direct_tasks`. The record fields are the same as now.
- **ROI assumptions:** a single editable set per workspace (no versions, drafts, approvals or scenarios), inheriting from org-wide defaults. The fields are:
  - hourly labour rate (default plus per category);
  - token prices per model;
  - human baseline minutes per category;
  - review minutes;
  - partial credit;
  - rework minutes per failure;
  - platform cost per month.

  Editing a value previews the impact live, and Save applies it straight away.
- **Activity:** a read-only list of fake, pre-seeded events, labelled "Sample activity". Nothing is actually recorded.

## Pages (sidebar, desktop)
1. **Overview.** The headline answer in one sentence, generated from the data. For example: "Across 3 teams, agents returned $91.9K net (3.4× ROI) in the last 90 days; 72% of agent runs are in categories where the agent beats doing it directly."
   - KPI strip: Net value, ROI, Hours saved, Agent runs, Success rate, Usefulness share.
   - A workspace table with a verdict column, where clicking a row opens the workspace.
   - The ranked chart "How much does each successful task save with an agent?" (single series, saving per success).
2. **Workspace.** A period picker, then one section for each question (ROI, Usage, Reliability, Usefulness).
   - Every KPI has a "How is this calculated?" popover showing the real numbers.
   - The usefulness table carries the verdict chips.
   - The no-baseline fix: a one-click "Use N min (median of direct tasks) as baseline".
3. **ROI assumptions** (per workspace). A simple form with inherited values shown as placeholders, live impact, and Save.
4. **Datasets.** A list across all workspaces, filterable by workspace, with a prominent **Add dataset** button. The guided flow is:
   1. Name, workspace and kind.
   2. Upload a CSV (or download the template).
   3. Map the columns (auto-mapped where possible).
   4. Review the errors and warnings.
   5. Import.

   Dataset detail has an editable records grid (inline edit, add, delete), an issues filter and CSV export.
5. **Benchmarks.** The three public datasets, with dataset tabs.
6. **Activity.** The fake log.

## Remove from the enterprise build
- Auth modes, sessions, CSRF hardening and the login page. Keep one hard-coded admin user. The middleware should stay simple and safe for localhost.
- RBAC, memberships, the members and users pages, and org-admin concepts.
- Model versioning, drafts, approval requests, four-eyes rules, diffs and scenarios.
- The real audit table and its triggers, and the audit-log page.
- Org defaults versioning (keep one editable defaults record), the setup checklist, bulk-edit complexity beyond delete, and saved views.
- Mobile layouts, which are not needed.
- Remove dead code, routes, tables (through a new migration, or by resetting the migrations cleanly) and tests that cover removed features.

## Keep
- The engine package and its tests, extended with the usefulness metrics and verdict.
- The upload wizard, the records grid, the calculation popover, the trend chart and its fixes, the design system (`docs/DESIGN.md`), and seeded sample data marked as sample.

## Acceptance criteria
- **D1:** `pnpm install && pnpm db:migrate && pnpm db:seed && pnpm dev` works. `docker compose up --build` is configured correctly (static check). `pnpm typecheck`, `lint` and `test` all pass.
- **D2:** Every page loads with no console errors, signed in automatically as the admin.
- **D3:** Each of the questions above is answered on screen with real computed numbers. The usefulness verdict follows the exact rules, and engine tests cover each verdict branch.
- **D4:** Add dataset works end to end: create, upload a messy CSV, map, see errors, import. The new data changes the workspace analysis. Records can be edited, added, deleted and exported.
- **D5:** Editing ROI assumptions previews the impact live, Save updates the analysis, and the change appears in the Activity list for that session (adding to the sample events in memory is fine).
- **D6:** The Benchmarks tabs switch between the three public datasets, with source links.
- **D7:** There are no sharing, login, role, approval or audit-system features anywhere in the UI or API.
- **D8:** It looks polished at 1440×900 and 1280×800, per `DESIGN.md`. A first-time user can find "Add dataset" and the headline answer within 10 seconds.
- **D9:** A Playwright e2e smoke suite covers D2–D6, and a screenshot script captures every page at 1440×900.

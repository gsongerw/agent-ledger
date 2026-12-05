# Round 1 — UX/design feedback (feedback agent)

Screenshots referenced as `NN-…` are in `e2e/screenshots/`. Letter-prefixed shots (`a-…` to `v-…`) are in `/tmp/claude-0/s/406067424253/scratchpad/shots/`.

**Verdict.** It doesn't read as vibe coded. It reads as a calm, competent internal tool. But it still behaves more like a report than a platform:
- numbers don't drill down to records;
- the trend chart is misleading;
- analysts can't clean data from where they find a problem;
- finance can't trace a dollar figure back to the runs behind it;
- onboarding is a static sentence.

## P0
1. **The Analysis trend chart looks like a collapse.**
   - Problem: at 90D there are only 4 monthly points, and the partial December bucket plunges from $7.5K to $1.3K.
   - Granularity: weekly for periods of 120 days or less, monthly otherwise.
   - Partial bucket: show it as a run-rate hollow point labelled "projected", or drop it and add a footnote.
   - Context: always show at least 6 buckets. Show the prior months greyed and shade the selected period.
   - Add a net line, or fill between value and cost.
   - Files: `analysisBits.tsx` (TrendSection), `charts/Charts.tsx`, and a `by_week` aggregate in the engine.
2. **No drill-down from numbers to records.**
   - Breakdown rows (category/model/agent-vs-direct) should link to `/w/:slug/datasets/:agentDatasetId?category=…&from=…&to=…`. Add a trailing chevron column and row hover.
   - Every KPI gets a "How is this calculated?" popover (see addition 1).
   - Overview net-value bars should link to their workspace.
   - Add `onRowClick` to the ui Table.
3. **Grid filters are not in the URL, and there is no issues filter.**
   - Move search/category/outcome/model/sort/date-range into query params using `useParamState` (they are in `DatasetDetail.tsx` around lines 122–127).
   - Add an "Issues" select: All rows / Missing baseline / Unpriced model / Failed.
   - Show a "Showing N of M" count.
   - Flag cells with a 2px warning left border and a tooltip.
   - The server needs the matching filter params.
4. **The agent vs direct comparison is not honest.**
   - Leave request says "Agent cheaper, saves $19" while those runs have no baseline and earn $0 value.
   - "Agent human min" is always 2, which is just the default review minutes echoed back.
   - The Cheaper/Less time columns always say Agent.
   - The header says "620 direct" while the section says "based on 336".
   - Fixes:
     - show n for both sides ("238 runs / 69 tasks");
     - add a "Low sample" chip (<30 direct tasks) or a "No baseline" chip, and grey the saving;
     - show "2 min (model default)" in tertiary text when the value comes from the param;
     - replace the winner columns with a single "Saving per task" column with an arrow;
     - add a caveat sentence under the title.
   - The engine adds `n_direct` and `review_source`.
5. **The meta-row counts disagree with the KPIs.** The header shows lifetime totals (2,300 runs); the KPIs show period totals (1,188). Show period counts in the header and put the lifetime totals in a tooltip.
6. **Unsaved model edits are lost on navigation.** Add a React Router `useBlocker` with a ConfirmDialog ("Discard unsaved changes to draft v3?" with "Discard" and "Keep editing") plus `beforeunload`. Apply the same to `OrgDefaults.tsx`.
7. **The Members "Add a member" row is misaligned.** The helper text pushes the Role select down.
   - Put everything in one flex row with `align-items: flex-end`, and move the helper text onto a full-width line below.
   - Replace the email field with a Combobox over org users, with "Invite new@…" as the last option.
8. **The sidebar footer shows the wrong role.** Jordan shows "Member" everywhere.
   - Show the role in the current workspace ("Admin · HR Service Delivery").
   - On org pages show "Member · 2 workspaces".
   - Add a role chip next to each workspace in the switcher.
9. **Key columns are hidden by overflow at desktop widths.**
   - Overview: Freshness and Warnings are off-screen at 1440; Net/ROI/Hours/Model are off-screen at 1024.
   - Workspaces: ROI model and Created are hidden at 1024.
   - Fixes:
     - drop Business unit to a second line;
     - collapse Value/Cost into a tooltip on Net;
     - merge model + freshness + warnings into a single "Status" cell;
     - add a right-edge fade when a table scrolls horizontally;
     - auto-collapse the sidebar to 56px below 1280.

## P1
10. **A new workspace needs real onboarding.**
    - Build a SetupChecklist with these steps: invite admin → agent-runs dataset → upload & map → direct-tasks (optional) → draft model → approve. Each step has a done state and a CTA.
    - Add a "Workspace admin" combobox to the create dialog.
    - Hide the toolbar and freshness meta when there is no data.
11. **Audit is invisible to viewers.**
    - Give viewers a read-only feed of model approvals and dataset uploads; member changes stay admin-only.
    - Add model history to the model chip popover on Analysis.
    - Hide nav items that would only lead to a lock screen.
12. **Approval workflow.**
    - Add a status "Awaiting approval" and a "Request approval" button that lets an editor pick an approver.
    - The approve dialog shows the diff, the impact deltas, and a required note.
    - Show an "Approvals waiting: N" count in the Workspaces list and on the sidebar's ROI model item.
    - Schema: `submitted_at`, `submitted_to`.
13. **The live preview should show two deltas: "vs approved v2" and "your edits"** (in accent, shown only when dirty). The diff dialog includes unsaved values (marked with a dot) and a per-row net impact.
14. **Make inherited and overridden values distinguishable.**
    - An inherited value is placeholder text in an empty input; typing creates an override.
    - Show an accent dot plus a "Reset to org default" icon button only on overridden rows. Remove the "Override" pill.
    - Change the token-price suffix to "$/1M tok".
15. **Versions column.** Make it sticky. Show the first line of each version's notes, add a "Compare with…" overflow item, and add "Duplicate as new draft".
16. **Scenarios.**
    - Clicking a row opens an edit drawer.
    - Replace the trash button with a "…" menu (Edit, Duplicate, Delete).
    - Use 44px rows or put the delta inline.
    - Add "Open in Analysis" (`?scenario=`).
    - Remove the stray scrollbar line and the "2 scenarios." footer.
17. **Org defaults.**
    - Use spreadsheet-style borderless cells with 36px rows.
    - Merge the key and label columns, with the key in a tooltip.
    - Make delete a row-hover action.
    - The publish dialog lists affected workspaces with net deltas.
    - Add a versions list.
18. **Add record / inline edit.** Make category and model Comboboxes over the existing values plus priced models, with a "Create 'X'" option and a no-price warning. Make Outcome a select editor in the grid. Mark which fields are required.
19. **Grid layout.**
    - Make checkbox + Occurred at sticky.
    - Reorder the columns: Occurred at, Category, Outcome, Model, Baseline, Review, tokens…, ref, actor.
    - Make the token columns 110px wide.
    - Move the required marker into the header tooltip.
    - Make the empty message sticky-left.
20. **Bulk actions.**
    - Add a bulk bar that replaces the filters while rows are selected: Set category, Set outcome, Set baseline, Export selected, Delete.
    - Add a "Select all N matching" option.
    - The server needs a bulk-patch endpoint.
21. **Upload wizard.**
    - Add a "Download CSV template" button and a field table (Field / Required / Example).
    - Split the review into Errors (blocked) and Warnings (imported, flagged); for example, an unknown model gets a warning with "Add price".
    - Remember the last mapping for each dataset.
    - Make the wizard full width.
    - Fix the tab focus ring with `outline-offset: -2px`.
22. **Error state.** On error, render only the ErrorState with retry: no KPI strip and no endless skeletons. Copy: "Couldn't compute this analysis. The server returned an error (…). Retry, or try a shorter period."
23. **Comparison labels.**
    - YTD: "vs same period last year".
    - QTD: "vs previous quarter to date".
    - Custom: "vs prior N days".
    - Never "vs prev 339 days".
24. **List pages (Datasets, Workspaces).**
    - Use single-line 36px rows, with the description on a second line at a 52px row or in a tooltip.
    - Datasets columns: Issues, In analysis, Last upload (actor + relative time).
    - Workspaces columns: Net value (90D), Last activity, Pending approval, Setup N/6.
    - Add search and a "…" row menu.
    - Drop "Your role" for org admins.
25. **Overview "No approved model".**
    - Show the badge only, with "—" in the numeric cells.
    - Add a row action: "Review draft v1 →" for admins, "Nudge owner" for others.
    - Make the chart label a link.
26. **Mobile.**
    - Below 768px, render the workspace table as a stacked list: name, then "Net · ROI · hours", then a status chip.
    - Put Net right after the key column in the breakdown tables.
27. **Audit filters.**
    - Put all filters in one row: workspace, actor, entity, date range (reuse the PeriodPicker popover instead of native dates), search.
    - Add a filtered Export CSV.
    - Drop the redundant trailing action word.

## P2
28. **Overview bar chart.** Use an 8px bar gap with each label to the right of its own bar. Align the "View as table" button consistently, to the right of the section head.
29. **Dataset detail.** Move Source into the meta row and clamp the description to one line with a "More" link.
30. **Trash buttons.** Use a ghost IconButton in tertiary text that turns red on hover, revealed on row hover. Do this everywhere.
31. **Members role cards.** Replace the cards with a permission matrix table under a "What each role can do" disclosure.
32. **Benchmarks.**
    - Give each row its own "Use 67.8 min →" action.
    - Remove the cost chart that duplicates the table, or turn it into "Your cost per run vs benchmark".
33. **Diff dialog font.** Use the sans font for human labels; keep mono for model ids only.
34. **Analysis footer.** Replace "Computed in 4.1 ms" with "Computed from approved model v2 (approved Jul 10 by Jordan Patel) · org defaults v2 · sample data".
35. **User menu.** Add a user menu in the sidebar footer (Theme, Keyboard shortcuts, Sign out) and a "/" shortcut to focus search.

## High-leverage additions
1. **"How is this calculated?" drill-through** on every KPI and breakdown cell. It shows:
   - the formula filled in with actual numbers for the period;
   - the model and defaults versions;
   - the excluded runs;
   - a link to view the N records in a pre-filtered grid.
2. **Copy link plus named saved views per user.** Extend URL state to grid filters and the Overview sort.
3. **A persisted workspace setup checklist** computed from real state. Also show a "Setup 3/6" chip on the Workspaces list.
4. **A data-quality inbox per workspace.**
   - Issues: unpriced models, missing baselines, failed-run spikes, stale data (>14 days).
   - Each issue has a one-click fix.
   - Show a count badge in the sidebar.
5. **Approval requests:** pending queue, approve dialog with diff + impact + note, and history visible to viewers.

## Must not regress
- The restrained palette, one accent colour, Inter with tabular numbers, hairline tables, 6px radii, and the well-tuned dark mode.
- The KPI strip with vertical hairlines, delta chips, and formula tooltips.
- Provenance: the model chip in the title, the meta row, and the sample-data labels.
- URL state for period, model, and scenario.
- The "Add baseline" deep-link fix pattern (copy it everywhere).
- The model editor: sticky unsaved chip, live-impact rail, struck-through diff, self-approval block, and viewer banner.
- The upload wizard: auto-mapping with samples, row errors, and append/replace.
- Grid keyboard navigation, inline editing, and undo toast.
- Layout-matched skeletons, the no-approved-model empty state with draft preview, and focus rings.
- Chart conventions: titles as questions, View as table, direct labels, agent blue / direct slate / cost orange.
- The activity timeline grouped by day with expandable diffs.

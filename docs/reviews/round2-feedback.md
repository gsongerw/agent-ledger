# Round 2: UX/design feedback (feedback agent)

Reviewed commit 19c6536 (the round-2 code is ec4b77f). Screenshot references:
- `fb2/…` = `/tmp/claude-0/s/406067424253/scratchpad/fb2shots/`
- `demo/…` = `demo-screens/`
- `e2e/…` = `e2e/screenshots/`

## Verdict
The app does not look vibe coded, and it is now clearly a platform:
- breakdown rows drill down to the records grid;
- the "How is this calculated?" popover is the best thing in the app;
- there is an issues filter with bulk edit, approval routing, a setup checklist and an unsaved-changes blocker.

Three things hold it back:
- approvals look ungoverned;
- several round-1 items are untouched (org defaults, scenarios, trash buttons, the "Computed in X ms" footer, the `*` markers);
- the second chart on the Overview answers its question poorly.

## Re-score of round-1 items
- **DONE:** 1, 3, 5, 6, 7, 10, 11, 13, 20, 26, 28.
- **PARTIAL:** 2, 4, 8, 9, 12, 14, 18, 19, 21, 24, 25, 27, 35.
- **NOT DONE:** 15, 16, 17, 29, 30, 31, 32, 33, 34.
- **Regression:** self-approval by org admins (`server/src/routes/model.ts:185`, `can_self_approve: orgRole==='admin'`). The seed data even has v2 created and approved by Avery.

Notes on the partial items:
- **2:** the drill-down works only through the category name, which looks like plain text. The rest of the row isn't clickable and there is no chevron.
- **4:** Leave request still shows a $19 saving in full strength next to its "No baseline" chip. "partly model default" repeats on every row. "Low sample" appears only in the footnote.
- **8:** the org admin's footer reads "Admin · HR Service Delivery".
- **9:** at 1024px the Status cell clips its text ("v3 awaiting approva").
- **14:** the "Override" pill is still there.
- **19:** the `*` markers are still in the column headers, and "Input tokens" is clipped at 1440px.
- **21:** the template link is tiny, there is no field table, and the focus ring on the Upload tab is clipped.
- **24:** no search, no row menu, and "Your role" is still shown for the org admin.
- **25:** no row action.
- **27:** still native date inputs, the filters wrap onto a second line, and the trailing action word remains.
- **35:** there is no "/" shortcut.

## P0
1. **Approvals look ungoverned.**
   - **Problem.** Avery requested approval of v3 from Riley, yet:
     - Avery's Overview says the request is "waiting for **your** approval … from Avery Chen";
     - Avery is offered "Approve v3" and "Review and approve";
     - Riley, the approver, is shown "Withdraw request" and "Save draft".
   - **Fix.**
     - Only the user in `submitted_to` sees the approval banner and approve buttons. Everyone else sees the status "Awaiting Riley Brooks".
     - Only the requester can withdraw. Save draft is for editors who aren't the approver.
     - Remove self-approval by org admins. If it has to stay, make it an explicit "Override four-eyes" with a required reason that is flagged in the audit log.
     - Reseed v2 so that a different person approves it.
   - **Files:** `Model.tsx` (~876 `selfBlocked`), the `Overview.tsx` banner, `server/src/routes/model.ts:185,288`, the seed.
2. **The agent vs direct comparison is still dishonest.**
   - **Problem.** Leave request shows a $19 saving in full strength despite "No baseline" and $0 value.
   - **Fix.**
     - Grey out the saving and prefix it with ≈.
     - Show the "Low sample" chip in the row.
     - Add the highest-leverage action in the app: **"Use 14.6 min (median of 77 direct tasks) as baseline"**. One click writes the category baseline into the draft model. Offer the same action from the Data quality row and from the bulk "Set baseline" dialog.
   - **Files:** `analysisBits.tsx`.
3. **The sidebar footer shows the wrong role for org admins.**
   - **Fix.**
     - For an org admin who isn't an explicit member, show "Org admin · viewing HR Service Delivery".
     - On org-level pages, show "Org admin · N workspaces".
     - On the login page, shorten Morgan's subtitle to "Viewer in 4 workspaces".
   - **Files:** `AppShell.tsx:141` (`roleSummary`).

## P1
4. **KPI info icons.**
   - **Problem.** The 13px calculator glyph next to an already-underlined label reads as a smudge.
   - **Fix.** Drop the icon and make the label itself the popover trigger (dotted underline, `cursor: help`). Fold the formula tooltip into the popover.
   - **Files:** `ui/overlay.tsx:148`, the KPI component in `ui/display.tsx`, `styles/ui.css:1144`.
5. **Overview "Where is an agent cheaper" chart.**
   - **Fix.**
     - Replace it with a single-series ranked horizontal bar chart of **saving per successful task** (direct $ − agent $), in agent blue, sorted from largest to smallest.
     - Label bars directly, e.g. "$145 · 21× cheaper".
     - Show "No baseline" and "Low sample" chips, and grey out those bars.
     - Show the top 8 plus "Show all 13".
     - Each row drills down to its category.
     - New title: "How much does each successful task save with an agent?"
     - Optional toggle: "Total saving (90D)" = saving × successes.
     - In the table view, fix the clipped Direct $/success column.
   - **Files:** `Overview.tsx:296`, `charts/Charts.tsx`.
6. **"partly model default" repeated on every row.**
   - **Fix.** Remove the per-row line. Mark the header "Agent human min †" and add one footnote: "† Review time falls back to the model default (2 min) where runs don't record it; N% of runs". Show ≈ only on rows that are 100% default.
   - **Files:** `analysisBits.tsx:315`.
7. **Read-only and approved model pages.**
   - **Fix.**
     - Render read-only values as plain text instead of disabled inputs.
     - Replace the five "No change vs approved" lines with "vN vs vN-1" deltas, or hide the rail.
     - Show the approval note and the first line of the request note under each version.
     - Replace the "Override" pill with an accent dot plus a reset icon.
   - **Files:** `Model.tsx`.
8. **Records grid.**
   - **Fix.**
     - Remove the header `*` markers (say "Required" in the tooltip and the form instead).
     - Mark flagged cells with a 2px warning left border and a Radix tooltip, not a filled orange box.
     - Keep the toolbar on one row with Add record pushed right (`margin-left:auto`).
     - Show a banner in Issues → Missing baseline that recommends setting a category baseline.
     - Rename "Set…" to "Edit field".
   - **Files:** `RecordsGrid.tsx:384`, `DatasetDetail.tsx`.
9. **Analysis footer.**
   - **Fix.** Replace "Computed in 4.5 ms by the ROI engine" with "From approved model v2 (approved Jul 10 by Jordan Patel) · org defaults v2 · data through Dec 5 · sample data".
   - **Files:** `Analysis.tsx:182`.
10. **Org defaults, Scenarios and trash buttons.**
    - **Fix.**
      - Use spreadsheet-style borderless cells.
      - Merge the key and label columns.
      - Show a ghost trash button only on row hover; it turns red on hover.
      - In Scenarios, remove the stray scrollbar line and the "2 scenarios." footer, and add a "…" menu with Edit / Duplicate / Delete.
    - **Files:** `OrgDefaults.tsx`, `ScenariosPanel.tsx`, `Members.tsx`.
11. **New-workspace empty state.**
    - **Fix.**
      - Delete the second "Three steps" empty state that sits under the checklist.
      - Hide the toolbar and meta row until data exists.
      - Show completed steps with a green check and secondary text, not a strikethrough.
      - For users who aren't admins, show "Ask an org admin" plus copy link.
    - **Files:** `SetupChecklist.tsx`, `Analysis.tsx`.
12. **The YTD trend invents history.**
    - **Problem.** Weeks before the workspace or its first record show net values made of platform cost only.
    - **Fix.** Start the context buckets at `max(workspace.created_at, first record)`.
    - **Files:** engine trend aggregation, TrendSection.
13. **Activity and Audit filters.**
    - **Fix.**
      - Use the PeriodPicker instead of native date inputs, and keep the filters on one row.
      - Drop the trailing action word.
      - Merge the "superseded" event into the approve event, and show the approval note inline.
    - **Files:** `Activity.tsx`, the audit page.

## P2
14. **Upload.** Add a secondary "Download CSV template" button and a Field / Required / Example table, use `outline-offset: -2px` on the tab focus ring, and right-align numbers in the preview.
15. **KPI strip at 1024px.** It wraps 3+2 and leaves an empty cell. Keep 5 compact columns at ≥1024px.
16. **Workspaces list.** Drop the role column for org admins. Make the "Draft vN" chip neutral, and keep warning colour for real problems only.
17. **Dataset header.** Remove the duplicated "Sample data / Source: Sample data". Wrap the title on mobile instead of truncating it.
18. **Benchmarks.** Add a per-row "Use 67.8 min →" action, and remove the cost chart that duplicates the table.
19. **Live preview.** Cost increases are shown in red, but DESIGN.md reserves red for negative net values. Use neutral text with an arrow for cost, and colour only net.
20. **Mobile grid.** At <768px, show a stacked record list with an edit sheet.

## Ship-readiness
It's close. A buyer would notice these within 30 seconds:
- the requester is told she is the approver (P0-1);
- the Overview chart doesn't answer its own title (P1-5);
- the calculator glyphs and the "Computed in 4.5 ms" footer;
- Leave request shows a $19 saving next to "No baseline".

Fixing P0-1 to P0-3 and P1-4, 5, 6 and 9 clears these first-impression problems.

# Agent Ledger — design system

The goal: it should look like a mature internal tool that a finance partner trusts and an analyst can live in all day (think Linear, Stripe Dashboard, Retool's better screens, Mercury). **Not** like a generated landing page.

## Things that make UI look "vibe coded" — banned
- Gradients on backgrounds, text or buttons; glassmorphism; glows; drop shadows on every card.
- Emoji or decorative icons in headings, KPI cards or nav labels.
- Purple/indigo "AI" accent, rainbow chart palettes, neon.
- Card soup: every block in its own rounded shadowed card with big padding. Prefer sections separated by whitespace and hairline rules; use a bordered surface only for things that are genuinely objects (a table, a form panel, a dialog).
- Huge hero numbers with tiny context. Every KPI states its period and its comparison.
- Centered layouts with max-width 800px on a data app; marketing-style headings ("Unlock the power of…").
- Rounded-full pill buttons everywhere, oversized border radius (>8px).
- Inconsistent spacing; ad-hoc pixel values. Placeholder lorem text. Fake avatars.
- Default component-library look without adaptation (raw shadcn defaults, MUI defaults).
- Animations that delay content; skeletons that do not match the final layout.

## Principles
1. **Density with calm.** 13–14px base UI text, 32px control height, compact tables (36px rows), generous outer page margins (24–32px). Information first.
2. **Typography carries hierarchy, not color.** One sans family; weights 400/500/600 only; numbers in tabular figures.
3. **One accent, used for action and selection only.** Status colors only for status.
4. **Tables are first-class**: sticky header, right-aligned numerics, sortable headers with clear indicators, row hover, sticky first column on narrow screens, totals row where meaningful.
5. **Provenance is visible**: model version chip, period, data freshness and warnings on every analytical view.
6. **Every state designed**: empty, loading, error, no permission, partial data.

## Tokens (CSS custom properties; light theme primary, dark theme via `[data-theme=dark]` and `prefers-color-scheme`)
```
--font-sans: "Inter var", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;  (self-host Inter via @fontsource/inter, enable font-feature-settings "cv11","ss01", "tnum" for numeric cells)
--font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

Type scale (px / line-height): 12/16 caption · 13/20 small/UI · 14/20 body · 16/24 section title · 20/28 page title · 28/34 KPI value
Spacing: 4px base — 4, 8, 12, 16, 20, 24, 32, 40, 48
Radius: 4 (inputs, chips), 6 (buttons, panels), 8 (dialogs). Never more.
Control height: 32 (default), 28 (compact, in tables), 36 (large/primary page action)

Light:
--bg: #FFFFFF          page
--bg-subtle: #F7F7F8   sidebar, table header, inset areas
--bg-hover: #F0F1F3
--border: #E4E5E9      hairlines
--border-strong: #D0D2D8 inputs
--text: #16171A
--text-secondary: #5B5F6B
--text-tertiary: #8A8F9C
--accent: #1F5FD6      action/selection (calm blue) ; --accent-hover: #1A51B8 ; --accent-subtle: #EAF1FD
--positive: #1A7F4B ; --positive-subtle: #E7F5EE
--negative: #C2332F ; --negative-subtle: #FCECEB
--warning:  #A15C00 ; --warning-subtle: #FDF3E3
--focus-ring: 0 0 0 2px #FFFFFF, 0 0 0 4px #1F5FD6

Dark: bg #0F1012, bg-subtle #16171A, bg-hover #1E2024, border #2A2C31, border-strong #3A3D44, text #ECEDEF, text-secondary #A3A7B1, text-tertiary #737885, accent #5B8DEF, positive #3FB27F, negative #EF6B66, warning #E0A23A.

Chart palette (categorical, colorblind-safe, ordered): #1F5FD6, #E07B39, #2A9D8F, #8E6BBF, #C2A33A, #6B7280
Agent channel always = chart color 1 (#1F5FD6); Direct human channel always = #6B7280 slate (neutral, so the comparison reads as "agent vs baseline").
Value = positive green line/area; Cost = chart color 2 (#E07B39) — never red for cost (red is reserved for negative net / errors).
```
Shadows: only on floating layers (menus, popovers, dialogs, toasts): `0 4px 16px rgba(16,17,26,.08), 0 1px 3px rgba(16,17,26,.06)`.

## Components (build a small in-house kit in `web/src/ui/`, on Radix UI primitives for behaviour/accessibility)
Button (primary/secondary/ghost/danger; sizes 28/32/36; loading state), IconButton (lucide-react icons, 16px, stroke 1.75), Input, NumberInput (with unit suffix like "$/h", "min", "$/1M tok"; tabular numbers; keyboard increments), Select, Combobox, Checkbox, Switch, Tabs (underline style), SegmentedControl (period picker), Badge/Chip (status: approved=positive-subtle, draft=warning-subtle, superseded=neutral), Tooltip, Popover, DropdownMenu, Dialog + ConfirmDialog, Toast, Skeleton, EmptyState (icon optional, title, one sentence, primary action), Table (sortable, sticky header, numeric alignment, totals row), DataGrid (virtualised with @tanstack/react-virtual, inline editing, keyboard nav: arrows/Enter/Esc/Tab), KPI (label · value · delta chip with arrow and "vs prev 90 days" · optional sparkline), PageHeader (breadcrumb, title, actions, meta row with model chip + period + freshness), Sidebar, Stepper, DiffView (before/after table with changed values highlighted), Banner (info/warning/error, inline).

## Data visualization
Load and follow the `dataviz` skill for chart craft. Use Recharts or visx consistently (pick one). Rules:
- Direct labels over legends when ≤ 3 series; legends top-left, never inside the plot.
- Gridlines horizontal only, #E4E5E9 (dark: #2A2C31), axis labels 12px text-tertiary; no chart borders.
- Lines straight point-to-point (no monotone smoothing); 2px stroke; dots only on hover.
- Tooltips: compact, aligned values, formatted with units, period label at top.
- Format: currency `$1.2M`, `$84.3K`, `$612`; percents 1 decimal; ratios `4.2×`; hours `1,240 h`. Use `Intl.NumberFormat`.
- Every chart has a title stating the question it answers, and an accessible data table fallback (visually hidden or toggle "View as table").

## Layout
- App shell: sidebar 240px (collapsed 56px), content max-width none, page padding 32px (24 at <1280, 16 at <768).
- Grid: 12 columns, 24px gutters. KPI strip: 5 equal columns on desktop, 2 on tablet, 1 on mobile; KPIs separated by vertical hairlines inside a single bordered strip (not 5 separate cards).
- Page header 64px area; sticky when scrolling long tables.

## Copy
Sentence case everywhere. Plain, specific labels ("Loaded hourly rate", not "Rate"). Numbers always with units. Explain derived metrics on hover via tooltip with the formula. Error messages say what happened and what to do.

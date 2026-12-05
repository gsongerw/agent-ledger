import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { api } from '../api/client';
import { keys, useRecords, type RecordQuery } from '../api/queries';
import type { FieldInfo, Page, RecordIssue, RecordRow } from '../api/types';
import { Checkbox } from '../ui/controls';
import { Badge, Skeleton } from '../ui/display';
import { useToast } from '../ui/overlay';
import { count } from '../lib/format';

const WIDTHS: Record<string, number> = {
  occurred_at: 168,
  task_category: 190,
  task_ref: 120,
  actor: 170,
  model: 180,
  tokens_in: 132,
  tokens_out: 140,
  tokens_cached: 160,
  duration_minutes: 140,
  outcome: 112,
  human_baseline_minutes: 180,
  review_minutes: 140,
};
const SELECT_W = 40;

/** Identity first, then what drives value (outcome, model, baseline, review), then tokens, then references. */
const ORDER = [
  'occurred_at',
  'task_category',
  'outcome',
  'model',
  'human_baseline_minutes',
  'review_minutes',
  'tokens_in',
  'tokens_out',
  'tokens_cached',
  'duration_minutes',
  'task_ref',
  'actor',
];
export function orderFields(fields: FieldInfo[]): FieldInfo[] {
  const rank = (k: string) => {
    const i = ORDER.indexOf(k);
    return i === -1 ? ORDER.length : i;
  };
  return [...fields].sort((a, b) => rank(a.key) - rank(b.key));
}

/** Which cell carries the warning outline for each record issue. */
const ISSUE_FIELD: Record<RecordIssue, string> = { missing_baseline: 'human_baseline_minutes', unpriced_model: 'model', failed: 'outcome' };
const ISSUE_TEXT: Record<RecordIssue, string> = {
  missing_baseline: 'No human baseline: this run is excluded from value until it has one (here or as a category baseline in the model).',
  unpriced_model: 'No token price for this model: its cost counts as $0. Add a price in the ROI model or org defaults.',
  failed: 'Failed run: counts toward cost but earns no value.',
};

export function formatCell(f: FieldInfo, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (f.type === 'datetime') return String(v).replace('T', ' ').slice(0, 16);
  if (f.type === 'int' || f.type === 'number') return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(v);
}

function toEditText(f: FieldInfo, v: unknown): string {
  if (v === null || v === undefined) return '';
  if (f.type === 'datetime') return String(v).replace('T', ' ').slice(0, 19);
  return String(v);
}

/** Client-side validation mirroring the server rules. Returns [value, error]. */
export function parseCell(f: FieldInfo, text: string): [unknown, string | null] {
  const t = text.trim();
  if (t === '') {
    if (f.required) return [null, `${f.label} is required`];
    return [null, null];
  }
  switch (f.type) {
    case 'int': {
      const n = Number(t.replace(/,/g, ''));
      if (!Number.isInteger(n) || n < 0) return [null, `${f.label} must be a whole number of zero or more`];
      return [n, null];
    }
    case 'number': {
      const n = Number(t.replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0) return [null, `${f.label} must be a number of zero or more`];
      return [n, null];
    }
    case 'datetime': {
      const iso = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(t) ? `${t.replace(' ', 'T')}${t.length === 10 ? 'T00:00:00' : ''}Z` : t;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return [null, 'Use a date like 2026-11-03 09:15 (UTC)'];
      return [d.toISOString(), null];
    }
    case 'outcome':
      if (!['success', 'partial', 'failed'].includes(t)) return [null, 'Choose success, partial or failed'];
      return [t, null];
    default:
      return [t, null];
  }
}

type Records = InfiniteData<Page<RecordRow> & { total: number }>;

export function RecordsGrid({
  datasetId,
  fields: rawFields,
  editable,
  query,
  onSortChange,
  selected,
  onSelectedChange,
  allMatching = false,
  onAllMatchingChange,
  suggestions,
  onCounts,
}: {
  datasetId: string;
  fields: FieldInfo[];
  editable: boolean;
  query: RecordQuery;
  onSortChange: (sort: string) => void;
  selected: Set<string>;
  onSelectedChange: (s: Set<string>) => void;
  /** "Select all N matching": every record matching the filters, loaded or not. */
  allMatching?: boolean;
  onAllMatchingChange?: (v: boolean) => void;
  /** Known values offered while editing category and model cells. */
  suggestions?: Partial<Record<string, string[]>>;
  onCounts?: (c: { total: number; totalAll: number; loaded: number; loadedIds: string[] }) => void;
}) {
  const fields = useMemo(() => orderFields(rawFields), [rawFields]);
  const selectable = editable;
  const selectW = selectable ? SELECT_W : 0;
  const listId = useId();
  const q = useRecords(datasetId, query);
  const qc = useQueryClient();
  const toast = useToast();
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const total = q.data?.pages[0]?.total ?? 0;
  const totalAll = q.data?.pages[0]?.total_all ?? total;
  useEffect(() => {
    if (q.data) onCounts?.({ total, totalAll, loaded: rows.length, loadedIds: rows.map((r) => r.id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, total, totalAll, rows]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);
  const [editing, setEditing] = useState<{ r: number; c: number; text: string } | null>(null);
  const [cellError, setCellError] = useState<{ id: string; field: string; message: string } | null>(null);
  const editorRef = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const skipBlur = useRef(false);

  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => 36, overscan: 12 });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (q.hasNextPage && !q.isFetchingNextPage && lastIndex >= rows.length - 30) void q.fetchNextPage();
  }, [lastIndex, rows.length, q]);

  useEffect(() => {
    if (editing) editorRef.current?.focus();
  }, [editing]);

  const [sortField, sortDir] = query.sort.split(':') as [string, string];
  const [overflowRight, setOverflowRight] = useState(false);
  const updateFade = useCallback(() => {
    const el = scrollRef.current;
    if (el) setOverflowRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateFade();
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateFade, rows.length]);
  const totalWidth = selectW + fields.reduce((s, f) => s + (WIDTHS[f.key] ?? 140), 0);

  const patchCache = useCallback(
    (id: string, patch: Partial<RecordRow>) => {
      qc.setQueriesData<Records>({ queryKey: keys.records(datasetId) }, (old) =>
        old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.map((r) => (r.id === id ? { ...r, ...patch } : r)) })) } : old,
      );
    },
    [qc, datasetId],
  );

  const commit = useCallback(
    async (r: number, c: number, text: string) => {
      const row = rows[r];
      const f = fields[c];
      if (!row || !f) return true;
      const [value, err] = parseCell(f, text);
      if (err) {
        setCellError({ id: row.id, field: f.key, message: err });
        toast.error('Value not saved', err);
        return false;
      }
      const before = (row as unknown as Record<string, unknown>)[f.key];
      if (JSON.stringify(before ?? null) === JSON.stringify(value)) return true;
      setCellError(null);
      patchCache(row.id, { [f.key]: value } as Partial<RecordRow>);
      try {
        const updated = await api.patch<RecordRow>(`/records/${row.id}`, { [f.key]: value });
        patchCache(row.id, updated);
        void qc.invalidateQueries({ queryKey: ['analysis'] });
        toast.success(`Saved ${f.label.toLowerCase()}`, { description: `${row.task_category}${row.task_ref ? ` · ${row.task_ref}` : ''}` });
      } catch (e) {
        patchCache(row.id, { [f.key]: before } as Partial<RecordRow>);
        setCellError({ id: row.id, field: f.key, message: (e as Error).message });
        toast.error('Value not saved', (e as Error).message);
      }
      return true;
    },
    [rows, fields, patchCache, toast, qc],
  );

  const moveTo = (r: number, c: number) => {
    const nr = Math.max(0, Math.min(rows.length - 1, r));
    const nc = Math.max(selectable ? -1 : 0, Math.min(fields.length - 1, c));
    setActive({ r: nr, c: nc });
    virtualizer.scrollToIndex(nr, { align: 'auto' });
  };

  const startEdit = (r: number, c: number, initial?: string) => {
    if (!editable || c < 0) return;
    const row = rows[r];
    const f = fields[c];
    if (!row || !f) return;
    setEditing({ r, c, text: initial ?? toEditText(f, (row as unknown as Record<string, unknown>)[f.key]) });
  };

  const toggleRow = (id: string) => {
    if (!selectable) return;
    if (allMatching) {
      // Leaving "all matching" mode: keep every loaded row except the one toggled off.
      onAllMatchingChange?.(false);
      onSelectedChange(new Set(rows.map((r) => r.id).filter((x) => x !== id)));
      return;
    }
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectedChange(next);
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    if (!active) {
      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key) && rows.length) {
        e.preventDefault();
        moveTo(0, 0);
      }
      return;
    }
    const { r, c } = active;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        moveTo(r + 1, c);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveTo(r - 1, c);
        break;
      case 'ArrowRight':
        e.preventDefault();
        moveTo(r, c + 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        moveTo(r, c - 1);
        break;
      case 'Home':
        e.preventDefault();
        moveTo(e.ctrlKey ? 0 : r, e.ctrlKey ? c : selectable ? -1 : 0);
        break;
      case 'End':
        e.preventDefault();
        moveTo(e.ctrlKey ? rows.length - 1 : r, e.ctrlKey ? c : fields.length - 1);
        break;
      case 'PageDown':
        e.preventDefault();
        moveTo(r + 15, c);
        break;
      case 'PageUp':
        e.preventDefault();
        moveTo(r - 15, c);
        break;
      case 'Enter':
      case 'F2':
        e.preventDefault();
        if (c === -1) toggleRow(rows[r]!.id);
        else startEdit(r, c);
        break;
      case ' ':
        e.preventDefault();
        toggleRow(rows[r]!.id);
        break;
      case 'Escape':
        setActive(null);
        break;
      default:
        if (editable && c >= 0 && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && fields[c]?.type !== 'outcome') {
          e.preventDefault();
          startEdit(r, c, e.key);
        }
    }
  };

  const onEditorKey = async (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (!editing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      skipBlur.current = true;
      setEditing(null);
      scrollRef.current?.focus();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      skipBlur.current = true;
      const ok = await commit(editing.r, editing.c, editing.text);
      if (!ok) {
        skipBlur.current = false;
        return;
      }
      setEditing(null);
      scrollRef.current?.focus();
      if (e.key === 'Enter') moveTo(editing.r + 1, editing.c);
      else moveTo(editing.r, editing.c + (e.shiftKey ? -1 : 1));
    }
  };

  const allSelected = allMatching || (rows.length > 0 && rows.every((r) => selected.has(r.id)));
  const someSelected = !allSelected && rows.some((r) => selected.has(r.id));
  const isSelected = (id: string) => allMatching || selected.has(id);
  const stickyLeft = selectW;

  return (
    <div className="stack-sm">
      <div className="scroll-fade" data-overflow-right={overflowRight}>
        <div
          ref={scrollRef}
          onScroll={updateFade}
          className="grid"
          role="grid"
          aria-label="Records"
          aria-rowcount={total + 1}
          aria-colcount={fields.length + (selectable ? 1 : 0)}
          aria-multiselectable={selectable || undefined}
          tabIndex={0}
          onKeyDown={onGridKey}
          aria-busy={q.isFetching || undefined}
        >
          <div className="grid__header" role="row" aria-rowindex={1} style={{ width: totalWidth }}>
            {selectable && (
              <div className="grid__cell grid__cell--head grid__cell--sticky" role="columnheader" style={{ width: SELECT_W }}>
                <Checkbox
                  ariaLabel={allSelected ? 'Deselect all records' : 'Select all loaded records'}
                  checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                  onChange={(v) => {
                    onAllMatchingChange?.(false);
                    onSelectedChange(v ? new Set(rows.map((r) => r.id)) : new Set());
                  }}
                />
              </div>
            )}
            {fields.map((f, ci) => {
              const activeSort = sortField === f.key;
              return (
                <div
                  key={f.key}
                  role="columnheader"
                  aria-sort={activeSort ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={`grid__cell grid__cell--head ${f.type === 'int' || f.type === 'number' ? 'grid__cell--num' : ''} ${ci === 0 ? 'grid__cell--id' : ''}`}
                  style={{ width: WIDTHS[f.key] ?? 140, left: ci === 0 ? stickyLeft : undefined }}
                >
                  <button type="button" className="sort-btn" data-active={activeSort} onClick={() => onSortChange(`${f.key}:${activeSort && sortDir === 'desc' ? 'asc' : 'desc'}`)}>
                    {f.label}
                    {f.required && <span aria-label="required">*</span>}
                    {activeSort ? sortDir === 'asc' ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : <ArrowUpDown aria-hidden />}
                  </button>
                </div>
              );
            })}
          </div>
          {q.isLoading ? (
            <div style={{ padding: 12 }} className="stack-sm">
              {Array.from({ length: 10 }).map((_, i) => (
                <Skeleton key={i} height={20} />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="grid__empty">No records match these filters.</div>
          ) : (
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: totalWidth }}>
              {items.map((vi) => {
                const row = rows[vi.index]!;
                const isSel = isSelected(row.id);
                const warnings = new Map((row.issues ?? []).filter((i) => i !== 'failed').map((i) => [ISSUE_FIELD[i], ISSUE_TEXT[i]]));
                return (
                  <div
                    key={row.id}
                    role="row"
                    aria-rowindex={vi.index + 2}
                    aria-selected={selectable ? isSel : undefined}
                    className="grid__row"
                    data-selected={isSel}
                    data-testid="record-row"
                    style={{ top: vi.start, height: vi.size, width: totalWidth }}
                  >
                    {selectable && (
                      <div className="grid__cell grid__cell--sticky" role="gridcell" style={{ width: SELECT_W }} data-active={active?.r === vi.index && active.c === -1}>
                        <Checkbox ariaLabel={`Select record ${row.task_ref ?? row.id.slice(0, 8)}`} checked={isSel} onChange={() => toggleRow(row.id)} />
                      </div>
                    )}
                    {fields.map((f, ci) => {
                      const isActive = active?.r === vi.index && active.c === ci;
                      const isEditing = editing?.r === vi.index && editing.c === ci;
                      const value = (row as unknown as Record<string, unknown>)[f.key];
                      const err = cellError?.id === row.id && cellError.field === f.key;
                      const numeric = f.type === 'int' || f.type === 'number';
                      const idCls = ci === 0 ? 'grid__cell--id' : '';
                      const idStyle = ci === 0 ? { left: stickyLeft } : undefined;
                      if (isEditing) {
                        const list = suggestions?.[f.key];
                        return (
                          <div key={f.key} role="gridcell" className={`grid__cell grid__cell--editing ${idCls}`} style={{ width: WIDTHS[f.key] ?? 140, ...idStyle }}>
                            {f.type === 'outcome' ? (
                              <select
                                ref={editorRef}
                                className="grid__editor"
                                aria-label={f.label}
                                value={editing.text}
                                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                                onKeyDown={onEditorKey}
                                onBlur={() => {
                                  if (skipBlur.current) {
                                    skipBlur.current = false;
                                    return;
                                  }
                                  void commit(editing.r, editing.c, editing.text).then((ok) => ok && setEditing(null));
                                }}
                              >
                                <option value="success">success</option>
                                <option value="partial">partial</option>
                                <option value="failed">failed</option>
                              </select>
                            ) : (
                              <input
                                ref={editorRef}
                                className={`grid__editor ${numeric ? 'grid__editor--num' : ''}`}
                                aria-label={f.label}
                                list={list?.length ? `${listId}-${f.key}` : undefined}
                                role={list?.length ? 'combobox' : undefined}
                                autoComplete="off"
                                value={editing.text}
                                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                                onKeyDown={onEditorKey}
                                onBlur={() => {
                                  if (skipBlur.current) {
                                    skipBlur.current = false;
                                    return;
                                  }
                                  void commit(editing.r, editing.c, editing.text).then((ok) => ok && setEditing(null));
                                }}
                              />
                            )}
                          </div>
                        );
                      }
                      const text = formatCell(f, value);
                      const warning = warnings.get(f.key);
                      return (
                        <div
                          key={f.key}
                          role="gridcell"
                          className={`grid__cell ${numeric ? 'grid__cell--num' : ''} ${idCls}`}
                          style={{ width: WIDTHS[f.key] ?? 140, ...idStyle }}
                          data-active={isActive}
                          data-error={err || undefined}
                          data-warning={warning ? true : undefined}
                          data-field={f.key}
                          title={err ? cellError!.message : warning}
                          aria-description={warning}
                          onClick={() => setActive({ r: vi.index, c: ci })}
                          onDoubleClick={() => startEdit(vi.index, ci)}
                        >
                          {f.type === 'outcome' && text ? (
                            <Badge tone={text === 'success' ? 'positive' : text === 'failed' ? 'negative' : 'warning'}>{text}</Badge>
                          ) : text ? (
                            <span>{text}</span>
                          ) : (
                            <span className="grid__null">—</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {suggestions &&
        Object.entries(suggestions).map(([k, vals]) => (
          <datalist key={k} id={`${listId}-${k}`}>
            {(vals ?? []).map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        ))}
      <div className="grid-status">
        <span aria-live="polite">
          {rows.length < total ? `${count(rows.length)} of ${count(total)} loaded` : `${count(total)} loaded`}
          {q.isFetchingNextPage ? ' · loading more…' : ''}
        </span>
        {editable && (
          <span>
            <span className="kbd">↑↓←→</span> move · <span className="kbd">Enter</span> edit · <span className="kbd">Esc</span> cancel · <span className="kbd">Space</span> select ·
            outlined cells need attention
          </span>
        )}
      </div>
    </div>
  );
}

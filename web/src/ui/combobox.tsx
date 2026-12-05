import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown } from 'lucide-react';

export interface ComboOption {
  value: string;
  label: string;
  /** Right-aligned secondary text (a count, an email). */
  meta?: string;
  /** Extra words to match when filtering (an email for a person). */
  keywords?: string;
}

/**
 * Text input with a filtered list of suggestions (WAI-ARIA combobox pattern).
 * With `freeText`, whatever is typed is a valid value (new categories); otherwise
 * only listed options are accepted. `extraOption` adds a trailing action such as
 * "Invite new@example.com" for the current text.
 */
export function Combobox({
  value,
  onChange,
  options,
  freeText = false,
  placeholder,
  ariaLabel,
  id,
  invalid,
  width,
  size,
  autoFocus,
  extraOption,
  onKeyDown,
  onBlur,
  emptyText = 'No matches',
  inputClassName,
}: {
  value: string;
  onChange: (v: string) => void;
  options: ComboOption[];
  freeText?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  invalid?: boolean;
  width?: number | string;
  size?: 'sm' | 'md';
  autoFocus?: boolean;
  extraOption?: (query: string) => { label: ReactNode; value: string } | null;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>, open: boolean) => void;
  onBlur?: () => void;
  emptyText?: string;
  inputClassName?: string;
}) {
  const selectedLabel = options.find((o) => o.value === value)?.label;
  const [text, setText] = useState(selectedLabel ?? value);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [typed, setTyped] = useState(false);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) setText(options.find((o) => o.value === value)?.label ?? value);
  }, [value, options, open]);

  const query = typed ? text.trim().toLowerCase() : '';
  const filtered = useMemo(
    () => (query ? options.filter((o) => `${o.label} ${o.value} ${o.keywords ?? ''}`.toLowerCase().includes(query)) : options).slice(0, 50),
    [options, query],
  );
  const extra = extraOption?.(text.trim()) ?? null;
  const items: { value: string; label: ReactNode; meta?: string }[] = [...filtered, ...(extra ? [extra] : [])];
  useEffect(() => setActiveIdx(0), [query]);

  const choose = (v: string) => {
    onChange(v);
    setText(options.find((o) => o.value === v)?.label ?? v);
    setTyped(false);
    setOpen(false);
  };

  const commitText = () => {
    const t = text.trim();
    const exact = options.find((o) => o.label.toLowerCase() === t.toLowerCase() || o.value.toLowerCase() === t.toLowerCase());
    if (exact) choose(exact.value);
    else if (freeText) choose(t);
    else setText(selectedLabel ?? value);
    setTyped(false);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && open && items[activeIdx] && (typed || !freeText)) {
      e.preventDefault();
      e.stopPropagation();
      choose(items[activeIdx]!.value);
      onKeyDown?.(e, true);
      return;
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setText(selectedLabel ?? value);
      setTyped(false);
      return;
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      commitText();
    }
    onKeyDown?.(e, open);
  };

  const active = open && items[activeIdx] ? `${listId}-${activeIdx}` : undefined;

  return (
    <Popover.Root open={open && (items.length > 0 || !!query)} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className={`input-affix combobox ${size === 'sm' ? 'combobox--sm' : ''}`} style={{ width: width ?? '100%' }}>
          <input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active}
            aria-invalid={invalid || undefined}
            autoComplete="off"
            autoFocus={autoFocus}
            className={`input ${size === 'sm' ? 'input--sm' : ''} ${inputClassName ?? ''}`}
            placeholder={placeholder}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setTyped(true);
              setOpen(true);
              if (freeText) onChange(e.target.value);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={onKey}
            onBlur={(e) => {
              if ((e.relatedTarget as HTMLElement | null)?.closest('.combobox__list')) return;
              commitText();
              setOpen(false);
              onBlur?.();
            }}
          />
          <ChevronDown className="combobox__chevron" aria-hidden />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="menu combobox__list"
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (e.target instanceof Node && inputRef.current?.parentElement?.contains(e.target)) e.preventDefault();
          }}
          style={{ minWidth: 'var(--radix-popover-trigger-width)', maxHeight: 280, overflowY: 'auto' }}
        >
          <ul role="listbox" id={listId} aria-label={ariaLabel} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.length === 0 && (
              <li className="menu__item" aria-disabled="true" style={{ color: 'var(--text-tertiary)' }}>
                {freeText && text.trim() ? `Press Enter to use "${text.trim()}"` : emptyText}
              </li>
            )}
            {items.map((o, i) => (
              <li
                key={`${o.value}-${i}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.value === value}
                className="menu__item"
                data-highlighted={i === activeIdx ? '' : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => choose(o.value)}
              >
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label}</span>
                {o.meta && <span className="select-item__meta">{o.meta}</span>}
                {o.value === value && <Check aria-hidden />}
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

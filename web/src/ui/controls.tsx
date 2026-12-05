import { forwardRef, useId, useState, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Check, ChevronDown, Minus, Search } from 'lucide-react';

// ------------------------------------------------------------------ Button
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: ReactNode;
  iconOnly?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, iconOnly, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  const cls = ['btn', `btn--${variant}`, size !== 'md' && `btn--${size}`, iconOnly && 'btn--icon', className].filter(Boolean).join(' ');
  return (
    <button ref={ref} type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ------------------------------------------------------------------- Field
export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={`field ${className ?? ''}`}>
      <label className="field__label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="field__hint">{hint}</span>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { size_?: 'sm' | 'md' }>(function Input(
  { className, size_, ...rest },
  ref,
) {
  return <input ref={ref} className={`input ${size_ === 'sm' ? 'input--sm' : ''} ${className ?? ''}`} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={`textarea ${className ?? ''}`} {...rest} />;
});

export function SearchInput({ value, onChange, placeholder, label, width }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string; width?: number }) {
  return (
    <div className="input-affix input-affix--left" style={{ width: width ?? 220 }}>
      <Search className="input-affix__icon" aria-hidden />
      <input className="input" type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/**
 * Number input with a unit suffix ("$/h", "min", "$/1M tok"). Keeps a local text
 * state so partially typed values ("1.") are not clobbered; emits numbers or null.
 * ArrowUp/ArrowDown step by `step` (Shift = ×10).
 */
export function NumberInput({
  value,
  onChange,
  unit,
  step = 1,
  min = 0,
  max,
  placeholder,
  id,
  disabled,
  ariaLabel,
  size,
  width,
  invalid,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  width?: number | string;
  invalid?: boolean;
}) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value));
  useEffect(() => {
    const parsed = text.trim() === '' ? null : Number(text);
    if (parsed !== (value ?? null)) setText(value === null || value === undefined ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const emit = (t: string) => {
    setText(t);
    if (t.trim() === '') return onChange(null);
    const n = Number(t);
    if (Number.isFinite(n)) onChange(n);
  };
  const out = (() => {
    if (text.trim() === '') return false;
    const n = Number(text);
    return !Number.isFinite(n) || n < min || (max !== undefined && n > max);
  })();
  const pad = unit ? Math.max(28, unit.length * 7 + 16) : 10;
  return (
    <div className="input-affix" style={{ width, ['--affix-pad' as string]: `${pad}px` }}>
      <input
        id={id}
        className={`input tnum ${size === 'sm' ? 'input--sm' : ''}`}
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={invalid || out || undefined}
        onChange={(e) => emit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const base = text.trim() === '' ? Number(placeholder) || 0 : Number(text) || 0;
          const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
          let next = Math.round((base + delta) * 1e6) / 1e6;
          next = Math.max(min, max !== undefined ? Math.min(max, next) : next);
          emit(String(next));
        }}
      />
      {unit && <span className="input-affix__suffix">{unit}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ Select
export interface SelectOption {
  value: string;
  label: ReactNode;
  meta?: ReactNode;
  disabled?: boolean;
}

export function Select({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  id,
  size,
  disabled,
  groups,
  width,
}: {
  value: string | undefined;
  onChange: (v: string) => void;
  options?: SelectOption[];
  groups?: { label: string; options: SelectOption[] }[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  width?: number | string;
}) {
  const renderItem = (o: SelectOption) => (
    <SelectPrimitive.Item key={o.value} value={o.value} className="select-item" disabled={o.disabled}>
      <span className="select-item__indicator">
        <SelectPrimitive.ItemIndicator>
          <Check />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
      {o.meta && <span className="select-item__meta">{o.meta}</span>}
    </SelectPrimitive.Item>
  );
  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} className={`select-trigger ${size === 'sm' ? 'select-trigger--sm' : ''}`} aria-label={ariaLabel} style={{ width }}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronDown />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content className="select-content" position="popper" sideOffset={4}>
          <SelectPrimitive.Viewport>
            {options?.map(renderItem)}
            {groups?.map((g, i) => (
              <SelectPrimitive.Group key={g.label}>
                {i > 0 && <SelectPrimitive.Separator className="select-sep" />}
                <SelectPrimitive.Label className="select-label">{g.label}</SelectPrimitive.Label>
                {g.options.map(renderItem)}
              </SelectPrimitive.Group>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// --------------------------------------------------------- Checkbox/Switch
export function Checkbox({
  checked,
  onChange,
  ariaLabel,
  id,
  disabled,
}: {
  checked: boolean | 'indeterminate';
  onChange: (v: boolean) => void;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <CheckboxPrimitive.Root className="checkbox" checked={checked} onCheckedChange={(v) => onChange(v === true)} aria-label={ariaLabel} id={id} disabled={disabled}>
      <CheckboxPrimitive.Indicator>{checked === 'indeterminate' ? <Minus /> : <Check />}</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  const id = useId();
  return (
    <span className="split">
      <SwitchPrimitive.Root id={id} className="switch" checked={checked} onCheckedChange={onChange}>
        <SwitchPrimitive.Thumb className="switch__thumb" />
      </SwitchPrimitive.Root>
      <label htmlFor={id}>{label}</label>
    </span>
  );
}

// ------------------------------------------------------- Segmented control
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  ariaLabel: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className="segmented"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      aria-label={ariaLabel}
    >
      {options.map((o) => (
        <ToggleGroup.Item key={o.value} value={o.value} className="segmented__item">
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

// -------------------------------------------------------------------- Tabs
export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;
export function TabsList({ tabs, ariaLabel }: { tabs: { value: string; label: ReactNode; count?: ReactNode }[]; ariaLabel: string }) {
  return (
    <TabsPrimitive.List className="tabs__list" aria-label={ariaLabel}>
      {tabs.map((t) => (
        <TabsPrimitive.Trigger key={t.value} value={t.value} className="tabs__trigger">
          {t.label}
          {t.count !== undefined && <span className="tabs__count">{t.count}</span>}
        </TabsPrimitive.Trigger>
      ))}
    </TabsPrimitive.List>
  );
}

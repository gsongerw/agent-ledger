import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CalendarRange } from 'lucide-react';
import { Button, Field, Input, Segmented } from '../ui/controls';
import { PRESETS, type PeriodPreset } from '../lib/period';
import { fmtPeriod } from '../lib/format';
import type { Period } from '@agent-ledger/engine';

/** Segmented presets (30D / 90D / QTD / YTD) plus a custom range popover. */
export function PeriodPicker({ preset, period, onChange }: { preset: PeriodPreset; period: Period; onChange: (p: PeriodPreset, custom?: Period) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const invalid = !from || !to || from > to;
  return (
    <div className="split" style={{ flexWrap: 'wrap' }}>
      <Segmented<PeriodPreset>
        ariaLabel="Period"
        value={preset === 'custom' ? ('custom' as PeriodPreset) : preset}
        onChange={(v) => (v === 'custom' ? setOpen(true) : onChange(v))}
        options={PRESETS.filter((p) => p.value !== 'custom').map((p) => ({ value: p.value, label: <span title={p.label}>{p.short}</span> }))}
      />
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (o) {
            setFrom(period.from);
            setTo(period.to);
          }
        }}
      >
        <Popover.Trigger asChild>
          <Button variant={preset === 'custom' ? 'secondary' : 'ghost'} size="sm" icon={<CalendarRange />} aria-label={`Custom range: ${fmtPeriod(period)}`}>
            {preset === 'custom' ? fmtPeriod(period) : 'Custom'}
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="popover" sideOffset={6} align="start" style={{ width: 280 }}>
            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                if (invalid) return;
                onChange('custom', { from, to });
                setOpen(false);
              }}
            >
              <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <Field label="From" htmlFor="period-from">
                  <Input id="period-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label="To" htmlFor="period-to">
                  <Input id="period-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
                </Field>
              </div>
              {invalid && <span className="field__error">Choose a start date on or before the end date.</span>}
              <div className="split" style={{ justifyContent: 'flex-end' }}>
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button size="sm" variant="primary" type="submit" disabled={invalid}>
                  Apply range
                </Button>
              </div>
            </form>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

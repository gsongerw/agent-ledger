import type { Verdict } from '@agent-ledger/engine';
import { Badge, type BadgeTone } from '../ui/display';

export const VERDICT_LABEL: Record<Verdict, string> = {
  useful: 'Useful',
  marginal: 'Marginal',
  not_useful: 'Not useful',
  not_enough_data: 'Not enough data',
};

const VERDICT_TONE: Record<Verdict, BadgeTone> = {
  useful: 'positive',
  marginal: 'warning',
  not_useful: 'negative',
  not_enough_data: 'outline',
};

/** Sort order: best verdict first. */
export const VERDICT_RANK: Record<Verdict, number> = { useful: 0, marginal: 1, not_useful: 2, not_enough_data: 3 };

export const VERDICT_RULES: { verdict: Verdict; rule: string }[] = [
  { verdict: 'useful', rule: 'Cheaper per successful task, and a success rate at most 5 points below doing it directly.' },
  { verdict: 'marginal', rule: 'Cheaper, but the success rate is more than 5 points lower, or it saves less than 20% of the cost.' },
  { verdict: 'not_useful', rule: 'Costs the same or more per successful task.' },
  { verdict: 'not_enough_data', rule: 'Fewer than 30 tasks on either side, or most agent runs have no human baseline.' },
];

/** A verdict badge; with `count`, a compact "2 Useful" summary chip. */
export function VerdictChip({ verdict, reason, count }: { verdict: Verdict; reason?: string; count?: number }) {
  return (
    <span data-verdict={verdict}>
      <Badge tone={VERDICT_TONE[verdict]} dot={verdict !== 'not_enough_data'} title={reason}>
        {count !== undefined && <span className="tnum">{count} </span>}
        {VERDICT_LABEL[verdict]}
      </Badge>
    </span>
  );
}

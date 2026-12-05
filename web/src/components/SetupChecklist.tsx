import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import type { SetupStep, Workspace } from '../api/types';
import { Badge } from '../ui/display';
import { Tooltip } from '../ui/overlay';

type Setup = NonNullable<Workspace['setup']>;

const STEP_LINK: Record<SetupStep['key'], (slug: string) => { to: string; label: string }> = {
  admin: (s) => ({ to: `/w/${s}/members`, label: 'Add an admin' }),
  agent_dataset: (s) => ({ to: `/w/${s}/datasets?new=1`, label: 'Create dataset' }),
  agent_data: (s) => ({ to: `/w/${s}/datasets`, label: 'Upload runs' }),
  direct_data: (s) => ({ to: `/w/${s}/datasets?new=1&kind=direct_tasks`, label: 'Add direct tasks' }),
  draft: (s) => ({ to: `/w/${s}/model`, label: 'Open ROI model' }),
  approved: (s) => ({ to: `/w/${s}/model`, label: 'Review draft' }),
};

/** Required steps done; the optional direct-tasks step does not hold a workspace back. */
export function setupComplete(setup: Setup): boolean {
  return setup.steps.every((s) => s.done || s.optional);
}

/** "Setup 4/6" chip with the open steps in a tooltip. Complete workspaces show a quiet check. */
export function SetupChip({ setup }: { setup: Setup }) {
  if (setupComplete(setup)) {
    return (
      <span className="setup-done" title="Setup complete">
        <Check aria-hidden /> Ready
      </span>
    );
  }
  const open = setup.steps.filter((s) => !s.done);
  return (
    <Tooltip content={`Still to do: ${open.map((s) => s.label + (s.optional ? ' (optional)' : '')).join('; ')}`}>
      <span tabIndex={0} data-testid="setup-chip">
        <Badge tone="warning">
          Setup {setup.done}/{setup.total}
        </Badge>
      </span>
    </Tooltip>
  );
}

/** Getting-started checklist on a workspace until its required steps are done. */
export function SetupChecklist({ setup, slug, canEdit, canAdmin }: { setup: Setup; slug: string; canEdit: boolean; canAdmin: boolean }) {
  const [collapsed, setCollapsed] = useState(false);
  if (setupComplete(setup)) return null;
  const next = setup.steps.find((s) => !s.done && !s.optional);
  return (
    <section className="setup panel" aria-labelledby="setup-title" data-testid="setup-checklist">
      <div className="setup__head">
        <div>
          <h2 id="setup-title">Set up this workspace</h2>
          <p className="section__desc">
            {setup.done} of {setup.total} steps done. Numbers appear on the Overview once a model version is approved.
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}>
          {collapsed ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
          {collapsed ? 'Show steps' : 'Hide steps'}
        </button>
      </div>
      <div className="setup__bar" aria-hidden>
        <span style={{ width: `${(setup.done / setup.total) * 100}%` }} />
      </div>
      {!collapsed && (
        <ol className="setup__steps">
          {setup.steps.map((s, i) => {
            const link = STEP_LINK[s.key](slug);
            const allowed = s.key === 'admin' ? canAdmin : s.key === 'approved' ? true : canEdit;
            return (
              <li key={s.key} data-done={s.done} data-next={next?.key === s.key || undefined}>
                <span className="setup__num" aria-hidden>
                  {s.done ? <Check /> : i + 1}
                </span>
                <span className="setup__label">
                  {s.label}
                  {s.optional && <span className="subtle"> · optional</span>}
                  <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
                </span>
                {!s.done && allowed && (
                  <Link className={next?.key === s.key ? 'btn btn--primary btn--sm' : 'btn btn--ghost btn--sm'} to={link.to}>
                    {link.label}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

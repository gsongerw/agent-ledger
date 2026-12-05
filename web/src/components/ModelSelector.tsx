import { useModel } from '../api/queries';
import { Select } from '../ui/controls';
import { fmtShortDate } from '../lib/format';

/** Chooses which model version (approved / draft / specific) and scenario produce the numbers. */
export function ModelSelector({
  slug,
  modelVersion,
  scenario,
  onModelVersion,
  onScenario,
}: {
  slug: string;
  modelVersion: string;
  scenario: string;
  onModelVersion: (v: string) => void;
  onScenario: (v: string) => void;
}) {
  const { data } = useModel(slug);
  const approved = data?.versions.find((v) => v.status === 'approved');
  const draft = data?.versions.find((v) => v.status === 'draft');
  const older = data?.versions.filter((v) => v.id !== approved?.id && v.id !== draft?.id) ?? [];
  return (
    <>
      <Select
        ariaLabel="Model version"
        value={modelVersion}
        onChange={onModelVersion}
        width={200}
        groups={[
          {
            label: 'Current',
            options: [
              { value: 'approved', label: approved ? `Approved v${approved.version}` : 'Approved (none yet)', disabled: !approved && modelVersion !== 'approved' },
              ...(draft ? [{ value: 'draft', label: `Draft v${draft.version}`, meta: draft.created_by?.name.split(' ')[0] }] : []),
            ],
          },
          ...(older.length
            ? [
                {
                  label: 'History',
                  options: older.map((v) => ({
                    value: v.id,
                    label: `v${v.version} · ${v.status === 'superseded' ? 'Superseded' : v.status === 'draft' ? 'Draft' : 'Approved'}`,
                    meta: fmtShortDate(v.approved_at ?? v.created_at),
                  })),
                },
              ]
            : []),
        ]}
      />
      <Select
        ariaLabel="Scenario"
        value={scenario || 'base'}
        onChange={(v) => onScenario(v === 'base' ? '' : v)}
        width={210}
        options={[{ value: 'base', label: 'Base (no scenario)' }, ...(data?.scenarios.map((s) => ({ value: s.id, label: s.name })) ?? [])]}
      />
    </>
  );
}

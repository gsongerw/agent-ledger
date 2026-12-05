import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { Period } from '@agent-ledger/engine';
import { api, qs } from './client';
import type {
  AnalysisInputs,
  Approval,
  AuditEvent,
  Dataset,
  DatasetDetail,
  Me,
  Member,
  ModelResponse,
  OrgDefaults,
  Page,
  RecordRow,
  Reference,
  Rollup,
  User,
  Workspace,
  WorkspaceAnalysis,
} from './types';

export const keys = {
  me: ['me'] as const,
  workspaces: ['workspaces'] as const,
  workspace: (slug: string) => ['workspace', slug] as const,
  rollup: (p: Period) => ['rollup', p.from, p.to] as const,
  analysis: (slug: string) => ['analysis', slug] as const,
  inputs: (slug: string) => ['inputs', slug] as const,
  model: (slug: string) => ['model', slug] as const,
  datasets: (slug: string) => ['datasets', slug] as const,
  dataset: (id: string) => ['dataset', id] as const,
  records: (id: string) => ['records', id] as const,
  members: (slug: string) => ['members', slug] as const,
  users: ['users'] as const,
  orgDefaults: ['org-defaults'] as const,
  audit: ['audit'] as const,
  reference: ['reference'] as const,
  approvals: ['approvals'] as const,
};

/** Current session. Anonymous visitors get `data === null` (the session endpoint answers 200 either way). */
export const useMe = () =>
  useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      const s = await api.get<Me & { authenticated: boolean }>('/auth/session');
      return s.authenticated ? (s as Me) : null;
    },
    retry: false,
    staleTime: 60_000,
  });

export const useWorkspaces = () => useQuery({ queryKey: keys.workspaces, queryFn: () => api.get<Page<Workspace>>('/workspaces') });

export const useWorkspace = (slug: string) => useQuery({ queryKey: keys.workspace(slug), queryFn: () => api.get<Workspace>(`/workspaces/${slug}`), enabled: !!slug });

export const useRollup = (p: Period) => useQuery({ queryKey: keys.rollup(p), queryFn: () => api.get<Rollup>(`/org/rollup${qs({ ...p })}`), placeholderData: keepPreviousData });

export const useAnalysis = (slug: string, p: Period, modelVersion: string, scenario: string | null) =>
  useQuery({
    queryKey: [...keys.analysis(slug), p.from, p.to, modelVersion, scenario ?? ''],
    queryFn: () => api.get<WorkspaceAnalysis>(`/workspaces/${slug}/analysis${qs({ ...p, modelVersion, scenario })}`),
    placeholderData: keepPreviousData,
  });

export const useAnalysisInputs = (slug: string, p: Period) =>
  useQuery({
    queryKey: [...keys.inputs(slug), p.from, p.to],
    queryFn: () => api.get<AnalysisInputs>(`/workspaces/${slug}/analysis/inputs${qs({ ...p })}`),
    staleTime: 60_000,
    enabled: !!slug,
  });

export const useModel = (slug: string) => useQuery({ queryKey: keys.model(slug), queryFn: () => api.get<ModelResponse>(`/workspaces/${slug}/model`) });

export const useDatasets = (slug: string) => useQuery({ queryKey: keys.datasets(slug), queryFn: () => api.get<Page<Dataset>>(`/workspaces/${slug}/datasets`) });

export const useDataset = (id: string) => useQuery({ queryKey: keys.dataset(id), queryFn: () => api.get<DatasetDetail>(`/datasets/${id}`) });

export interface RecordQuery {
  sort: string;
  category?: string;
  outcome?: string;
  model?: string;
  q?: string;
  issue?: string;
  from?: string;
  to?: string;
  version?: string;
}

export const useRecords = (id: string, query: RecordQuery) =>
  useInfiniteQuery({
    queryKey: [...keys.records(id), query],
    queryFn: ({ pageParam }) => api.get<Page<RecordRow> & { total: number; total_all: number }>(`/datasets/${id}/records${qs({ ...query, limit: 200, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const useMembers = (slug: string) => useQuery({ queryKey: keys.members(slug), queryFn: () => api.get<Page<Member>>(`/workspaces/${slug}/members`) });

export const useUsers = (enabled = true) => useQuery({ queryKey: keys.users, queryFn: () => api.get<Page<User>>('/users'), enabled });

export const useOrgDefaults = () => useQuery({ queryKey: keys.orgDefaults, queryFn: () => api.get<OrgDefaults>('/org/defaults') });

export interface AuditFilters {
  workspaceId?: string;
  actor?: string;
  entityType?: string;
  from?: string;
  to?: string;
  q?: string;
}

export const useAudit = (filters: AuditFilters, enabled = true) =>
  useInfiniteQuery({
    queryKey: [...keys.audit, filters],
    queryFn: ({ pageParam }) => api.get<Page<AuditEvent> & { scope: 'org' | 'admin' | 'feed' }>(`/audit${qs({ ...filters, cursor: pageParam, limit: 50 })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled,
    retry: (n, err) => (err as { status?: number }).status !== 403 && n < 2,
  });

export const useReference = () => useQuery({ queryKey: keys.reference, queryFn: () => api.get<Reference>('/reference'), staleTime: Infinity });

/** Drafts awaiting approval across the workspaces the user can see. */
export const useApprovals = () => useQuery({ queryKey: keys.approvals, queryFn: () => api.get<{ items: Approval[] }>('/approvals'), staleTime: 30_000 });

export const useMemberCandidates = (slug: string, enabled: boolean) =>
  useQuery({
    queryKey: ['member-candidates', slug],
    queryFn: () => api.get<{ items: { id: string; name: string; email: string }[] }>(`/workspaces/${slug}/member-candidates`),
    enabled,
  });

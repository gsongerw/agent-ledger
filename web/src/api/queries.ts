import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { Period } from '@agent-ledger/engine';
import { api, qs } from './client';
import type {
  ActivityEvent,
  AnalysisInputs,
  AssumptionsResponse,
  Dataset,
  DatasetDetail,
  Me,
  OrgDefaults,
  Overview,
  Page,
  RecordRow,
  Reference,
  Workspace,
  WorkspaceAnalysis,
} from './types';

export const keys = {
  me: ['me'] as const,
  workspaces: ['workspaces'] as const,
  workspace: (slug: string) => ['workspace', slug] as const,
  overview: (p: Period) => ['overview', p.from, p.to] as const,
  analysis: (slug: string) => ['analysis', slug] as const,
  inputs: (slug: string) => ['inputs', slug] as const,
  assumptions: (slug: string) => ['assumptions', slug] as const,
  datasets: ['datasets'] as const,
  dataset: (id: string) => ['dataset', id] as const,
  records: (id: string) => ['records', id] as const,
  orgDefaults: ['org-defaults'] as const,
  activity: ['activity'] as const,
  reference: ['reference'] as const,
};

/** Query keys whose data depends on records or assumptions; invalidate them after any change. */
export const ANALYSIS_KEYS = [['overview'], ['analysis'], ['inputs'], ['assumptions'], ['workspaces'], ['datasets'], ['activity']] as const;

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api.get<Me>('/me'), staleTime: Infinity });

export const useWorkspaces = () => useQuery({ queryKey: keys.workspaces, queryFn: () => api.get<{ items: Workspace[] }>('/workspaces') });

export const useWorkspace = (slug: string) => useQuery({ queryKey: keys.workspace(slug), queryFn: () => api.get<Workspace>(`/workspaces/${slug}`), enabled: !!slug });

export const useOverview = (p: Period) => useQuery({ queryKey: keys.overview(p), queryFn: () => api.get<Overview>(`/overview${qs({ ...p })}`), placeholderData: keepPreviousData });

export const useAnalysis = (slug: string, p: Period) =>
  useQuery({
    queryKey: [...keys.analysis(slug), p.from, p.to],
    queryFn: () => api.get<WorkspaceAnalysis>(`/workspaces/${slug}/analysis${qs({ ...p })}`),
    placeholderData: keepPreviousData,
  });

export const useAnalysisInputs = (slug: string, p: Period) =>
  useQuery({
    queryKey: [...keys.inputs(slug), p.from, p.to],
    queryFn: () => api.get<AnalysisInputs>(`/workspaces/${slug}/analysis/inputs${qs({ ...p })}`),
    staleTime: 60_000,
    enabled: !!slug,
  });

export const useAssumptions = (slug: string) => useQuery({ queryKey: keys.assumptions(slug), queryFn: () => api.get<AssumptionsResponse>(`/workspaces/${slug}/assumptions`) });

export const useDatasets = (workspace?: string) =>
  useQuery({ queryKey: [...keys.datasets, workspace ?? ''], queryFn: () => api.get<{ items: Dataset[] }>(`/datasets${qs({ workspace })}`) });

export const useDataset = (id: string) => useQuery({ queryKey: keys.dataset(id), queryFn: () => api.get<DatasetDetail>(`/datasets/${id}`), enabled: !!id });

export interface RecordQuery {
  sort: string;
  category?: string;
  outcome?: string;
  model?: string;
  q?: string;
  issue?: string;
  from?: string;
  to?: string;
}

export const useRecords = (id: string, query: RecordQuery) =>
  useInfiniteQuery({
    queryKey: [...keys.records(id), query],
    queryFn: ({ pageParam }) => api.get<Page<RecordRow> & { total: number; total_all: number }>(`/datasets/${id}/records${qs({ ...query, limit: 200, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const useOrgDefaults = () => useQuery({ queryKey: keys.orgDefaults, queryFn: () => api.get<OrgDefaults>('/org-defaults') });

export const useActivity = () => useQuery({ queryKey: keys.activity, queryFn: () => api.get<{ items: ActivityEvent[] }>('/activity') });

export const useReference = () => useQuery({ queryKey: keys.reference, queryFn: () => api.get<Reference>('/reference'), staleTime: Infinity });

import { Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { WorkspaceLayout } from './components/WorkspaceLayout';
import { OverviewPage } from './pages/Overview';
import { WorkspacePage } from './pages/Workspace';
import { AssumptionsPage } from './pages/Assumptions';
import { DatasetsPage } from './pages/Datasets';
import { AddDatasetPage } from './pages/AddDataset';
import { DatasetDetailPage } from './pages/DatasetDetail';
import { ActivityPage } from './pages/Activity';
import { BenchmarksPage } from './pages/Benchmarks';
import { NotFoundPage } from './pages/NotFound';

/** One admin, signed in automatically: every route renders inside the shell. */
export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route path="w/:slug" element={<WorkspaceLayout />}>
          <Route index element={<WorkspacePage />} />
          <Route path="assumptions" element={<AssumptionsPage />} />
        </Route>
        <Route path="datasets" element={<DatasetsPage />} />
        <Route path="datasets/new" element={<AddDatasetPage />} />
        <Route path="datasets/:datasetId" element={<DatasetDetailPage />} />
        <Route path="benchmarks" element={<BenchmarksPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

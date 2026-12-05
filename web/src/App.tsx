import { Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { RequireAuth } from './components/RequireAuth';
import { WorkspaceLayout } from './components/WorkspaceLayout';
import { LoginPage } from './pages/Login';
import { OverviewPage } from './pages/Overview';
import { WorkspacesPage } from './pages/Workspaces';
import { AnalysisPage } from './pages/Analysis';
import { DatasetsPage } from './pages/Datasets';
import { DatasetDetailPage } from './pages/DatasetDetail';
import { ModelPage } from './pages/Model';
import { MembersPage } from './pages/Members';
import { ActivityPage, AuditLogPage } from './pages/Activity';
import { OrgDefaultsPage } from './pages/OrgDefaults';
import { UsersPage } from './pages/Users';
import { BenchmarksPage } from './pages/Benchmarks';
import { NotFoundPage } from './pages/NotFound';

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<OverviewPage />} />
        <Route path="workspaces" element={<WorkspacesPage />} />
        <Route path="w/:slug" element={<WorkspaceLayout />}>
          <Route index element={<AnalysisPage />} />
          <Route path="datasets" element={<DatasetsPage />} />
          <Route path="datasets/:datasetId" element={<DatasetDetailPage />} />
          <Route path="model" element={<ModelPage />} />
          <Route path="members" element={<MembersPage />} />
          <Route path="activity" element={<ActivityPage />} />
        </Route>
        <Route path="benchmarks" element={<BenchmarksPage />} />
        <Route path="admin/defaults" element={<OrgDefaultsPage />} />
        <Route path="admin/users" element={<UsersPage />} />
        <Route path="admin/audit" element={<AuditLogPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

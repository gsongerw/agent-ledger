import { Link } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../ui/display';

export function NotFoundPage() {
  return (
    <div className="page">
      <PageHeader title="Page not found" />
      <EmptyState title="There is nothing at this address">
        Check the link, or go back to the <Link to="/">overview</Link>.
      </EmptyState>
    </div>
  );
}

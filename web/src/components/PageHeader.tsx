import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export interface Crumb {
  label: string;
  to?: string;
}

export function PageHeader({
  crumbs,
  title,
  titleAddon,
  actions,
  meta,
  docTitle,
}: {
  /** Browser tab title; defaults to the title when it is plain text. */
  docTitle?: string;
  crumbs?: Crumb[];
  title: ReactNode;
  titleAddon?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  const tab = docTitle ?? (typeof title === 'string' ? title : null);
  useEffect(() => {
    if (tab) document.title = `${tab} · Agent Ledger`;
  }, [tab]);
  return (
    <header className="page-header">
      {crumbs && crumbs.length > 0 && (
        <nav className="breadcrumb" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={`${c.label}-${i}`} className="split" style={{ gap: 6 }}>
              {i > 0 && <ChevronRight aria-hidden />}
              {c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header__row">
        <div className="page-header__titles">
          <div className="page-header__title">
            <h1>{title}</h1>
            {titleAddon}
          </div>
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
      {meta && <div className="page-meta">{meta}</div>}
    </header>
  );
}

export function MetaItem({ icon, children, label }: { icon?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <span className="page-meta__item" aria-label={label}>
      {icon}
      {children}
    </span>
  );
}

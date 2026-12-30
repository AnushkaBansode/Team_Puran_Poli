import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { AuditEvent } from '../../types/grievance';
import {
  getAuditResultBadgeClasses,
  isSecurityAuditAction,
} from '../../components/security/SecurityWarningPanel';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  FilterDropdown,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

export function AdminAuditLogsPage() {
  const { t } = useLanguage();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [actorFilter, setActorFilter] = useState('');
  const [actionGroup, setActionGroup] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const rows = await grievanceService.listAuditLogs(
        { actor_type: actorFilter || undefined, limit: 100 },
        'SUPERVISOR'
      );
      setEvents(rows);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setError(err.detail);
      } else {
        setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    } finally {
      setLoading(false);
    }
  }, [actorFilter, t.ui.endpointUnavailable]);

  useEffect(() => {
    void load();
    const onAuthChanged = () => void load();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (
        actionGroup === 'SECURITY' &&
        !isSecurityAuditAction(e.action) &&
        e.result.toUpperCase() !== 'BLOCKED' &&
        e.result.toUpperCase() !== 'DENIED'
      ) {
        return false;
      }
      if (actionGroup === 'STAFF' && !e.action.includes('STAFF') && !e.action.includes('CITIZEN')) {
        return false;
      }
      if (actionGroup === 'ASSIGN' && !e.action.includes('ASSIGN')) return false;
      if (actionGroup === 'SLA' && !e.action.includes('SLA') && !e.action.includes('ESCALAT')) {
        return false;
      }
      if (actionGroup === 'STATUS' && !e.action.includes('STATUS') && !e.action.includes('RESOLV')) {
        return false;
      }
      if (!q) return true;
      return (
        e.entity_id.toLowerCase().includes(q) ||
        e.actor_id.toLowerCase().includes(q) ||
        e.action.toLowerCase().includes(q) ||
        e.reasoning_summary.toLowerCase().includes(q) ||
        (e.policy_rule ?? '').toLowerCase().includes(q) ||
        (e.agent_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [actionGroup, events, search]);

  const columns: DataTableColumn<AuditEvent>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      sortValue: (r) => r.timestamp,
      render: (r) => (
        <span className="text-[11px] text-slate-600 dark:text-slate-300">
          {new Date(r.timestamp).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'actor',
      header: t.common.actor,
      sortValue: (r) => r.actor_type,
      render: (r) => (
        <div>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-[#0F172A] dark:bg-slate-800 dark:text-slate-200">
            {r.actor_type}
          </span>
          <p className="mt-0.5 font-mono text-[10px] text-slate-500">
            {r.agent_name || r.actor_id}
          </p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action & Entity',
      sortValue: (r) => r.action,
      render: (r) => (
        <div>
          <p className="font-mono text-xs font-bold text-[#0F172A] dark:text-white">{r.action}</p>
          <p className="font-mono text-[11px] text-[#6554D0] dark:text-violet-300">
            {r.entity_type}: {r.entity_id}
          </p>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Structured Rationale & Rule',
      render: (r) => (
        <div className="min-w-0 max-w-sm space-y-1 text-xs">
          <p className="break-words [overflow-wrap:anywhere] text-slate-700 dark:text-slate-200">
            {r.reasoning_summary}
          </p>
          {r.policy_rule && (
            <span className="inline-block break-all rounded border border-slate-200 bg-[#F8F7F4] px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              {r.policy_rule}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'result',
      header: 'Outcome',
      sortValue: (r) => r.result,
      render: (r) => (
<<<<<<< Updated upstream
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${getAuditResultBadgeClasses(
            r.result
          )}`}
        >
=======
        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
>>>>>>> Stashed changes
          {r.result}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: t.portals.admin.name, to: '/admin/dashboard' },
          { label: t.portals.admin.nav.auditLogs },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div>
          <h1 className="inline-flex items-center gap-2 text-xl font-bold text-[#0F172A] dark:text-white">
            <ShieldCheck className="h-5 w-5 text-[#6554D0]" aria-hidden="true" />
            <span>{t.adminPortal.auditLogsTitle}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t.officer.auditTitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <SearchInput value={search} onChange={setSearch} className="min-w-[220px] flex-1" />
          <FilterDropdown
            label={t.common.actor}
            value={actorFilter}
            options={[
              { value: 'AI_SYSTEM', label: 'AI_SYSTEM' },
              { value: 'OFFICER', label: 'OFFICER' },
              { value: 'HUMAN_REVIEWER', label: 'HUMAN_REVIEWER' },
              { value: 'SUPERVISOR', label: 'SUPERVISOR' },
              { value: 'CITIZEN', label: 'CITIZEN' },
            ]}
            onChange={setActorFilter}
            allLabel="All Actors"
          />
          <FilterDropdown
            label="Event Category"
            value={actionGroup}
            options={[
              { value: 'SECURITY', label: t.security.auditFilterLabel },
              { value: 'STAFF', label: 'Staff & User Accounts' },
              { value: 'ASSIGN', label: 'Assignment Changes' },
              { value: 'SLA', label: 'SLA & Escalations' },
              { value: 'STATUS', label: 'Status & Resolution' },
            ]}
            onChange={setActionGroup}
            allLabel="All Actions"
          />
        </div>
      </header>

      {error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
            )
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
          <DataTable
            data={filtered}
            columns={columns}
            rowKey={(r) => r.event_id}
            loading={loading}
            pageSize={15}
          />
        </div>
      )}
    </div>
  );
}

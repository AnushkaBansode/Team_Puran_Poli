import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  FileSearch,
  History,
  Lock,
  Search,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { getLastPublicReference, isDemoPreviewEnabled } from '../services/apiClient';
import { grievanceService } from '../services/grievanceService';
import type { GrievanceCase } from '../types/grievance';
import { SensitiveLockBadge, StatusChip } from '../components/common/StatusBadges';
import {
  DuplicateClusterCard,
  ExplainabilityPanel,
  PrecedentEvidenceList,
} from '../components/explainability/ExplainabilityWidgets';
import { SlaRiskCard } from '../components/sla/SlaRiskCard';
import { Breadcrumbs, EmptyState, LoadingSkeleton, UnavailableBanner } from '../components/ui';

const PREVIEW_REFERENCES = ['GRV-PREVIEW-001', 'GRV-PREVIEW-002', 'GRV-PREVIEW-003'];

export function CitizenTrackingPage() {
  const { referenceId } = useParams<{ referenceId?: string }>();
  const navigate = useNavigate();
  const { t } = useLanguage();
  const showPreviewRefs = isDemoPreviewEnabled();

  const [query, setQuery] = useState(
    referenceId ?? getLastPublicReference() ?? (showPreviewRefs ? 'GRV-PREVIEW-001' : '')
  );
  const [grievance, setGrievance] = useState<GrievanceCase | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchCase = async (ref: string) => {
    if (!ref.trim()) return;
    setLoading(true);
    setSearched(true);
    setErrorMessage(null);
    try {
      const result = await grievanceService.getGrievanceByReference(ref);
      setGrievance(result);
    } catch (err) {
      setGrievance(null);
      setErrorMessage(err instanceof Error ? err.message : 'Unable to retrieve grievance status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initialRef =
      referenceId ?? getLastPublicReference() ?? (showPreviewRefs ? 'GRV-PREVIEW-001' : '');
    setQuery(initialRef);
    if (initialRef) {
      void fetchCase(initialRef);
    } else {
      setSearched(false);
      setGrievance(null);
    }
  }, [referenceId, showPreviewRefs]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    navigate(`/citizen/track-grievance/${encodeURIComponent(query.trim())}`);
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.citizen.name, to: '/citizen/dashboard' },
          { label: t.portals.citizen.nav.track },
        ]}
      />

      {/* Search & Reference Instructions */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold text-[#0F172A] dark:text-white">
            {t.tracking.pageTitle}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {t.tracking.pageSubtitle}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="tracking-ref-input" className="sr-only">
            {t.tracking.searchPlaceholder}
          </label>
          <input
            id="tracking-ref-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.tracking.searchPlaceholder}
            className="flex-1 rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-2.5 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-slate-400 transition focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#0D5F59] disabled:opacity-60"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>{t.tracking.searchButton}</span>
          </button>
        </form>

        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {t.tracking.instructionsNote}
        </p>

        {showPreviewRefs ? (
          <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">{t.tracking.quickSamplesLabel}</span>
            {PREVIEW_REFERENCES.map((ref) => (
              <button
                key={ref}
                type="button"
                onClick={() => navigate(`/track/${ref}`)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-semibold text-[#0F172A] transition hover:border-teal-600 hover:text-[#0F766E] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {ref}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {loading ? <LoadingSkeleton variant="detail" /> : null}

      {/* Polished Pre-Lookup Empty State */}
      {!loading && !errorMessage && !searched && !grievance ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-[#111C33]">
          <div className="mx-auto max-w-2xl text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-[#0F766E] dark:bg-teal-950/50 dark:text-teal-300">
              <FileSearch className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-lg font-bold text-[#0F172A] dark:text-white">
              {t.tracking.emptyGuideTitle}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t.tracking.emptyGuideBody}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Link
                to="/citizen/grievance-history"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <span>{t.tracking.emptyGuideHistoryLink}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                to="/citizen/register-grievance"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59]"
              >
                <span>{t.citizenPortal.quickRegisterTitle}</span>
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {!loading && !errorMessage && searched && !grievance ? (
        <EmptyState title={t.tracking.notFoundTitle} description={t.tracking.notFoundBody} />
      ) : null}

      {!loading && grievance ? (
        <div className="space-y-6">
          {/* Structured Case Summary */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-[#0F766E] dark:text-teal-300">
                  {t.tracking.summaryReference}
                </span>
                <h2 className="mt-0.5 font-mono text-xl font-bold text-[#0F172A] dark:text-white">
                  {grievance.public_reference}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                  {grievance.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip status={grievance.status} />
                {grievance.identity_hiding ? (
                  <SensitiveLockBadge label={t.tracking.privacyMaskBadge} />
                ) : null}
              </div>
            </div>

            <dl className="mt-5 grid gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-900">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDepartment}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.department_name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summarySubmitted}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {new Date(grievance.created_at).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryDeadline}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.due_at ? new Date(grievance.due_at).toLocaleString() : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.intake.fieldLocality}</dt>
                <dd className="mt-1 font-semibold text-[#0F172A] dark:text-white">
                  {grievance.broad_location_locality || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t.tracking.summaryIncident}</dt>
                <dd className="mt-1 font-mono font-semibold text-[#0F766E] dark:text-teal-300">
                  {grievance.root_incident_id ?? '—'}
                </dd>
              </div>
            </dl>
          </section>

          {/* SLA Deadline & Escalation Card */}
          <SlaRiskCard prediction={grievance.sla_prediction} />

          {/* Status Timeline + Notifications */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <History className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {t.tracking.timelineTitle}
                </h3>
              </div>
              {grievance.status_history.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
              ) : (
                <ol className="relative space-y-4 border-l-2 border-slate-200 pl-4 dark:border-slate-700">
                  {grievance.status_history.map((entry, idx) => (
                    <li key={`${entry.status}-${idx}`} className="relative">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#0F766E] dark:border-[#111C33]"
                      />
                      <div className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusChip status={entry.status} />
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(entry.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-2 text-slate-700 dark:text-slate-200">{entry.note}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <Bell className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {t.tracking.notificationsTitle}
                </h3>
              </div>
              {grievance.notifications.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
              ) : (
                <ul className="space-y-2.5">
                  {grievance.notifications.map((notif) => (
                    <li
                      key={notif.notification_id}
                      className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {notif.channel}
                          </span>
                          {notif.event_type ? (
                            <span className="rounded border border-teal-200 bg-teal-50 px-2 py-0.5 font-mono text-[10px] font-medium text-teal-800 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
                              {notif.event_type}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(notif.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-2 text-slate-700 dark:text-slate-200">
                        {notif.payload_redacted}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <ExplainabilityPanel data={grievance.explainability} />

          {grievance.precedents.length > 0 ? (
            <PrecedentEvidenceList precedents={grievance.precedents} />
          ) : null}
          {grievance.root_incident_id || grievance.duplicate_candidates.length > 0 ? (
            <DuplicateClusterCard
              rootIncidentId={grievance.root_incident_id}
              candidates={grievance.duplicate_candidates}
            />
          ) : null}

          <div className="flex items-start gap-2.5 rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-xs text-teal-950 dark:border-teal-800/50 dark:bg-teal-950/30 dark:text-teal-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
            <span>{t.portalHeroes.citizenPrivacyNote}</span>
          </div>

          <UnavailableBanner
            title={t.citizenPortal.feedbackTitle}
            detail={t.citizenPortal.feedbackUnavailable}
          />
        </div>
      ) : null}
    </div>
  );
}

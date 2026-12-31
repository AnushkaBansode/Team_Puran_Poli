import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  FilePlus2,
  FileText,
  Lock,
  MessageSquarePlus,
  SearchCheck,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { getExtension05Copy } from '../../i18n/extension05Copy';
import { useOfflineOutbox } from '../../hooks/useOfflineOutbox';
import { grievanceService } from '../../services/grievanceService';
import { getExplicitStaffSession } from '../../services/apiClient';
import { loadIntakeDraft } from '../../services/offlineDraftService';
import type { GrievanceCase, OfflineIntakeDraftData } from '../../types/grievance';
import { OfflineStatusIndicator } from '../../components/offline/OfflineStatusIndicator';
import { CivicAlertsSection } from '../../components/civic-alerts/CivicAlertsSection';
import { SensitiveLockBadge, StatusChip } from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  NotificationCenter,
  UnavailableBanner,
} from '../../components/ui';

export function CitizenDashboardPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const {
    isOnline,
    items: outboxItems,
    pendingCount,
    syncing: outboxSyncing,
    lastSyncMessage,
    lastSyncError,
    syncNow,
    retryItem,
    discardFailedItem,
  } = useOfflineOutbox();

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lookupRef, setLookupRef] = useState('');
  const [savedDraft, setSavedDraft] = useState<OfflineIntakeDraftData | null>(null);
  const e05Copy = getExtension05Copy(language).dashboardOffline;

  const loadCases = async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await grievanceService.listCitizenScopedGrievances();
      setCases(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void loadCases();
    void loadIntakeDraft()
      .then((draft) => {
        if (active) setSavedDraft(draft);
      })
      .catch(() => {
        if (active) setSavedDraft(null);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleQuickLookup = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = lookupRef.trim();
    if (!trimmed) return;
    navigate(`/citizen/track-grievance/${encodeURIComponent(trimmed)}`);
  };

  const underReviewCount = cases.filter((c) =>
    ['DRAFT', 'SUBMITTED', 'TRIAGED', 'HUMAN_REVIEW'].includes(c.status)
  ).length;
  const inProgressCount = cases.filter((c) =>
    ['ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_CITIZEN'].includes(c.status)
  ).length;
  const resolvedCount = cases.filter((c) => ['RESOLVED', 'CLOSED'].includes(c.status)).length;
  const actionNeededCases = cases.filter((c) => c.status === 'WAITING_FOR_CITIZEN');
  const recentCases = cases.slice(0, 5);

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: t.portals.citizen.name }, { label: t.portals.citizen.nav.dashboard }]} />

      <OfflineStatusIndicator
        isOnline={isOnline}
        items={outboxItems}
        pendingCount={pendingCount}
        syncing={outboxSyncing}
        hasLocalDraft={Boolean(savedDraft)}
        lastSyncMessage={lastSyncMessage}
        lastSyncError={lastSyncError}
        language={language}
        onSyncNow={() => void syncNow(true)}
        onRetryItem={(itemId) => void retryItem(itemId)}
        onDiscardItem={(itemId) => void discardFailedItem(itemId)}
      />

      {savedDraft && (savedDraft.rawText.trim() || savedDraft.voiceTranscript.trim()) ? (
        <section
          aria-label={e05Copy.draftBannerTitle}
          className="flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50/70 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-violet-800 dark:bg-violet-950/30"
        >
          <div className="space-y-1">
            <p className="font-bold text-[#0F172A] dark:text-white">{e05Copy.draftBannerTitle}</p>
            <p className="text-slate-600 dark:text-slate-300">{e05Copy.draftBannerSubtitle}</p>
            <p className="line-clamp-1 font-medium text-[#6554D0] dark:text-violet-300">
              {savedDraft.rawText || savedDraft.voiceTranscript}
            </p>
          </div>
          <Link
            to="/citizen/register-grievance"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#6554D0] px-3.5 py-2 font-semibold text-white hover:bg-[#5141B8]"
          >
            <span>{e05Copy.resumeDraftButton}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      {actionNeededCases.length > 0 ? (
        <section
          aria-label={e05Copy.actionNeededTitle}
          className="rounded-2xl border border-amber-300 bg-amber-50/75 p-5 shadow-xs dark:border-amber-700/60 dark:bg-amber-950/25"
        >
          <div className="flex items-start gap-2.5">
            <MessageSquarePlus
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {e05Copy.actionNeededTitle} ({actionNeededCases.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {e05Copy.actionNeededSubtitle}
              </p>
            </div>
          </div>
          <ul className="mt-3 space-y-2.5">
            {actionNeededCases.map((c) => {
              const latestWaitEntry = [...(c.status_history ?? [])]
                .reverse()
                .find((h) => {
                  const rec = h as unknown as Record<string, unknown>;
                  const st = rec.status ?? rec.new_status;
                  const noteText =
                    typeof rec.note === 'string' && rec.note.trim()
                      ? rec.note
                      : typeof rec.reason_note === 'string'
                        ? rec.reason_note
                        : '';
                  return st === 'WAITING_FOR_CITIZEN' && noteText.trim().length > 0;
                }) as unknown as Record<string, unknown> | undefined;
              const latestWaitNote =
                typeof latestWaitEntry?.note === 'string' && latestWaitEntry.note.trim()
                  ? latestWaitEntry.note.trim()
                  : typeof latestWaitEntry?.reason_note === 'string'
                    ? latestWaitEntry.reason_note.trim()
                    : '';
              return (
                <li
                  key={c.grievance_id}
                  className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#6554D0] dark:text-violet-300">
                        {c.public_reference}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        {e05Copy.awaitingResponseBadge}
                      </span>
                      {c.follow_up_stage ? (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {e05Copy.followUpStageLabel} {c.follow_up_stage}
                        </span>
                      ) : null}
                    </div>
                    <p className="line-clamp-2 text-xs text-slate-700 dark:text-slate-200">
                      {latestWaitNote || c.ai_summary}
                    </p>
                  </div>
                  <Link
                    to={`/citizen/track-grievance/${encodeURIComponent(c.public_reference)}`}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#6554D0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5141B8]"
                  >
                    <span>{e05Copy.respondNowButton}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Compact Civic Welcome & Primary Action Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7 dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-[11px] font-semibold text-violet-800 dark:border-violet-700/50 dark:bg-violet-950/50 dark:text-violet-200">
                {t.auth.citizenSessionBadge}
              </span>
              <span className="inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-[11px] font-semibold text-violet-800 dark:border-violet-700/50 dark:bg-violet-950/50 dark:text-violet-200">
                {t.portalHeroes.districtBadge}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl dark:text-white">
              {t.citizenPortal.welcomeTitle}
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t.citizenPortal.welcomeSubtitle}
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row lg:flex-col xl:flex-row">
            <Link
              to="/citizen/register-grievance"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#6554D0] px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-[#5141B8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700"
            >
              <FilePlus2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t.citizenPortal.quickRegisterTitle}</span>
            </Link>
            <Link
              to="/citizen/track-grievance"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-[#0F172A] transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
            >
              <SearchCheck className="h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-400" aria-hidden="true" />
              <span>{t.citizenPortal.quickTrackTitle}</span>
            </Link>
          </div>
        </div>

        {/* Inline Reference Lookup */}
        <form
          onSubmit={handleQuickLookup}
          className="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-5 sm:flex-row sm:items-center dark:border-slate-800"
        >
          <label htmlFor="dashboard-quick-track" className="text-xs font-semibold text-slate-600 sm:shrink-0 dark:text-slate-300">
            {t.tracking.summaryReference}:
          </label>
          <input
            id="dashboard-quick-track"
            type="text"
            value={lookupRef}
            onChange={(e) => setLookupRef(e.target.value)}
            placeholder={t.tracking.searchPlaceholder}
            aria-label={t.tracking.searchPlaceholder}
            className="flex-1 rounded-xl border border-slate-300 bg-slate-50/70 px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 transition focus:border-violet-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B] dark:bg-violet-700 dark:hover:bg-violet-600"
          >
            <SearchCheck className="h-4 w-4" aria-hidden="true" />
            <span>{t.tracking.searchButton}</span>
          </button>
        </form>
      </section>

      {/* Authentic Citizen Statistics Row */}
      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadCases()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 border-l-4 border-l-[#0F172A] bg-white p-4 shadow-xs dark:border-slate-800 dark:border-l-slate-300 dark:bg-[#111C33]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  {t.citizenPortal.kpiSubmitted}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-[#0F172A] dark:text-white">{cases.length}</p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-[#0F172A] dark:bg-slate-800 dark:text-slate-200">
                <FileText className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-l-4 border-l-violet-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  {t.citizenPortal.kpiUnderReview}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-amber-800 dark:text-amber-300">
                  {underReviewCount}
                </p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-l-4 border-l-sky-700 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  {t.citizenPortal.kpiInProgress}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-sky-800 dark:text-sky-300">
                  {inProgressCount}
                </p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                <Clock className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                  {t.citizenPortal.kpiResolved}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-[#6554D0] dark:text-violet-300">
                  {resolvedCount}
                </p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-[#6554D0] dark:bg-violet-950/50 dark:text-violet-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Zero-Complaint Proactive Locality Civic Alerts */}
      <CivicAlertsSection />

      {/* Main Workspace: Recent Grievances + Process Guide + Notifications */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          {/* Recent Grievances */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                {t.citizenPortal.recentGrievancesTitle}
              </h2>
              <Link
                to="/citizen/grievance-history"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
              >
                <span>{t.portals.citizen.nav.history}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            {loading ? (
              <LoadingSkeleton variant="table" />
            ) : recentCases.length === 0 ? (
              <EmptyState
                title={t.common.noData}
                description={t.citizenPortal.quickRegisterDesc}
                actionLabel={t.citizenPortal.quickRegisterTitle}
                onAction={() => navigate('/citizen/register-grievance')}
              />
            ) : (
              <>
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="py-2.5 pr-3">{t.tracking.summaryReference}</th>
                        <th className="px-3 py-2.5">{t.intake.fieldCategory}</th>
                        <th className="px-3 py-2.5">{t.tracking.summarySubmitted}</th>
                        <th className="px-3 py-2.5">{t.tracking.summaryStatus}</th>
                        <th className="py-2.5 pl-3 text-right">{t.citizenPortal.viewDetailsBtn}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recentCases.map((row) => (
                        <tr
                          key={row.grievance_id}
                          className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-3 pr-3 font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
                            {row.public_reference}
                          </td>
                          <td className="px-3 py-3">
                            <p className="font-medium text-[#0F172A] dark:text-white line-clamp-1">
                              {row.category_label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                              {row.department_name}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-300">
                            {new Date(row.created_at).toLocaleDateString()}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusChip status={row.status} />
                              {row.sensitive && <SensitiveLockBadge />}
                            </div>
                          </td>
                          <td className="py-3 pl-3 text-right">
                            <Link
                              to={`/citizen/track-grievance/${encodeURIComponent(row.public_reference)}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:text-slate-200"
                            >
                              {t.citizenPortal.viewDetailsBtn}
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="space-y-3 sm:hidden">
                  {recentCases.map((row) => (
                    <Link
                      key={row.grievance_id}
                      to={`/citizen/track-grievance/${encodeURIComponent(row.public_reference)}`}
                      className="block rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 transition hover:border-violet-600 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
                          {row.public_reference}
                        </span>
                        <StatusChip status={row.status} />
                      </div>
                      <p className="mt-1.5 text-sm font-semibold text-[#0F172A] dark:text-white">
                        {row.category_label}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {new Date(row.created_at).toLocaleDateString()} · {row.department_name}
                      </p>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* How the Grievance Process Works */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {t.citizenPortal.processTitle}
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                {
                  title: t.citizenPortal.processStep1Title,
                  desc: t.citizenPortal.processStep1Desc,
                },
                {
                  title: t.citizenPortal.processStep2Title,
                  desc: t.citizenPortal.processStep2Desc,
                },
                {
                  title: t.citizenPortal.processStep3Title,
                  desc: t.citizenPortal.processStep3Desc,
                },
              ].map((step) => (
                <div
                  key={step.title}
                  className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <p className="text-xs font-bold text-[#6554D0] dark:text-violet-300">{step.title}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {step.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Sidebar Column: Notifications, Privacy Assurance & Honest Scope */}
        <div className="space-y-4 lg:col-span-4">
          <NotificationCenter authRole={getExplicitStaffSession()?.role ?? 'CITIZEN'} inline />

          <div className="flex items-start gap-2.5 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-xs leading-relaxed text-violet-950 dark:border-violet-800/50 dark:bg-violet-950/30 dark:text-violet-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
            <span>{t.portalHeroes.citizenPrivacyNote}</span>
          </div>

          <UnavailableBanner
            title={t.citizenPortal.feedbackTitle}
            detail={t.citizenPortal.feedbackUnavailable}
          />
        </div>
      </div>
    </div>
  );
}

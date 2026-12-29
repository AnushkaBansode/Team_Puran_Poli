import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, AlertTriangle, Bell, History, Lock, Search, ShieldAlert } from 'lucide-react';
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
import {
  CelestialEmptyState,
  HeadingStarAccent,
  HeroConstellationCorner,
  SectionSparkleDivider,
} from '../components/common/CelestialDecor';
import { Breadcrumbs, UnavailableBanner } from '../components/ui';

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
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('PROBLEM_NOT_FIXED');
  const [disputeExplanation, setDisputeExplanation] = useState('');
  const [disputeEvidence, setDisputeEvidence] = useState('');
  const [disputeBusy, setDisputeBusy] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeSuccess, setDisputeSuccess] = useState<string | null>(null);
  const disputeInFlightRef = useRef(false);
  const disputeIdempotencyRef = useRef<string | null>(null);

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
    }
  }, [referenceId, showPreviewRefs]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    navigate(`/citizen/track-grievance/${encodeURIComponent(query.trim())}`);
  };

  const handleDisputeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!grievance || disputeInFlightRef.current || disputeBusy) return;
    const cleaned = disputeExplanation.trim();
    if (cleaned.length < 5) {
      setDisputeError('Please explain why the issue remains unresolved (at least 5 characters).');
      return;
    }
    disputeInFlightRef.current = true;
    setDisputeBusy(true);
    setDisputeError(null);
    setDisputeSuccess(null);
    if (!disputeIdempotencyRef.current) {
      disputeIdempotencyRef.current = `disp-${grievance.grievance_id}-${Date.now()}`;
    }
    try {
      const updated = await grievanceService.disputeGrievanceResolution(
        grievance.public_reference,
        {
          dispute_reason: disputeReason,
          explanation: cleaned,
          evidence_reference: disputeEvidence.trim() || undefined,
        },
        disputeIdempotencyRef.current
      );
      setGrievance(updated);
      setDisputeOpen(false);
      setDisputeExplanation('');
      setDisputeEvidence('');
      disputeIdempotencyRef.current = null;
      setDisputeSuccess('Your dispute has been received. Your grievance has been reopened and escalated to a Supervisor.');
    } catch (err) {
      setDisputeError(err instanceof Error ? err.message : 'Unable to submit dispute.');
    } finally {
      disputeInFlightRef.current = false;
      setDisputeBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.citizen.name, to: '/citizen/dashboard' },
          { label: t.portals.citizen.nav.track },
        ]}
      />
      <section className="midnights-hero chess-grid-subtle group relative overflow-hidden rounded-2xl p-6">
        <HeroConstellationCorner />
        <div className="relative z-10">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-[#0B1026] dark:text-[#F5F3FF]">
              {t.tracking.pageTitle}
            </h1>
            <HeadingStarAccent />
          </div>
          <p className="mt-1 text-sm text-[#171B3D]/80 dark:text-[#D8DCEB]">
            {t.tracking.pageSubtitle}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="tracking-ref-input" className="sr-only">
            {t.tracking.searchPlaceholder}
          </label>
          <input
            id="tracking-ref-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.tracking.searchPlaceholder}
            className="flex-1 rounded-xl border border-[#818CF8]/35 bg-white px-4 py-2.5 text-sm text-[#0B1026] placeholder:text-[#171B3D]/45 focus:border-[#A78BFA] focus:ring-2 focus:ring-[#A78BFA]/20 focus:outline-none dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/90 dark:text-[#F5F3FF]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#A78BFA]/50 bg-[#171B3D] px-5 py-2.5 text-sm font-semibold text-[#F5F3FF] transition-all duration-150 hover:bg-[#23295C] dark:bg-gradient-to-r dark:from-[#818CF8] dark:to-[#A78BFA] dark:text-[#0B1026] dark:hover:brightness-110"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>{t.tracking.searchButton}</span>
          </button>
        </form>

        {showPreviewRefs ? (
          <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#171B3D]/70 dark:text-[#D8DCEB]/75">{t.tracking.quickSamplesLabel}</span>
            {PREVIEW_REFERENCES.map((ref) => (
              <button
                key={ref}
                type="button"
                onClick={() => navigate(`/track/${ref}`)}
                className="rounded-md border border-[#818CF8]/35 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#171B3D] transition-colors hover:border-[#A78BFA] hover:bg-[#F5F3FF] dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/85 dark:text-[#D8DCEB] dark:hover:border-[#A78BFA] dark:hover:text-[#F5F3FF]"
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
          className="flex items-start gap-2.5 rounded-xl border border-rose-400/70 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/50 dark:bg-rose-950/60 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-[#171B3D]/80 dark:text-[#D8DCEB]">{t.common.loading}</p>
      ) : null}

      {!loading && !errorMessage && searched && !grievance ? (
        <CelestialEmptyState
          title={t.tracking.notFoundTitle}
          description={t.tracking.notFoundBody}
        />
      ) : null}

      {!loading && grievance ? (
        <div className="space-y-6">
          {/* Case Summary */}
          <section className="midnights-card rounded-2xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="text-xs font-medium text-[#171B3D]/65 dark:text-[#A78BFA]">
                  {t.tracking.summaryReference}
                </span>
                <h2 className="font-mono text-xl font-bold text-[#0B1026] dark:text-[#F5F3FF]">
                  {grievance.public_reference}
                </h2>
                <p className="mt-1.5 text-sm text-[#171B3D]/90 dark:text-[#D8DCEB]">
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

            <dl className="midnights-subcard mt-5 grid gap-3 rounded-xl p-4 text-xs sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.tracking.summaryDepartment}</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {grievance.department_name}
                </dd>
              </div>
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.tracking.summarySubmitted}</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {new Date(grievance.created_at).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.tracking.summaryDeadline}</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {grievance.due_at ? new Date(grievance.due_at).toLocaleString() : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.intake.fieldLocality}</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {grievance.broad_location_locality}
                </dd>
              </div>
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.tracking.summaryIncident}</dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#4C1D95] dark:text-[#A78BFA]">
                  {grievance.root_incident_id ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">Escalation Level</dt>
                <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {(grievance.escalation_level ?? 'DUTY_OFFICER').replace(/_/g, ' ')}
                  {grievance.reopened_count ? ` · Reopened (${grievance.reopened_count})` : ''}
                </dd>
              </div>
              {grievance.original_due_at && (
                <div>
                  <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">Original Deadline</dt>
                  <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                    {new Date(grievance.original_due_at).toLocaleString()}
                  </dd>
                </div>
              )}
              {grievance.assignee_id && (
                <div>
                  <dt className="text-[#171B3D]/65 dark:text-[#D8DCEB]/70">Assigned Responsibility</dt>
                  <dd className="mt-0.5 font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                    {grievance.assignee_id}
                  </dd>
                </div>
              )}
            </dl>

            {grievance.human_intervention_required && (
              <div
                role="status"
                className="mt-4 flex items-center gap-2 rounded-xl border border-rose-400/50 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 dark:border-rose-500/45 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Your grievance requires further intervention and has been flagged for senior administrative review.</span>
              </div>
            )}

            {disputeSuccess && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-emerald-400/50 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 dark:border-emerald-500/45 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                {disputeSuccess}
              </div>
            )}

            {(grievance.status === 'RESOLVED' || grievance.status === 'CLOSED') && (
              <div className="mt-4 border-t border-[#818CF8]/20 pt-4 dark:border-[#A78BFA]/20">
                {!disputeOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDisputeOpen(true);
                      setDisputeError(null);
                      setDisputeSuccess(null);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-amber-500/60 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 dark:border-amber-400/45 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70"
                  >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>Dispute Resolution</span>
                  </button>
                ) : (
                  <form onSubmit={handleDisputeSubmit} className="midnights-subcard space-y-3 rounded-xl p-4">
                    <h3 className="text-sm font-bold text-[#0B1026] dark:text-[#F5F3FF]">
                      Dispute Resolution — Reopen {grievance.public_reference}
                    </h3>
                    {disputeError && (
                      <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-300">
                        {disputeError}
                      </p>
                    )}
                    <div>
                      <label htmlFor="dispute-reason" className="mb-1 block text-xs font-semibold">
                        Dispute Reason *
                      </label>
                      <select
                        id="dispute-reason"
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        className="w-full rounded-xl border border-[#818CF8]/35 bg-white px-3 py-2 text-xs text-[#0B1026] dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/90 dark:text-[#F5F3FF]"
                      >
                        <option value="PROBLEM_NOT_FIXED">Problem not fixed</option>
                        <option value="PROBLEM_PARTIALLY_FIXED">Problem partially fixed</option>
                        <option value="PROBLEM_RETURNED">Problem returned</option>
                        <option value="INCORRECT_RESOLUTION">Incorrect resolution</option>
                        <option value="INSUFFICIENT_EVIDENCE">Supporting evidence is insufficient</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="dispute-explanation" className="mb-1 block text-xs font-semibold">
                        Explanation *
                      </label>
                      <textarea
                        id="dispute-explanation"
                        rows={3}
                        value={disputeExplanation}
                        onChange={(e) => setDisputeExplanation(e.target.value)}
                        placeholder="Explain why the issue remains unresolved..."
                        className="w-full rounded-xl border border-[#818CF8]/35 bg-white px-3 py-2 text-xs text-[#0B1026] dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/90 dark:text-[#F5F3FF]"
                      />
                    </div>
                    <div>
                      <label htmlFor="dispute-evidence" className="mb-1 block text-xs font-semibold">
                        Supporting Evidence Link / Reference (Optional)
                      </label>
                      <input
                        id="dispute-evidence"
                        type="text"
                        value={disputeEvidence}
                        onChange={(e) => setDisputeEvidence(e.target.value)}
                        placeholder="e.g., Photo filename or reference note"
                        className="w-full rounded-xl border border-[#818CF8]/35 bg-white px-3 py-2 text-xs text-[#0B1026] dark:border-[#A78BFA]/30 dark:bg-[#0B1026]/90 dark:text-[#F5F3FF]"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={disputeBusy}
                        className="rounded-xl bg-[#171B3D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#23295C] disabled:opacity-60 dark:bg-[#A78BFA] dark:text-[#0B1026]"
                      >
                        {disputeBusy ? 'Submitting...' : 'Submit Dispute & Reopen'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDisputeOpen(false)}
                        className="rounded-xl border border-[#818CF8]/35 px-4 py-2 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Status Timeline */}
            <section className="midnights-card rounded-2xl p-5">
              <div className="mb-3 flex items-center gap-2">
                <History className="h-4 w-4 text-[#818CF8] dark:text-[#A78BFA]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {t.tracking.timelineTitle}
                </h3>
              </div>
              <ol className="space-y-3">
                {grievance.status_history.map((entry, idx) => (
                  <li key={`${entry.status}-${idx}`} className="midnights-subcard rounded-xl p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusChip status={entry.status} />
                      <span className="text-[11px] text-[#171B3D]/65 dark:text-[#D8DCEB]/70">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-2 text-[#171B3D]/90 dark:text-[#D8DCEB]">{entry.note}</p>
                  </li>
                ))}
              </ol>
            </section>

            {/* Simulated Notifications */}
            <section className="midnights-card rounded-2xl p-5">
              <div className="mb-3 flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#818CF8] dark:text-[#A78BFA]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {t.tracking.notificationsTitle}
                </h3>
              </div>
              {grievance.notifications.length === 0 ? (
                <p className="text-xs text-[#171B3D]/65 dark:text-[#D8DCEB]/70">{t.common.noData}</p>
              ) : (
                <ul className="space-y-2.5">
                  {grievance.notifications.map((notif) => (
                    <li key={notif.notification_id} className="midnights-subcard rounded-xl p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                          {notif.title || notif.event_type || 'Grievance Update'}
                        </span>
                        <span className="text-[11px] text-[#171B3D]/65 dark:text-[#D8DCEB]/70">
                          {new Date(notif.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[#171B3D]/90 dark:text-[#D8DCEB]">
                        {notif.message || notif.payload_redacted}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {((grievance.escalation_events && grievance.escalation_events.length > 0) ||
            (grievance.disputes && grievance.disputes.length > 0)) && (
            <section className="midnights-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                Escalation & Dispute History
              </h3>
              {grievance.disputes?.map((d) => (
                <div key={d.dispute_id} className="midnights-subcard rounded-xl p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      Dispute: {d.dispute_reason.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-[#D8DCEB]/70">
                      {new Date(d.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[#171B3D]/90 dark:text-[#D8DCEB]">{d.explanation}</p>
                </div>
              ))}
              {grievance.escalation_events?.map((ev) => (
                <div key={ev.id} className="midnights-subcard rounded-xl p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-indigo-700 dark:text-violet-300">
                      {ev.from_level.replace(/_/g, ' ')} → {ev.to_level.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-[#D8DCEB]/70">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[#171B3D]/90 dark:text-[#D8DCEB]">{ev.reason}</p>
                  {ev.new_deadline && (
                    <p className="text-[11px] text-slate-500 dark:text-[#D8DCEB]/70">
                      New Deadline: {new Date(ev.new_deadline).toLocaleString()}
                    </p>
                  )}
                </div>
              ))}
            </section>
          )}

          <SectionSparkleDivider />

          <SlaRiskCard prediction={grievance.sla_prediction} />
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
          <div className="midnights-subcard flex items-start gap-2.5 rounded-2xl border border-emerald-400/35 p-4 text-xs text-slate-700 dark:text-[#D8DCEB]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-300" />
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

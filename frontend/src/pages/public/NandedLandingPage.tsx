import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, ChevronRight, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { PortalInfoModal, type PortalInfoModalContent } from '../../components/common/PortalInfoModal';
import {
  ApiError,
  canRoleAccessPortal,
  getDefaultDashboardRoute,
  loginCitizenAccount,
  loginStaffAccount,
  saveLoginHint,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type {
  DepartmentRecord,
  PortalId,
  StaffRole,
  UiPresentationRole,
} from '../../types/grievance';
import { ProjectHeader } from '../../components/layout/ProjectHeader';
import {
  HumanOversightShieldIcon,
  IntelligentClassificationIcon,
  MultiAgentCoordinationIcon,
  MultilingualAccessIcon,
  ProactiveSlaClockIcon,
  TransparentTrackingIcon,
} from '../../components/landing/FeatureCardIcons';
import { LandingGovFooter } from '../../components/layout/LandingGovFooter';

const ROLE_TO_BACKEND: Record<Exclude<UiPresentationRole, 'CITIZEN'>, StaffRole> = {
  DEPARTMENT_OFFICER: 'OFFICER',
  DEPARTMENT_SUPERVISOR: 'SUPERVISOR',
  HUMAN_REVIEWER: 'HUMAN_REVIEWER',
  DISTRICT_ADMIN: 'SUPERVISOR',
};

export function NandedLandingPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const routeState =
    (location.state as { from?: string; portal?: PortalId } | null) ?? null;

  const [uiRole, setUiRole] = useState<UiPresentationRole>('CITIZEN');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [departmentId, setDepartmentId] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeFeatureKey, setActiveFeatureKey] = useState<
    'multilingual' | 'classification' | 'tracking' | 'multiAgent' | 'oversight' | 'sla' | null
  >(null);

  const activeFeatureModal = useMemo<PortalInfoModalContent | null>(() => {
    if (!activeFeatureKey) return null;
    const titleByKey = {
      multilingual: t.landing.features.multilingualTitle,
      classification: t.landing.features.classificationTitle,
      tracking: t.landing.features.trackingTitle,
      multiAgent: t.landing.features.multiAgentTitle,
      oversight: t.landing.features.oversightTitle,
      sla: t.landing.features.slaTitle,
    } as const;
    const statusByKey = {
      multilingual: t.landing.features.detailStatusCitizenLabel,
      classification: t.landing.features.detailStatusCitizenLabel,
      tracking: t.landing.features.detailStatusSimulatedLabel,
      multiAgent: t.landing.features.detailStatusCitizenLabel,
      oversight: t.landing.features.detailStatusCitizenLabel,
      sla: t.landing.features.detailStatusSyntheticLabel,
    } as const;
    const detail = t.landing.features.details[activeFeatureKey];
    return {
      title: titleByKey[activeFeatureKey],
      statusBadge: statusByKey[activeFeatureKey],
      summary: detail.summary,
      sections: [
        { heading: t.landing.features.staffSectionLabel, body: detail.staffWorkflow },
        { heading: t.landing.features.accuracySectionLabel, body: detail.accuracyNote },
      ],
      ctaLabel: detail.ctaLabel,
      ctaTo: detail.ctaTo,
    };
  }, [activeFeatureKey, t]);
  useEffect(() => {
    if (uiRole !== 'DEPARTMENT_OFFICER' && uiRole !== 'DEPARTMENT_SUPERVISOR') {
      return;
    }
    if (departments.length > 0) return;
    let active = true;
    void grievanceService
      .listDepartments()
      .then((rows) => {
        if (active) setDepartments(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [uiRole, departments.length]);

  const resolveAuthorizedDestination = (
    verifiedRole: StaffRole | 'CITIZEN',
    selectedPortalHint?: PortalId,
    verifiedDepartmentId?: string | null
  ): string => {
    const candidateStaff =
      verifiedRole === 'CITIZEN'
        ? null
        : {
            role: verifiedRole,
            actorId: 'verified',
            departmentId: verifiedDepartmentId ?? null,
          };
    const isCitizen = verifiedRole === 'CITIZEN';
    if (
      routeState?.from &&
      routeState.portal &&
      canRoleAccessPortal(candidateStaff, routeState.portal, isCitizen)
    ) {
      return routeState.from;
    }
    if (
      verifiedRole === 'SUPERVISOR' &&
      !verifiedDepartmentId &&
      selectedPortalHint &&
      canRoleAccessPortal(candidateStaff, selectedPortalHint, false) &&
      selectedPortalHint === 'department'
    ) {
      return '/department/dashboard';
    }
    return getDefaultDashboardRoute(candidateStaff, isCitizen);
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (uiRole === 'CITIZEN') {
      const cleanEmail = identifier.trim().toLowerCase();
      if (!cleanEmail || !password) {
        setErrorMessage(t.landing.citizenCredentialsRequired);
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setErrorMessage(t.landing.citizenInvalidEmailError);
        return;
      }

      setSubmitting(true);
      try {
        if (rememberMe) {
          saveLoginHint({ identifier: cleanEmail, uiRole: 'CITIZEN' });
        } else {
          saveLoginHint(null);
        }

        await loginCitizenAccount({
          email: cleanEmail,
          password,
          languageHint: language,
        });
        setPassword('');
        navigate(resolveAuthorizedDestination('CITIZEN'), { replace: true });
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError || err instanceof Error ? err.message : t.landing.authFailedError
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!identifier.trim() || !password) {
      setErrorMessage(t.landing.staffCredentialsRequired);
      return;
    }

    const mappedRole = ROLE_TO_BACKEND[uiRole];
    const preferredPortal: PortalId =
      uiRole === 'DEPARTMENT_SUPERVISOR'
        ? 'department'
        : uiRole === 'DEPARTMENT_OFFICER'
          ? 'officer'
          : uiRole === 'HUMAN_REVIEWER'
            ? 'human-review'
            : 'admin';

    setSubmitting(true);
    try {
      if (rememberMe) {
        saveLoginHint({ identifier: identifier.trim(), uiRole });
      } else {
        saveLoginHint(null);
      }

      const verified = await loginStaffAccount({
        role: mappedRole,
        username: identifier.trim(),
        password,
        departmentId:
          (uiRole === 'DEPARTMENT_OFFICER' || uiRole === 'DEPARTMENT_SUPERVISOR') && departmentId
            ? departmentId
            : null,
        preferredPortal,
      });
      setPassword('');
      const resolvedPortal: PortalId =
        verified.role === 'SUPERVISOR'
          ? verified.departmentId
            ? 'department'
            : preferredPortal === 'department'
              ? 'department'
              : 'admin'
          : preferredPortal;
      navigate(
        resolveAuthorizedDestination(verified.role, resolvedPortal, verified.departmentId),
        { replace: true }
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t.landing.authFailedError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F3FF] text-[#0B1026] dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      <ProjectHeader />

      <nav
        aria-label="Primary navigation"
        className="relative z-30 border-t-2 border-t-violet-300 bg-white/90 shadow-[0_10px_22px_-8px_rgba(0,0,0,0.42)] backdrop-blur-md dark:border-t-violet-400/45 dark:bg-[#10162F]/95 dark:shadow-[0_12px_24px_-8px_rgba(0,0,0,0.68)]"
      >
        <div className="mx-auto flex min-h-12 max-w-7xl flex-wrap items-center gap-2 py-1.5 pl-4 pr-4 sm:pl-0 sm:pr-0">
          <NavLink
            to="/"
            end
            className={({ isActive }) => `relative shrink-0 rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:-ml-2 ${isActive ? 'text-violet-800 after:absolute after:inset-x-3 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-violet-700 dark:text-violet-200 dark:after:bg-violet-300' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white'}`}
          >
            {t.nav.home}
          </NavLink>
          <details className="group relative shrink-0">
            <summary className="relative flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 marker:hidden dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white [&::-webkit-details-marker]:hidden">
              {t.nav.departments}
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="absolute left-0 top-full z-[60] mt-2 max-h-[min(65vh,28rem)] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-indigo-200 bg-white p-2 shadow-[0_18px_45px_rgba(15,23,42,0.2)] dark:border-violet-300/30 dark:bg-[#141939] dark:shadow-black/50">
              <p className="px-3 pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.15em] text-indigo-700 dark:text-violet-300">
                {t.landing.departmentsTitle}
              </p>
              {departments.length > 0 ? (
                <ul className="space-y-1">
                  {departments.map((department) => (
                    <li
                      key={department.department_id}
                      className="rounded-xl px-3 py-2.5 transition hover:bg-indigo-50 dark:hover:bg-violet-500/10"
                    >
                      <p className="text-xs font-bold text-[#0B1026] dark:text-white">
                        {department.department_name}
                      </p>
                      {department.service_scope && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {department.service_scope}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-3 py-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {t.landing.departmentsEmpty}
                </p>
              )}
            </div>
          </details>
          <NavLink
            to="/citizen/register-grievance"
            className={({ isActive }) => `relative shrink-0 rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${isActive ? 'text-violet-800 after:absolute after:inset-x-3 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-violet-700 dark:text-violet-200 dark:after:bg-violet-300' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white'}`}
          >
            {t.nav.registerComplaint}
          </NavLink>
          <NavLink
            to="/citizen/track-grievance"
            className={({ isActive }) => `relative shrink-0 rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${isActive ? 'text-violet-800 after:absolute after:inset-x-3 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-violet-700 dark:text-violet-200 dark:after:bg-violet-300' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white'}`}
          >
            {t.nav.trackComplaint}
          </NavLink>
          <NavLink
            to="/help"
            className={({ isActive }) => `relative shrink-0 rounded-lg border border-transparent px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${isActive ? 'text-violet-800 after:absolute after:inset-x-3 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-violet-700 dark:text-violet-200 dark:after:bg-violet-300' : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-300 dark:hover:bg-white/5 dark:hover:text-white'}`}
          >
            {t.nav.help}
          </NavLink>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <a
              href="/login"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500 px-4 py-1.5 text-sm font-bold text-white shadow-[0_5px_14px_rgba(79,70,229,0.2)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_18px_rgba(79,70,229,0.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#10162F]"
            >
              {t.nav.login}
            </a>
          </div>

        </div>
      </nav>

      {/* Full-Screen Hero + Authentication Panel */}
      <section className="relative flex min-h-[calc(100vh-4.25rem)] items-center overflow-hidden bg-gradient-to-br from-[#E7EEFF] via-[#F8FAFC] to-[#EEE9FF] dark:from-[#14254A] dark:via-[#0B1026] dark:to-[#21143E]">

        <div className="relative z-10 mx-auto grid w-full max-w-7xl grid-cols-1 items-center gap-10 px-4 py-8 sm:px-0 sm:py-10 lg:grid-cols-12 lg:py-11">
          {/* Left 7 Cols: Prominent Gradient Branding + Exact Heading + Tagline */}
          <div className="space-y-5 text-[#0B1026] sm:space-y-6 lg:col-span-7 lg:-mt-3 dark:text-[#F5F3FF]">
            {/* Exact Required Main Heading */}
            <h1 className="max-w-3xl font-['Plus_Jakarta_Sans','Noto_Sans_Devanagari',Inter,sans-serif] text-4xl font-extrabold leading-[1.08] tracking-tight text-[#0B1026] sm:text-5xl lg:text-[3.6rem] dark:text-[#F5F3FF]">
              <span className="block bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-600 bg-clip-text text-transparent dark:from-sky-400 dark:via-indigo-400 dark:to-violet-400">
                {language === 'en' ? "Nanded's Intelligent" : t.landing.heroHeadline}
              </span>
              {language === 'en' && <span className="mt-1 block">Grievance Redressal Portal</span>}
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-slate-700 sm:text-lg dark:text-[#E2E8F0] dark:drop-shadow-[0_1px_8px_rgba(6,9,26,0.85)]">
              {t.landing.heroSubtext}
            </p>

            <ul className="space-y-3 text-sm leading-relaxed text-slate-700 sm:text-base dark:text-[#D8DCEB]">
              {[t.landing.features.multilingualDesc, t.landing.features.trackingDesc, t.landing.features.oversightDesc].map((benefit) => (
                <li key={benefit} className="flex items-start gap-3">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>
            <blockquote className="max-w-2xl rounded-2xl border border-indigo-300 bg-white/85 px-5 py-4 text-base font-semibold leading-relaxed text-[#172554] shadow-md dark:border-violet-300/35 dark:bg-[#111A36]/85 dark:text-[#E8EAFE]">
              “Every Complaint Has a Strategy. Every Voice Deserves a Resolution.”
            </blockquote>

          </div>

          {/* Right 5 Cols: Premium Glassmorphism Portal Sign-In Card */}
          <div id="portal-login" tabIndex={-1} className="scroll-mt-28 lg:col-span-5">
            <div className="rounded-3xl border-2 border-indigo-300 bg-white/95 p-6 text-[#0B1026] shadow-[0_24px_60px_-15px_rgba(30,41,99,0.2)] backdrop-blur-xl transition-colors duration-200 hover:border-indigo-400 sm:p-7 dark:border-white/20 dark:bg-[#080D22]/72 dark:text-[#F5F3FF] dark:shadow-[0_24px_60px_-15px_rgba(4,6,18,0.85)] dark:hover:border-indigo-300/35">
              <div className="flex items-center justify-center gap-3.5 border-b border-indigo-200 pt-1 pb-5 dark:border-violet-400/25">
                <h2 className="font-['Plus_Jakarta_Sans','Noto_Sans_Devanagari',Inter,sans-serif] text-2xl font-extrabold leading-tight tracking-tight text-[#0B1026] sm:text-[1.65rem] dark:text-white dark:drop-shadow-[0_2px_10px_rgba(255,255,255,0.12)]">
                  {t.landing.authWelcome}
                </h2>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-rose-400/60 bg-rose-950/60 px-4 py-3 text-sm leading-relaxed text-rose-100"
                >
                  {errorMessage}
                </div>
              )}

              <form onSubmit={handleFormSubmit} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="landing-role-select"
                    className="mb-1.5 block text-sm font-bold tracking-wide text-slate-700 dark:text-[#E2E8F0]"
                  >
                    {t.landing.roleSelectLabel}
                  </label>
                  <select
                    id="landing-role-select"
                    value={uiRole}
                    onChange={(e) => {
                      setUiRole(e.target.value as UiPresentationRole);
                      setErrorMessage(null);
                    }}
                    className="w-full rounded-xl border-2 border-slate-400 bg-white px-4 py-3 text-sm font-medium leading-snug text-[#0B1026] focus:border-violet-600 focus:outline-none sm:text-[0.9375rem] dark:border-violet-400/45 dark:bg-[#171B3D] dark:text-[#F5F3FF] dark:focus:border-violet-300"
                  >
                    <option value="CITIZEN">{t.landing.roles.CITIZEN}</option>
                    <option value="DEPARTMENT_OFFICER">{t.landing.roles.DEPARTMENT_OFFICER}</option>
                    <option value="DEPARTMENT_SUPERVISOR">{t.landing.roles.DEPARTMENT_SUPERVISOR}</option>
                    <option value="HUMAN_REVIEWER">{t.landing.roles.HUMAN_REVIEWER}</option>
                    <option value="DISTRICT_ADMIN">{t.landing.roles.DISTRICT_ADMIN}</option>
                  </select>
                </div>

                {(uiRole === 'DEPARTMENT_OFFICER' || uiRole === 'DEPARTMENT_SUPERVISOR') && (
                  <div>
                    <label
                      htmlFor="landing-dept-select"
                      className="mb-1.5 block text-sm font-bold tracking-wide text-slate-700 dark:text-[#E2E8F0]"
                    >
                      {t.auth.departmentLabel}
                    </label>
                    <select
                      id="landing-dept-select"
                      value={departmentId}
                      onChange={(e) => setDepartmentId(e.target.value)}
                      className="w-full rounded-xl border-2 border-slate-400 bg-white px-4 py-3 text-sm leading-snug text-[#0B1026] focus:border-violet-600 focus:outline-none sm:text-[0.9375rem] dark:border-violet-400/45 dark:bg-[#171B3D] dark:text-[#F5F3FF] dark:focus:border-violet-300"
                    >
                      <option value="">{t.auth.departmentOptional}</option>
                      {departments.map((d) => (
                        <option key={d.department_id} value={d.department_id}>
                          {d.department_id} — {d.department_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="landing-identifier"
                    className="mb-1.5 block text-sm font-bold tracking-wide text-slate-700 dark:text-[#E2E8F0]"
                  >
                    {t.landing.emailOrUserLabel}
                  </label>
                  <input
                    id="landing-identifier"
                    type="text"
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={t.landing.emailOrUserPlaceholder}
                    className="w-full rounded-xl border-2 border-slate-400 bg-white px-4 py-3 text-sm leading-snug text-[#0B1026] placeholder:text-sm placeholder:text-slate-500 focus:border-violet-600 focus:outline-none sm:text-[0.9375rem] dark:border-violet-400/45 dark:bg-[#171B3D]/90 dark:text-[#F5F3FF] dark:placeholder:text-[#CBD5E1]/55 dark:focus:border-violet-300"
                  />
                </div>

                <div>
                  <label
                    htmlFor="landing-password"
                    className="mb-1.5 block text-sm font-bold tracking-wide text-slate-700 dark:text-[#E2E8F0]"
                  >
                    {t.landing.passwordLabel}
                  </label>
                  <div className="relative">
                    <input
                      id="landing-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.landing.passwordPlaceholder}
                      className="w-full rounded-xl border-2 border-slate-400 bg-white py-3 pl-4 pr-11 text-sm leading-snug text-[#0B1026] placeholder:text-sm placeholder:text-slate-500 focus:border-violet-600 focus:outline-none sm:text-[0.9375rem] dark:border-violet-400/45 dark:bg-[#171B3D]/90 dark:text-[#F5F3FF] dark:placeholder:text-[#CBD5E1]/55 dark:focus:border-violet-300"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? t.landing.hidePassword : t.landing.showPassword}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-600 hover:text-violet-700 dark:text-[#D8DCEB]/80 dark:hover:text-white"
                    >
                      {showPassword ? (
                        <EyeOff className="h-[1.125rem] w-[1.125rem]" />
                      ) : (
                        <Eye className="h-[1.125rem] w-[1.125rem]" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-x-3 pt-0.5 text-[13px] leading-snug sm:text-sm">
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-slate-700 dark:text-[#E2E8F0]/90">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-4 w-4 shrink-0 rounded accent-violet-400"
                    />
                    <span className="leading-snug">{t.landing.rememberMe}</span>
                  </label>
                </div>
                <div className="-mt-2 text-right">
                  <Link
                    to="/forgot-password"
                    className="shrink-0 text-xs font-semibold text-violet-700 underline-offset-2 hover:text-violet-900 hover:underline dark:text-violet-200 dark:hover:text-violet-100"
                  >
                    {t.landing.forgotPasswordLink}
                  </Link>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl border-2 border-indigo-800/50 bg-gradient-to-r from-[#38BDF8] via-[#6366F1] to-[#A78BFA] px-5 py-3 text-sm font-bold tracking-wide text-white shadow-lg shadow-indigo-500/25 transition duration-150 hover:brightness-110 disabled:opacity-60 sm:text-[0.9375rem] dark:border-violet-200/30"
                >
                  <KeyRound className="h-[1.125rem] w-[1.125rem] shrink-0" />
                  <span>{submitting ? t.auth.submittingBtn : t.landing.loginBtn}</span>
                </button>
              </form>

              <div className="mt-5 border-t border-indigo-200 pt-4 text-center text-sm leading-relaxed text-slate-700 dark:border-violet-400/20 dark:text-[#E2E8F0]/90">
                {t.landing.registerPrompt}{' '}
                <Link
                  to="/register"
                  className="font-bold text-violet-700 underline-offset-2 hover:text-violet-900 hover:underline dark:text-violet-300 dark:hover:text-violet-100"
                >
                  {t.landing.registerLink}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="relative overflow-hidden bg-gradient-to-br from-[#EEF2FF] via-white to-[#F3EDFF] text-[#0B1026] dark:from-[#111A36] dark:via-[#0B1026] dark:to-[#17132F] dark:text-[#F5F3FF]">
        <div className="mx-auto max-w-7xl space-y-8 px-4 py-16 sm:px-0 sm:py-20 lg:py-24">
          <div className="max-w-5xl space-y-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-700 dark:text-indigo-300">
              {t.portalHeroes.districtBadge}
            </p>
            <h2 className="text-balance text-xl font-bold tracking-tight text-[#0B1026] sm:text-2xl lg:text-[1.75rem] dark:text-white">
              {language === 'en' ? (
                <>One District. Many Voices. <span className="text-violet-700 dark:text-violet-300">One Responsive Administration.</span></>
              ) : t.landing.infoTitle}
            </h2>
            <p className="max-w-3xl text-sm leading-relaxed text-slate-700 sm:text-base dark:text-slate-300">
              {t.landing.infoBody}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { key: 'multilingual' as const, icon: <MultilingualAccessIcon className="h-7 w-7" />, title: t.landing.features.multilingualTitle, description: t.landing.features.multilingualDesc, accent: 'border-indigo-700 text-indigo-700 dark:border-indigo-400/50 dark:text-indigo-300' },
              { key: 'classification' as const, icon: <IntelligentClassificationIcon className="h-7 w-7" />, title: t.landing.features.classificationTitle, description: t.landing.features.classificationDesc, accent: 'border-blue-700 text-blue-700 dark:border-blue-400/50 dark:text-blue-300' },
              { key: 'tracking' as const, icon: <TransparentTrackingIcon className="h-7 w-7" />, title: t.landing.features.trackingTitle, description: t.landing.features.trackingDesc, accent: 'border-sky-700 text-sky-700 dark:border-sky-400/50 dark:text-sky-300' },
              { key: 'multiAgent' as const, icon: <MultiAgentCoordinationIcon className="h-7 w-7" />, title: t.landing.features.multiAgentTitle, description: t.landing.features.multiAgentDesc, accent: 'border-indigo-700 text-indigo-700 dark:border-indigo-400/50 dark:text-indigo-300' },
              { key: 'oversight' as const, icon: <HumanOversightShieldIcon className="h-7 w-7" />, title: t.landing.features.oversightTitle, description: t.landing.features.oversightDesc, accent: 'border-blue-700 text-blue-700 dark:border-blue-400/50 dark:text-blue-300' },
              { key: 'sla' as const, icon: <ProactiveSlaClockIcon className="h-7 w-7" />, title: t.landing.features.slaTitle, description: t.landing.features.slaDesc, accent: 'border-violet-700 text-violet-700 dark:border-violet-400/50 dark:text-violet-300' },
            ].map((item) => (
              <article key={item.key} className="group flex h-full flex-col gap-4 rounded-2xl border-2 border-indigo-200 bg-white p-6 shadow-[0_14px_34px_-14px_rgba(30,41,99,0.18)] transition duration-200 hover:-translate-y-0.5 hover:border-violet-400 hover:shadow-[0_20px_42px_-16px_rgba(79,70,229,0.2)] dark:border-violet-300/35 dark:bg-gradient-to-br dark:from-[#1B224B]/90 dark:via-[#141A3D]/90 dark:to-[#0D1330]/95 dark:shadow-[0_14px_34px_-14px_rgba(5,8,24,0.82)] dark:hover:border-cyan-300/60 dark:hover:shadow-[0_20px_42px_-16px_rgba(56,189,248,0.24)]">
                <div className="flex items-center gap-4">
                  <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border bg-indigo-50 dark:bg-[#0B1026]/70 ${item.accent}`}>
                    {item.icon}
                  </div>
                  <h3 className="text-base font-bold leading-snug tracking-tight text-[#0B1026] dark:text-white">{item.title}</h3>
                </div>
                <p className="flex-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{item.description}</p>
                <button type="button" onClick={() => setActiveFeatureKey(item.key)} aria-label={`${item.title} — ${t.landing.features.learnMoreLabel}`} className="mt-1 inline-flex items-center gap-1 self-start text-xs font-bold tracking-wide text-violet-700 transition hover:text-violet-900 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300 dark:hover:text-white dark:focus-visible:outline-violet-300">
                  <span>{t.landing.features.learnMoreLabel}</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </article>
            ))}
          </div>
        </div>
      </section>

      <PortalInfoModal
        content={activeFeatureModal}
        closeLabel={t.footer.closeDialog}
        onClose={() => setActiveFeatureKey(null)}
      />

      <LandingGovFooter />
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  canRoleAccessPortal,
  getDefaultDashboardRoute,
  getLoginHint,
  loginCitizenAccount,
  loginStaffAccount,
  saveLoginHint,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { DepartmentRecord, PortalId, StaffRole, UiPresentationRole } from '../../types/grievance';

const ROLE_TO_BACKEND: Record<Exclude<UiPresentationRole, 'CITIZEN'>, StaffRole> = {
  DEPARTMENT_OFFICER: 'OFFICER',
  DEPARTMENT_SUPERVISOR: 'SUPERVISOR',
  HUMAN_REVIEWER: 'HUMAN_REVIEWER',
  DISTRICT_ADMIN: 'SUPERVISOR',
};

function preferredPortalFor(role: UiPresentationRole): PortalId {
  if (role === 'DEPARTMENT_OFFICER') return 'officer';
  if (role === 'DEPARTMENT_SUPERVISOR') return 'department';
  if (role === 'HUMAN_REVIEWER') return 'human-review';
  return 'admin';
}

export function LoginPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const incomingState = location.state as { from?: string; portal?: PortalId } | null;
  const loginHint = getLoginHint();

  const [role, setRole] = useState<UiPresentationRole>(loginHint?.uiRole ?? 'CITIZEN');
  const [identifier, setIdentifier] = useState(loginHint?.identifier ?? '');
  const [password, setPassword] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [rememberMe, setRememberMe] = useState(Boolean(loginHint));
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);

  useEffect(() => {
    if (role !== 'DEPARTMENT_OFFICER' && role !== 'DEPARTMENT_SUPERVISOR') {
      return;
    }
    if (departments.length > 0) return;
    let active = true;
    void grievanceService.listDepartments().then((rows) => {
      if (active) setDepartments(rows);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [role, departments.length]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    if (!identifier.trim() || !password) {
      setErrorMessage(role === 'CITIZEN' ? t.landing.citizenCredentialsRequired : t.landing.staffCredentialsRequired);
      return;
    }

    setSubmitting(true);
    try {
      if (rememberMe) saveLoginHint({ identifier: identifier.trim(), uiRole: role });
      else saveLoginHint(null);

      if (role === 'CITIZEN') {
        await loginCitizenAccount({ email: identifier, password, languageHint: language });
        setPassword('');
        const destination = incomingState?.portal === 'citizen' && incomingState.from?.startsWith('/citizen/')
          ? incomingState.from
          : '/citizen/dashboard';
        navigate(destination, { replace: true });
        return;
      }

      const selectedPortal = preferredPortalFor(role);
      const staff = await loginStaffAccount({
        role: ROLE_TO_BACKEND[role],
        username: identifier.trim(),
        password,
        departmentId: role === 'DEPARTMENT_OFFICER' || role === 'DEPARTMENT_SUPERVISOR' ? departmentId || null : null,
        preferredPortal: selectedPortal,
      });
      setPassword('');
      const destination = incomingState?.from && incomingState.portal &&
        canRoleAccessPortal(staff, incomingState.portal, false)
        ? incomingState.from
        : getDefaultDashboardRoute(staff, false);
      navigate(destination, { replace: true });
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.detail : t.landing.authFailedError);
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass = 'w-full rounded-xl border-2 border-slate-500 bg-white px-4 py-3 text-sm text-[#0B1026] outline-none transition placeholder:text-slate-400 focus:border-violet-700 focus:bg-white focus:ring-4 focus:ring-violet-500/10 dark:border-violet-300/50 dark:bg-[#0B1026]/75 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-violet-300 dark:focus:bg-[#0B1026]';

  return (
    <main className="relative isolate min-h-screen overflow-hidden bg-gradient-to-br from-[#EEF2FF] via-[#F8FAFC] to-[#F5F3FF] text-[#0B1026] dark:from-[#050817] dark:via-[#0B1026] dark:to-[#121738] dark:text-[#F5F3FF]">
      <div aria-hidden="true" className="pointer-events-none absolute -left-40 top-28 h-96 w-96 rounded-full bg-sky-400/10 blur-3xl dark:bg-sky-500/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-32 bottom-10 h-96 w-96 rounded-full bg-violet-500/10 blur-3xl dark:bg-violet-500/15" />
      <div className="relative mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <div className="mb-4 flex justify-end">
          <Link to="/" className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-white/90 px-3.5 py-2 text-xs font-bold text-violet-800 shadow-sm transition hover:border-violet-500 hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-violet-300/40 dark:bg-[#171B3D] dark:text-violet-200 dark:hover:bg-white/5">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Link>
        </div>
        <section className="grid overflow-hidden rounded-[30px] border border-indigo-200 bg-white/95 shadow-[0_32px_100px_rgba(30,41,99,0.18)] backdrop-blur-sm lg:grid-cols-[0.92fr_1.08fr] dark:border-violet-300/30 dark:bg-[#111A32]/95 dark:shadow-black/45">
          <div className="group relative min-h-[360px] overflow-hidden bg-[#080D20] sm:min-h-[440px] lg:min-h-[650px]">
            <img src="/nanded-login-gurdwara.jpg" alt="Historic white marble gurdwara in Nanded" className="absolute inset-0 h-full w-full object-cover object-[center_42%] transition duration-700 group-hover:scale-[1.025]" />
            <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-[#081126]/35 via-[#0B1026]/42 to-[#080D20]/95" />
            <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-tr from-sky-950/55 via-transparent to-violet-950/30" />
            <div aria-hidden="true" className="absolute -right-24 top-20 h-64 w-64 rounded-full bg-violet-500/20 blur-3xl" />
            <div className="relative z-10 flex h-full min-h-[360px] items-center justify-center p-6 text-center text-white sm:min-h-[440px] sm:p-9 lg:min-h-[650px] lg:p-11">
              <div className="max-w-lg space-y-4">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet-200">{t.brand.subtitle}</p>
                <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-white drop-shadow-[0_3px_18px_rgba(0,0,0,0.5)] sm:text-4xl lg:text-[2.8rem]">
                  {t.landing.loginPageTitle}
                </h2>
                <p className="max-w-sm text-sm leading-relaxed text-slate-100/95 drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)] sm:text-base">
                  {t.landing.loginPanelSubtitle}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center bg-gradient-to-b from-white to-indigo-50/30 p-5 sm:p-8 lg:p-11 dark:from-[#111A32] dark:to-[#151B39]">
            <div className="mx-auto w-full max-w-xl">
              <div className="mb-7 grid grid-cols-2 rounded-2xl border-2 border-slate-400 bg-slate-50 p-1.5 dark:border-slate-500 dark:bg-[#0B1026]/75">
                <div className="flex items-center justify-center gap-2 rounded-xl border border-indigo-700/40 bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500 px-3 py-3 text-sm font-extrabold text-white shadow-md shadow-indigo-900/20 dark:border-violet-200/35">
                  <KeyRound className="h-4 w-4" aria-hidden="true" /> {t.nav.login}
                </div>
                <Link to="/register" className="flex items-center justify-center rounded-xl px-3 py-3 text-sm font-bold text-slate-600 transition hover:bg-white hover:text-violet-700 dark:text-slate-300 dark:hover:bg-[#1B2440] dark:hover:text-violet-200">
                  {t.landing.loginCreateLink}
                </Link>
              </div>

              <div className="mb-6">
                <h2 className="text-2xl font-extrabold tracking-tight text-[#0B1026] sm:text-3xl dark:text-white">{t.landing.loginPageTitle}</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{t.landing.loginPageSubtitle}</p>
              </div>

              {errorMessage && <div role="alert" className="mb-5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/40 dark:text-rose-100">{errorMessage}</div>}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-role" className="mb-2 block text-sm font-bold text-slate-800 dark:text-slate-100">{t.landing.roleSelectLabel}</label>
                  <select id="login-role" value={role} onChange={(event) => { setRole(event.target.value as UiPresentationRole); setErrorMessage(null); }} className={inputClass}>
                    <option value="CITIZEN">{t.landing.roles.CITIZEN}</option>
                    <option value="DEPARTMENT_OFFICER">{t.landing.roles.DEPARTMENT_OFFICER}</option>
                    <option value="DEPARTMENT_SUPERVISOR">{t.landing.roles.DEPARTMENT_SUPERVISOR}</option>
                    <option value="HUMAN_REVIEWER">{t.landing.roles.HUMAN_REVIEWER}</option>
                    <option value="DISTRICT_ADMIN">{t.landing.roles.DISTRICT_ADMIN}</option>
                  </select>
                </div>

                {(role === 'DEPARTMENT_OFFICER' || role === 'DEPARTMENT_SUPERVISOR') && (
                  <div>
                    <label htmlFor="login-department" className="mb-2 block text-sm font-bold text-slate-800 dark:text-slate-100">{t.auth.departmentLabel}</label>
                    <select id="login-department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className={inputClass}>
                      <option value="">{t.auth.departmentOptional}</option>
                      {departments.map((department) => <option key={department.department_id} value={department.department_id}>{department.department_name}</option>)}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="login-identifier" className="mb-2 block text-sm font-bold text-slate-800 dark:text-slate-100">{role === 'CITIZEN' ? t.register.emailLabel : t.auth.usernameLabel}</label>
                  <input id="login-identifier" type={role === 'CITIZEN' ? 'email' : 'text'} autoComplete="username" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder={role === 'CITIZEN' ? 'you@example.com' : t.auth.usernamePlaceholder} className={inputClass} />
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <label htmlFor="login-password" className="text-sm font-bold text-slate-800 dark:text-slate-100">{t.landing.passwordLabel}</label>
                    {role === 'CITIZEN' && <Link to="/forgot-password" className="text-xs font-bold text-violet-700 hover:underline dark:text-violet-300">{t.landing.forgotPasswordLink}</Link>}
                  </div>
                  <div className="relative">
                    <input id="login-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t.landing.passwordPlaceholder} className={`${inputClass} pr-12`} />
                    <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? t.landing.hidePassword : t.landing.showPassword} className="absolute inset-y-0 right-2 grid w-9 place-items-center rounded-lg text-slate-500 hover:bg-violet-50 hover:text-violet-700 dark:text-slate-300 dark:hover:bg-violet-400/10 dark:hover:text-violet-200">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} className="h-4 w-4 rounded accent-violet-600" />
                    {t.landing.rememberMe}
                  </label>
                </div>

                <button type="submit" disabled={submitting} className="group mt-1 inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-indigo-800/60 bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500 px-5 py-3.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(79,70,229,0.24)] transition hover:-translate-y-0.5 hover:shadow-[0_16px_30px_rgba(79,70,229,0.32)] disabled:cursor-wait disabled:opacity-65 dark:border-violet-200/50">
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  {submitting ? t.auth.submittingBtn : t.landing.loginBtn}
                </button>
              </form>

              <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">{t.landing.staffLoginPrompt} <Link to="/#portal-login" className="font-bold text-indigo-700 hover:underline dark:text-indigo-300">{t.landing.staffLoginLink}</Link></p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

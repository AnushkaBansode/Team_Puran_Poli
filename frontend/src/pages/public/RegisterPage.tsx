import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  UserPlus,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { NANDED_ASSETS } from '../../constants/nandedMedia';
import { ApiError } from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { SupportedLanguage } from '../../types/grievance';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isStrongPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /\d/.test(password)
  );
}

export function RegisterPage() {
  const { language, t } = useLanguage();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredLang, setPreferredLang] = useState<SupportedLanguage>(language);
  const [consent, setConsent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [registrationResult, setRegistrationResult] = useState<{
    message: string;
    actorId?: string;
    verificationStatus?: string;
    isVerified?: boolean;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingBackendNotice, setPendingBackendNotice] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || submittingRef.current) return;
    setErrorMessage(null);
    setRegistrationResult(null);
    setPendingBackendNotice(false);

    const cleanedName = fullName.trim();
    const cleanedEmail = email.trim().toLowerCase();
    const cleanedMobile = mobile.trim();

    if (cleanedName.length < 2 || !cleanedEmail) {
      setErrorMessage(t.register.missingRequiredError);
      return;
    }
    if (!EMAIL_PATTERN.test(cleanedEmail)) {
      setErrorMessage(t.register.invalidEmailError);
      return;
    }
    if (!/^\d{10}$/.test(cleanedMobile)) {
      setErrorMessage(t.register.invalidMobileError);
      return;
    }
    if (!isStrongPassword(password)) {
      setErrorMessage(t.register.weakPasswordError);
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(t.register.passwordMismatchError);
      return;
    }
    if (!consent) {
      setErrorMessage(t.register.consentRequiredError);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await grievanceService.registerCitizenAccount({
        full_name: cleanedName,
        email: cleanedEmail,
        mobile_number: cleanedMobile,
        password,
        confirm_password: confirmPassword,
        preferred_language: preferredLang,
        privacy_consent: consent,
      });
      setRegistrationResult({
        message: res.message,
        actorId: res.actor_id,
        verificationStatus: res.verification_status,
        isVerified: res.is_verified,
      });
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          setPendingBackendNotice(true);
        } else if (err.status === 409) {
          setErrorMessage(t.register.duplicateEmailError);
        } else {
          setErrorMessage(err.detail || t.register.networkError);
        }
      } else {
        setErrorMessage(t.register.networkError);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const inputClassName =
    'w-full rounded-xl border-2 border-slate-500 bg-white px-3.5 py-2.5 text-sm text-[#0B1026] placeholder:text-slate-400 transition focus:border-indigo-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-violet-300/50 dark:bg-[#0B1026]/80 dark:text-[#F5F3FF] dark:placeholder:text-slate-500 dark:focus:border-violet-300 dark:focus:bg-[#0B1026]';

  return (
    <main className="relative isolate min-h-screen overflow-hidden bg-gradient-to-br from-[#EEF2FF] via-[#F8FAFC] to-[#F5F3FF] text-[#0B1026] dark:from-[#050817] dark:via-[#0B1026] dark:to-[#121738] dark:text-[#F5F3FF]">
      <div aria-hidden="true" className="pointer-events-none absolute -left-40 top-28 h-96 w-96 rounded-full bg-sky-400/10 blur-3xl dark:bg-sky-500/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-32 bottom-10 h-96 w-96 rounded-full bg-violet-500/10 blur-3xl dark:bg-violet-500/15" />
      <div className="relative mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <div className="mb-4 flex justify-end">
          <Link to="/login" className="inline-flex items-center gap-1.5 rounded-xl border border-violet-300 bg-white/90 px-3.5 py-2 text-xs font-bold text-violet-800 shadow-sm transition hover:border-violet-500 hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-violet-300/40 dark:bg-[#171B3D] dark:text-violet-200 dark:hover:bg-white/5">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Link>
        </div>
        {/* Main Spacious Two-Column Card */}
        <div className="grid grid-cols-1 overflow-hidden rounded-[30px] border border-indigo-200 bg-white/95 shadow-[0_32px_100px_rgba(30,41,99,0.18)] backdrop-blur-sm lg:grid-cols-[0.92fr_1.08fr] dark:border-violet-300/30 dark:bg-[#111A32]/95 dark:shadow-black/45">
          {/* Left Visual Panel: Full-Height Godavari Ghat Photograph */}
          <div className="relative min-h-[300px] overflow-hidden sm:min-h-[390px] lg:min-h-[680px]">
            <img
              src={NANDED_ASSETS.godavariGhat.src}
              alt={NANDED_ASSETS.godavariGhat.alt}
              className="absolute inset-0 h-full w-full object-cover object-[center_20%]"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#050817]/55 via-[#070B1E]/25 to-[#050817]/92" />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-sky-900/25 via-transparent to-violet-950/40" />

            <div className="relative z-10 flex h-full min-h-[300px] flex-col justify-center p-6 text-[#F8FAFC] sm:min-h-[390px] sm:p-9 lg:min-h-[680px] lg:p-11">
              <div className="max-w-lg space-y-4">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-violet-200">{t.brand.subtitle}</p>
                <h2 className="text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl">
                  “{t.register.heroHeadline}”
                </h2>
                <p className="max-w-sm text-xs leading-relaxed text-slate-200/95 sm:text-sm">
                  {t.register.heroSubtext}
                </p>
              </div>
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="flex flex-col justify-center bg-gradient-to-b from-white to-indigo-50/30 p-5 sm:p-8 lg:p-11 dark:from-[#111A32] dark:to-[#151B39]">
            <div className="mx-auto w-full max-w-xl space-y-6">
              <div className="grid grid-cols-2 rounded-2xl border-2 border-slate-400 bg-slate-50 p-1.5 dark:border-slate-500 dark:bg-[#0B1026]/75">
                <Link to="/login" className="flex items-center justify-center rounded-xl px-3 py-3 text-sm font-bold text-slate-600 transition hover:bg-white hover:text-violet-700 dark:text-slate-300 dark:hover:bg-[#1B2440] dark:hover:text-violet-200">
                  {t.nav.login}
                </Link>
                <div className="flex items-center justify-center rounded-xl border border-indigo-700/40 bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-500 px-3 py-3 text-sm font-extrabold text-white shadow-md shadow-indigo-900/20 dark:border-violet-200/35">
                  <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t.landing.loginCreateLink}
                </div>
              </div>
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#0B1026] sm:text-3xl dark:text-white">
                  {t.register.title}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {t.register.subtitle}
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 dark:border-rose-400/40 dark:bg-rose-950/50 dark:text-rose-100"
                >
                  {errorMessage}
                </div>
              )}

              {pendingBackendNotice && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 px-4 py-3 text-xs font-medium text-indigo-950 dark:border-sky-400/25 dark:from-sky-950/25 dark:to-violet-950/25 dark:text-indigo-100"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{t.register.backendPendingNotice}</p>
                </div>
              )}

              {registrationResult ? (
                <div
                  role="status"
                  className="space-y-5 rounded-2xl border border-violet-200 bg-gradient-to-br from-indigo-50 to-violet-50 p-6 text-[#17143A] shadow-sm dark:border-violet-400/30 dark:from-indigo-950/40 dark:to-violet-950/30 dark:text-violet-100"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-violet-600 text-white">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-base font-bold text-indigo-950 dark:text-violet-50">
                        {t.register.successHeading}
                      </h2>
                      <p className="text-sm leading-relaxed text-indigo-900/85 dark:text-violet-100/85">
                        {t.register.successActiveSummary}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
                        {registrationResult.actorId && (
                          <span className="font-mono text-indigo-800 dark:text-violet-200">
                            {t.register.actorIdLabel}: {registrationResult.actorId}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-600/10 px-2.5 py-0.5 font-semibold text-violet-800 dark:bg-violet-400/15 dark:text-violet-200">
                          {t.register.verificationStatusLabel}:{' '}
                          {registrationResult.verificationStatus || 'VERIFIED'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Link
                    to="/login"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-700/45 bg-gradient-to-r from-[#2563EB] via-[#6366F1] to-[#8B5CF6] px-5 py-3 text-sm font-bold tracking-wide text-white shadow-lg shadow-indigo-500/25 transition duration-150 hover:brightness-110 dark:border-violet-200/35"
                  >
                    <span>{t.register.proceedToLoginBtn}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <div>
                    <label htmlFor="reg-fullname" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {t.register.fullNameLabel}
                    </label>
                    <input
                      id="reg-fullname"
                      type="text"
                      autoComplete="name"
                      placeholder="e.g. Aarav Deshmukh"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className={inputClassName}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-email" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {t.register.emailLabel}
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        autoComplete="email"
                        placeholder="citizen@example.in"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className={inputClassName}
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-mobile" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {t.register.mobileLabel}
                      </label>
                      <input
                        id="reg-mobile"
                        type="tel"
                        autoComplete="tel"
                        inputMode="numeric"
                        pattern="[0-9]{10}"
                        maxLength={10}
                        placeholder="9876543210"
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        className={inputClassName}
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-password" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {t.register.passwordLabel}
                      </label>
                      <div className="relative">
                        <input
                          id="reg-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          placeholder="••••••••"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${inputClassName} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? t.landing.hidePassword : t.landing.showPassword}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="reg-confirm" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {t.register.confirmPasswordLabel}
                      </label>
                      <div className="relative">
                        <input
                          id="reg-confirm"
                          type={showConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          placeholder="••••••••"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className={`${inputClassName} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((visible) => !visible)}
                          aria-label={showConfirmPassword ? t.landing.hidePassword : t.landing.showPassword}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-lang" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {t.register.preferredLangLabel}
                    </label>
                    <select
                      id="reg-lang"
                      value={preferredLang}
                      onChange={(e) => setPreferredLang(e.target.value as SupportedLanguage)}
                      className={inputClassName}
                    >
                      <option value="en">English</option>
                      <option value="mr">मराठी</option>
                      <option value="hi">हिन्दी</option>
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 py-1 text-xs leading-relaxed text-slate-700 dark:text-[#D8DCEB]">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded accent-indigo-600 dark:accent-violet-400"
                    />
                    <span>{t.register.consentLabel}</span>
                  </label>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-indigo-800/60 bg-gradient-to-r from-[#2563EB] via-[#6366F1] to-[#8B5CF6] px-5 py-3.5 text-sm font-bold tracking-wide text-white shadow-lg shadow-indigo-500/25 transition duration-150 hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 dark:border-violet-200/50"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>{t.common.loading}</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-4 w-4" />
                        <span>{t.register.submitBtn}</span>
                      </>
                    )}
                  </button>
                </form>
              )}

              <div className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-violet-400/15">
                <p className="text-center text-sm text-slate-600 dark:text-slate-300">
                  {t.register.alreadyHaveAccountPrompt}{' '}
                  <Link
                    to="/login"
                    className="font-bold text-indigo-600 underline-offset-2 hover:text-violet-700 hover:underline dark:text-violet-300 dark:hover:text-violet-200"
                  >
                    {t.register.signInLink}
                  </Link>
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

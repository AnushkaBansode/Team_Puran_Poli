import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  MapPin,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { NANDED_ASSETS } from '../../constants/nandedMedia';
import { ApiError } from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { SupportedLanguage } from '../../types/grievance';
import { MastermindBrandLockup } from '../../components/common/BrandLogo';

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

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredLang, setPreferredLang] = useState<SupportedLanguage>(language);
  const [consent, setConsent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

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
    'w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3.5 py-2.5 text-sm text-[#0B1026] placeholder:text-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-violet-400/25 dark:bg-[#0B1026]/80 dark:text-[#F5F3FF] dark:placeholder:text-slate-500 dark:focus:border-violet-400 dark:focus:bg-[#0B1026]';

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#EEF2FF] via-[#F8FAFC] to-[#F5F3FF] px-4 py-6 text-[#0B1026] sm:px-6 lg:px-8 lg:py-10 dark:from-[#050817] dark:via-[#0B1026] dark:to-[#121738] dark:text-[#F5F3FF]">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 bg-white/80 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm backdrop-blur transition hover:border-indigo-300 hover:bg-white dark:border-violet-400/25 dark:bg-[#171B3D]/75 dark:text-violet-200 dark:hover:bg-[#1E2450]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.register.backToLogin}</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-violet-300" />
            <span>{t.portalHeroes.districtBadge}</span>
          </span>
        </div>

        {/* Main Spacious Two-Column Card */}
        <div className="grid grid-cols-1 overflow-hidden rounded-3xl border border-indigo-200/80 bg-white shadow-2xl shadow-indigo-950/10 lg:grid-cols-12 dark:border-violet-400/20 dark:bg-[#111738]/95 dark:shadow-black/40">
          {/* Left Visual Panel: Full-Height Godavari Ghat Photograph */}
          <div className="relative min-h-[280px] overflow-hidden sm:min-h-[340px] lg:col-span-5 lg:min-h-[700px]">
            <img
              src={NANDED_ASSETS.godavariGhat.src}
              alt={NANDED_ASSETS.godavariGhat.alt}
              className="absolute inset-0 h-full w-full object-cover object-[center_20%]"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#050817]/55 via-[#070B1E]/20 to-[#050817]/90" />

            <div className="relative z-10 flex h-full flex-col justify-between p-6 sm:p-8 text-[#F8FAFC]">
              <div className="inline-flex w-fit items-center rounded-2xl border border-white/20 bg-[#050817]/50 px-3 py-1.5 backdrop-blur-md">
                <MastermindBrandLockup brandName={t.brand.name} size="xs" />
              </div>

              <div className="space-y-3 pt-16 sm:pt-24 lg:pt-0">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-[#050817]/55 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-amber-300 backdrop-blur-sm">
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span>{t.register.heroLocation}</span>
                </div>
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
          <div className="flex flex-col justify-center p-6 sm:p-9 lg:col-span-7 lg:p-11">
            <div className="mx-auto w-full max-w-xl space-y-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-[#0B1026] sm:text-[1.75rem] dark:text-white">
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
                  className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950 dark:border-amber-400/40 dark:bg-amber-950/45 dark:text-amber-100"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{t.register.backendPendingNotice}</p>
                </div>
              )}

              {registrationResult ? (
                <div
                  role="status"
                  className="space-y-5 rounded-2xl border border-emerald-300/90 bg-emerald-50/90 p-6 text-emerald-950 shadow-sm dark:border-emerald-400/35 dark:bg-emerald-950/40 dark:text-emerald-100"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white dark:bg-emerald-500 dark:text-[#050817]">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-base font-bold text-emerald-950 dark:text-emerald-50">
                        {t.register.successHeading}
                      </h2>
                      <p className="text-sm leading-relaxed text-emerald-900/90 dark:text-emerald-100/90">
                        {t.register.successActiveSummary}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
                        {registrationResult.actorId && (
                          <span className="font-mono text-emerald-800 dark:text-emerald-200">
                            {t.register.actorIdLabel}: {registrationResult.actorId}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/15 px-2.5 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200">
                          {t.register.verificationStatusLabel}:{' '}
                          {registrationResult.verificationStatus || 'VERIFIED'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Link
                    to="/"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] via-[#6366F1] to-[#8B5CF6] px-5 py-3 text-sm font-bold tracking-wide text-white shadow-lg shadow-indigo-500/25 transition duration-150 hover:brightness-110"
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
                        placeholder="9876543210"
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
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
                      <input
                        id="reg-confirm"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="••••••••"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className={inputClassName}
                      />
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

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 dark:border-violet-400/15 dark:bg-[#0B1026]/55 dark:text-[#D8DCEB]">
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
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] via-[#6366F1] to-[#8B5CF6] px-5 py-3.5 text-sm font-bold tracking-wide text-white shadow-lg shadow-indigo-500/25 transition duration-150 hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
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
                    to="/"
                    className="font-bold text-indigo-600 underline-offset-2 hover:text-indigo-700 hover:underline dark:text-amber-300 dark:hover:text-amber-200"
                  >
                    {t.register.signInLink}
                  </Link>
                </p>
                <p className="text-center text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  <span className="font-semibold">{t.register.staffNoticeTitle}:</span>{' '}
                  {t.register.staffNoticeBody}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

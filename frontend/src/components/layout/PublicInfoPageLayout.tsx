import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Info } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { LegalPageDictionary } from '../../i18n/legalInfoEn';
import { ProjectHeader } from './ProjectHeader';

interface PublicInfoPageLayoutProps {
  icon: ReactNode;
  content: LegalPageDictionary;
}

export function PublicInfoPageLayout({ icon, content }: PublicInfoPageLayoutProps) {
  const { t } = useLanguage();
  const legal = t.legalInfo;

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [content.pageTitle]);

  return (
    <div className="min-h-screen bg-[#F5F3FF] text-[#0B1026] dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      <ProjectHeader />

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-800 shadow-sm transition hover:border-violet-400 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-violet-300/35 dark:bg-[#171B3D] dark:text-violet-200 dark:hover:bg-violet-500/10"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Link>
        </div>
        {/* Title & Prototype Scope Notice */}
        <section className="rounded-3xl border border-indigo-200/80 bg-white/95 p-6 shadow-[0_20px_60px_rgba(30,41,99,0.10)] sm:p-8 dark:border-violet-300/25 dark:bg-[#141939]/90 dark:shadow-black/25">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-100 to-violet-100 text-violet-700 dark:from-sky-500/15 dark:to-violet-500/20 dark:text-violet-200">
              {icon}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-700 dark:text-violet-300">
                  {t.portalHeroes.districtBadge}
                </p>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-300/30 dark:bg-violet-500/10 dark:text-violet-200">
                  {content.lastUpdated}
                </span>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                {content.pageTitle}
              </h1>
              <p className="max-w-3xl text-sm leading-relaxed text-slate-600 sm:text-base dark:text-[#D8DCEB]/90">
                {content.pageSubtitle}
              </p>
            </div>
          </div>

          <div
            role="note"
            className="mt-5 flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 p-3.5 text-xs leading-relaxed text-indigo-950 dark:border-sky-400/25 dark:from-sky-950/25 dark:to-violet-950/25 dark:text-indigo-100 sm:text-sm"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden="true" />
            <p>{content.prototypeNotice}</p>
          </div>
        </section>

        {/* Structured Informational Sections */}
        <div className="space-y-4">
          {content.sections.map((section) => (
            <section
              key={section.id}
              aria-labelledby={section.id}
              className="rounded-2xl border border-indigo-200/80 bg-white/95 p-5 shadow-sm transition-shadow hover:shadow-md sm:p-6 dark:border-violet-400/25 dark:bg-[#171B3D]/85"
            >
              <h2
                id={section.id}
                className="text-base font-bold text-[#0B1026] sm:text-lg dark:text-violet-200"
              >
                {section.title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-[#E2E8F0]">
                {section.body}
              </p>
            </section>
          ))}
        </div>

        {/* Cross-Navigation Footer Bar */}
        <nav
          aria-label={legal.quickLinksHeading}
          className="rounded-3xl border border-indigo-200/80 bg-white/95 p-6 shadow-sm dark:border-violet-300/25 dark:bg-[#141939]/90"
        >
          <h2 className="text-sm font-bold uppercase tracking-wider text-indigo-700 dark:text-violet-200">
            {legal.quickLinksHeading}
          </h2>
          <div className="mt-3.5 flex flex-wrap gap-2.5">
            <Link
              to="/privacy-policy"
              className="rounded-xl border border-indigo-200 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-white/10"
            >
              {legal.privacyLinkLabel}
            </Link>
            <Link
              to="/terms-of-use"
              className="rounded-xl border border-indigo-200 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-white/10"
            >
              {legal.termsLinkLabel}
            </Link>
            <Link
              to="/accessibility"
              className="rounded-xl border border-indigo-200 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-white/10"
            >
              {legal.accessibilityLinkLabel}
            </Link>
            <Link
              to="/help"
              className="rounded-xl border border-indigo-200 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-white/10"
            >
              {legal.navHelpLink}
            </Link>
            <Link
              to="/grievance-help"
              className="rounded-xl border border-indigo-200 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-violet-400/30 dark:text-violet-200 dark:hover:bg-white/10"
            >
              {legal.navGrievanceHelpLink}
            </Link>
          </div>
        </nav>
      </main>
    </div>
  );
}

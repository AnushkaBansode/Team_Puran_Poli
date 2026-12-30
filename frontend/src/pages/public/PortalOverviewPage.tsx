import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Bot, Eye, Landmark } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { ProjectHeader } from '../../components/layout/ProjectHeader';

export function PortalOverviewPage() {
  const { t } = useLanguage();
  const footer = t.footer;
  const sections = [
    {
      title: footer.aboutLinks.howItWorks,
      body: footer.topicBodies.howItWorks,
      icon: <Landmark className="h-5 w-5" aria-hidden="true" />,
    },
    {
      title: footer.aboutLinks.aiManagement,
      body: footer.topicBodies.aiManagement,
      icon: <Bot className="h-5 w-5" aria-hidden="true" />,
    },
    {
      title: footer.aboutLinks.humanOversight,
      body: footer.topicBodies.humanOversight,
      icon: <Eye className="h-5 w-5" aria-hidden="true" />,
    },
  ];

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  return (
    <div className="min-h-screen bg-[#F5F3FF] text-[#0B1026] dark:bg-[#0B1026] dark:text-[#F5F3FF]">
      <ProjectHeader />
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-800 shadow-sm transition hover:border-violet-400 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:border-violet-300/35 dark:bg-[#171B3D] dark:text-violet-200 dark:hover:bg-violet-500/10"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Link>

        <section className="overflow-hidden rounded-3xl border border-indigo-200/80 bg-white/95 shadow-[0_20px_60px_rgba(30,41,99,0.10)] dark:border-violet-300/25 dark:bg-[#141939]/90 dark:shadow-black/25">
          <div className="h-1.5 bg-gradient-to-r from-sky-400 via-indigo-500 to-violet-500" />
          <div className="p-6 sm:p-9">
            <div className="flex items-start gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-sky-100 to-violet-100 text-violet-700 dark:from-sky-500/15 dark:to-violet-500/20 dark:text-violet-200">
                <Landmark className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-700 dark:text-violet-300">
                  {t.portalHeroes.districtBadge}
                </p>
                <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
                  {footer.contact.portalOverview}
                </h1>
                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600 sm:text-base dark:text-[#D8DCEB]/90">
                  {footer.topicBodies.portalOverviewSummary}
                </p>
              </div>
            </div>

            <div className="mt-7 grid gap-4 md:grid-cols-3">
              {sections.map((section) => (
                <article
                  key={section.title}
                  className="rounded-2xl border border-indigo-200/80 bg-gradient-to-b from-white to-indigo-50/60 p-5 shadow-sm dark:border-violet-400/25 dark:from-[#171B3D] dark:to-[#141939]"
                >
                  <div className="mb-3 grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-sky-100 to-violet-100 text-violet-700 dark:from-sky-500/15 dark:to-violet-500/20 dark:text-violet-200">
                    {section.icon}
                  </div>
                  <h2 className="text-sm font-bold leading-snug text-[#0B1026] dark:text-white">
                    {section.title}
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-[#D8DCEB]/85">
                    {section.body}
                  </p>
                </article>
              ))}
            </div>

            <Link
              to="/citizen/register-grievance"
              className="mt-7 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-600 px-5 py-3 text-sm font-bold text-white shadow-md shadow-indigo-900/15 transition hover:-translate-y-0.5 hover:brightness-110"
            >
              {footer.importantLinks.registration}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}

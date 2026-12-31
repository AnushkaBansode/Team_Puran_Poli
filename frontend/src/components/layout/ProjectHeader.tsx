import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, Globe, MapPin, Moon, Sun } from 'lucide-react';
import { LANGUAGE_OPTIONS, useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import type { SupportedLanguage } from '../../types/grievance';
import { MastermindBrandLockup } from '../common/BrandLogo';

interface ProjectHeaderProps {
  backTo?: string;
}

export function ProjectHeader({ backTo }: ProjectHeaderProps) {
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="relative z-40 border-b border-violet-200/80 bg-white/95 shadow-[0_6px_16px_-6px_rgba(0,0,0,0.3)] backdrop-blur-md dark:border-violet-300/20 dark:bg-[#0B1026]/95 dark:shadow-[0_6px_18px_-6px_rgba(0,0,0,0.5)]">
      <div className="mx-auto flex min-h-[76px] max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-0">
        <div className="flex min-w-0 items-center gap-4">
          <Link to="/" aria-label={t.nav.home} className="shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
            <MastermindBrandLockup brandName={t.brand.name} size="md" />
          </Link>
          <span className="hidden border-l border-slate-300 pl-4 text-xs font-semibold tracking-wide text-slate-600 xl:inline dark:border-white/20 dark:text-slate-300">
            {t.brand.subtitle}
          </span>
          {backTo && (
            <Link to={backTo} className="hidden items-center gap-1.5 rounded-lg border border-violet-200 px-3 py-2 text-xs font-bold text-violet-700 transition hover:border-violet-400 hover:bg-violet-50 sm:inline-flex dark:border-violet-300/25 dark:text-violet-200 dark:hover:bg-white/5">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </Link>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <span className="inline-flex min-h-10 items-center gap-2 rounded-full border-2 border-violet-400/70 bg-gradient-to-r from-violet-50 to-indigo-50 px-3.5 text-xs font-bold text-[#172554] shadow-sm sm:min-h-11 sm:px-5 sm:text-sm dark:border-violet-400/60 dark:bg-indigo-500/15 dark:bg-none dark:text-[#E8EAFE]">
            <MapPin className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" aria-hidden="true" />
            <span className="whitespace-nowrap">{t.portalHeroes.districtBadge}</span>
          </span>
          <div className="relative inline-flex h-10 items-center rounded-xl border-2 border-violet-300 bg-white px-2.5 shadow-sm sm:h-11 sm:px-3 dark:border-violet-400/50 dark:bg-[#171B3D]">
            <Globe className="mr-2 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" aria-hidden="true" />
            <label htmlFor="project-header-language" className="sr-only">{t.nav.languageLabel}</label>
            <select id="project-header-language" aria-label={t.nav.languageLabel} value={language} onChange={(event) => setLanguage(event.target.value as SupportedLanguage)} className="max-w-[5.5rem] appearance-none bg-transparent pr-5 text-xs font-bold text-[#0B1026] outline-none sm:max-w-none sm:text-sm dark:text-white">
              {LANGUAGE_OPTIONS.map((option) => <option key={option.code} value={option.code}>{option.nativeLabel}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 h-4 w-4 text-violet-600 dark:text-violet-300" aria-hidden="true" />
          </div>
          <button type="button" onClick={toggleTheme} aria-label={theme === 'dark' ? t.nav.themeToLight : t.nav.themeToDark} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border-2 border-violet-300 bg-gradient-to-br from-white to-violet-50 text-violet-700 shadow-sm transition hover:border-violet-500 dark:border-violet-400/60 dark:bg-[#171B3D] dark:bg-none dark:text-sky-300 sm:h-11 sm:w-11">
            {theme === 'dark' ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
}

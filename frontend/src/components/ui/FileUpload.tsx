import { Paperclip, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';

/**
 * Honest attachment control: backend does not expose document/image upload storage yet.
 * Never simulates fake uploads or generates fictional attachment URLs.
 */
export function FileUpload() {
  const { t } = useLanguage();

  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8F7F4] p-4 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-200">
            <Paperclip className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
              {t.citizenPortal.attachmentTitle}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {t.citizenPortal.attachmentUnavailable}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled
          aria-disabled="true"
          title={t.citizenPortal.attachmentSelectHint}
          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
        >
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t.citizenPortal.attachmentSelectHint}</span>
        </button>
      </div>
    </div>
  );
}

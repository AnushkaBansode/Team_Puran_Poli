import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Loader2 } from 'lucide-react';
import type { AnalyticsCopy } from '../../i18n/analyticsCopy';
import type { AnalyticsExportSection } from '../../types/analytics';

interface AnalyticsExportMenuProps {
  copy: AnalyticsCopy;
  disabled?: boolean;
  exporting?: boolean;
  onExport: (section: AnalyticsExportSection | 'all') => void;
}

const SECTION_ORDER: AnalyticsExportSection[] = [
  'summary',
  'departments',
  'statuses',
  'talukas',
  'localities',
  'categories',
  'monthly_trends',
  'sla_performance',
];

export function AnalyticsExportMenu({
  copy,
  disabled = false,
  exporting = false,
  onExport,
}: AnalyticsExportMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (evt: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(evt.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleSelect = (section: AnalyticsExportSection | 'all') => {
    setOpen(false);
    onExport(section);
  };

  return (
    <div ref={menuRef} className="sm:relative">
      <button
        type="button"
        disabled={disabled || exporting}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#171B3D] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#232957] disabled:cursor-not-allowed disabled:opacity-55 lg:h-9 dark:bg-teal-500 dark:text-[#0B1026] dark:hover:bg-teal-400"
      >
        {exporting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{exporting ? copy.exportingBtn : copy.exportBtn}</span>
        <ChevronDown className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-1.5 w-64 max-w-full rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg sm:left-auto sm:right-0 sm:max-w-[calc(100vw-2rem)] dark:border-slate-700 dark:bg-[#111735]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => handleSelect('all')}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-indigo-800 hover:bg-indigo-50 dark:text-indigo-200 dark:hover:bg-indigo-500/15"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.exportAllOption}</span>
          </button>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          {SECTION_ORDER.map((section) => (
            <button
              key={section}
              type="button"
              role="menuitem"
              onClick={() => handleSelect(section)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/80"
            >
              <span>{copy.exportSections[section]}</span>
              <span className="font-mono text-[10px] text-slate-400">.csv</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

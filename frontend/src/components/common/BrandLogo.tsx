export interface MastermindLogoProps {
  className?: string;
}

/** The official MasterMind AI logo supplied for this project. */
export function MastermindLogo({ className = 'h-10 w-10' }: MastermindLogoProps) {
  return (
    <img
      src="/mastermind-logo.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`mm-brand-emblem object-contain ${className}`}
    />
  );
}

export interface MastermindWordmarkProps {
  brandName?: string;
  surface?: 'adaptive' | 'dark';
  className?: string;
}

export function MastermindWordmark({
  brandName = 'MasterMind AI',
  surface = 'adaptive',
  className = '',
}: MastermindWordmarkProps) {
  return (
    <span className={`mm-wordmark ${className}`} data-surface={surface}>
      {brandName === 'MasterMind AI' ? (
        <>
          <span className="mm-brand-word">MasterMind</span>{' '}
          <span className="mm-brand-ai">AI</span>
        </>
      ) : brandName}
    </span>
  );
}

export interface MastermindBrandLockupProps {
  brandName?: string;
  subtitle?: string;
  size?: 'xs' | 'sm' | 'md' | 'hero';
  surface?: 'adaptive' | 'dark';
  showSubtitle?: boolean;
  hideText?: boolean;
  className?: string;
}

const SIZE_STYLES = {
  xs: {
    gap: 'gap-2.5',
    logo: 'h-8 w-8 shrink-0',
    title: 'text-base font-extrabold tracking-[0.01em] leading-none',
    subtitle: 'mt-0.5 text-[10px] font-medium leading-snug',
  },
  sm: {
    gap: 'gap-3',
    logo: 'h-10 w-10 shrink-0',
    title: 'text-lg font-extrabold tracking-[0.01em] leading-none',
    subtitle: 'mt-1 text-[11px] font-medium leading-snug',
  },
  md: {
    gap: 'gap-3.5',
    logo: 'h-11 w-11 sm:h-12 sm:w-12 shrink-0',
    title: 'text-xl sm:text-[1.45rem] font-black tracking-[0.012em] leading-none',
    subtitle: 'mt-1 text-[11px] sm:text-xs font-medium tracking-wide leading-snug',
  },
  hero: {
    gap: 'gap-3.5 sm:gap-5',
    logo: 'h-12 w-12 sm:h-16 sm:w-16 lg:h-[4.5rem] lg:w-[4.5rem] shrink-0 drop-shadow-[0_6px_24px_rgba(56,189,248,0.4)]',
    title:
      'text-[1.95rem] sm:text-5xl lg:text-[3.75rem] xl:text-[4.25rem] font-black tracking-[-0.015em] leading-[1.06] drop-shadow-[0_6px_28px_rgba(56,189,248,0.38)]',
    subtitle: 'mt-1.5 text-xs sm:text-sm font-semibold tracking-wide leading-snug',
  },
} as const;

export function MastermindBrandLockup({
  brandName = 'MasterMind AI',
  subtitle,
  size = 'md',
  surface = 'adaptive',
  showSubtitle = false,
  hideText = false,
  className = '',
}: MastermindBrandLockupProps) {
  const styles = SIZE_STYLES[size];
  const subtitleClass =
    surface === 'dark'
      ? 'text-[#CBD5E1]/90'
      : 'text-slate-600 dark:text-[#D8DCEB]/85';
  const titleWrapClass = size === 'hero' ? '' : 'truncate';

  return (
    <div
      className={`mm-brand-lockup inline-flex items-center ${styles.gap} ${className}`}
      data-size={size}
      data-surface={surface}
    >
      <MastermindLogo className={styles.logo} />
      {!hideText && (
        <div className="min-w-0">
          <MastermindWordmark
            brandName={brandName}
            surface={surface === 'dark' || size === 'hero' ? 'dark' : surface}
            className={`block ${titleWrapClass} font-['Plus_Jakarta_Sans','Noto_Sans_Devanagari',Inter,sans-serif] ${styles.title}`}
          />
          {showSubtitle && subtitle && (
            <p className={`truncate ${styles.subtitle} ${subtitleClass}`}>{subtitle}</p>
          )}
        </div>
      )}
    </div>
  );
}

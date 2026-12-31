import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BellRing,
  Briefcase,
  Building2,
  ChevronDown,
  CheckCircle2,
  ClipboardList,
  Clock,
  FilePlus2,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Repeat,
  Scale,
  SearchCheck,
  Shield,
  ShieldAlert,
  Sliders,
  Sparkles,
  Sun,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import {
  canRoleAccessPortal,
  getBackendAuthMode,
  getCitizenSessionDisplay,
  getExplicitStaffSession,
  hasActiveCitizenSession,
  isDemoPreviewEnabled,
  logoutAllSessions,
  restoreStaffSessionFromBackend,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
  type StoredStaffSession,
} from '../../services/apiClient';
import type { ActorType, BackendAuthMode, PortalId, StaffRole, SupportedLanguage } from '../../types/grievance';
import { StaffLoginModal } from '../auth/StaffLoginModal';
import { CelestialSkyOverlay } from '../common/CelestialDecor';
import { MastermindBrandLockup } from '../common/BrandLogo';
import { NotificationCenter } from '../ui/NotificationCenter';
import { PortalErrorBoundary } from '../ui/PortalErrorBoundary';

interface NavEntry {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

interface DashboardLayoutProps {
  portal: PortalId;
  devPreview?: boolean;
  children?: ReactNode;
}

const PORTAL_HOME: Record<PortalId, string> = {
  citizen: '/citizen/dashboard',
  officer: '/officer/dashboard',
  department: '/department/dashboard',
  'human-review': '/human-review/dashboard',
  admin: '/admin/dashboard',
};

const PORTAL_DEFAULT_ROLE: Record<PortalId, ActorType> = {
  citizen: 'CITIZEN',
  officer: 'OFFICER',
  department: 'SUPERVISOR',
  'human-review': 'HUMAN_REVIEWER',
  admin: 'SUPERVISOR',
};

export function DashboardLayout({ portal, devPreview = false, children }: DashboardLayoutProps) {
  const isDevPreview = devPreview && import.meta.env.DEV && !import.meta.env.PROD;
  const usesCivicShell =
    portal === 'citizen' ||
    portal === 'officer' ||
    portal === 'department' ||
    portal === 'human-review' ||
    portal === 'admin';
  const routePrefix = isDevPreview ? '/dev-preview' : '';
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [portalMenuOpen, setPortalMenuOpen] = useState(false);
  const portalMenuRef = useRef<HTMLDivElement>(null);
  const [authMode, setAuthMode] = useState<BackendAuthMode>('unknown');
  const [staffSession, setStaffSession] = useState<StoredStaffSession | null>(() =>
    getExplicitStaffSession()
  );
  const [citizenAuthed, setCitizenAuthed] = useState<boolean>(() => hasActiveCitizenSession());
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginRole, setLoginRole] = useState<StaffRole>('OFFICER');

  useEffect(() => {
    setMobileOpen(false);
    setPortalMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!portalMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !portalMenuRef.current?.contains(event.target)) {
        setPortalMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPortalMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [portalMenuOpen]);

  const handlePortalThemeToggle = () => {
    toggleTheme();
  };

  useEffect(() => {
    let active = true;
    void getBackendAuthMode().then((mode) => {
      if (active) setAuthMode(mode);
    });
    if (!isDevPreview && portal !== 'citizen' && getExplicitStaffSession()) {
      void restoreStaffSessionFromBackend();
    }

    const onAuthRequired = (event: Event) => {
      if (isDevPreview) return;
      const detail = (event as CustomEvent<{ role?: StaffRole }>).detail;
      if (detail?.role) setLoginRole(detail.role);
      setLoginOpen(true);
    };
    const onAuthChanged = () => {
      setStaffSession(getExplicitStaffSession());
      setCitizenAuthed(hasActiveCitizenSession());
    };

    window.addEventListener(STAFF_AUTH_REQUIRED_EVENT, onAuthRequired);
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      active = false;
      window.removeEventListener(STAFF_AUTH_REQUIRED_EVENT, onAuthRequired);
      window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, []);

  const handleSignOut = () => {
    logoutAllSessions();
    navigate('/', { replace: true });
  };

  const portalMeta = useMemo(() => {
    switch (portal) {
      case 'citizen':
        return t.portals.citizen;
      case 'officer':
        return t.portals.officer;
      case 'department':
        return t.portals.department;
      case 'human-review':
        return t.portals.humanReview;
      case 'admin':
        return t.portals.admin;
    }
  }, [portal, t]);

  const navItems: NavEntry[] = useMemo(() => {
    switch (portal) {
      case 'citizen':
        return [
          {
            to: `${routePrefix}/citizen/dashboard`,
            label: t.portals.citizen.nav.dashboard,
            icon: <LayoutDashboard className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/citizen/register-grievance`,
            label: t.portals.citizen.nav.register,
            icon: <FilePlus2 className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/citizen/track-grievance`,
            label: t.portals.citizen.nav.track,
            icon: <SearchCheck className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/citizen/grievance-history`,
            label: t.portals.citizen.nav.history,
            icon: <History className="h-4 w-4" />,
          },
        ];
      case 'officer':
        return [
          {
            to: `${routePrefix}/officer/dashboard`,
            label: t.portals.officer.nav.dashboard,
            icon: <LayoutDashboard className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/officer/assigned-grievances`,
            label: t.portals.officer.nav.assigned,
            icon: <ClipboardList className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/officer/assigned-grievances?view=pending`,
            label: t.portals.officer.nav.pending,
            icon: <Clock className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/officer/assigned-grievances?view=in_progress`,
            label: t.portals.officer.nav.inProgress,
            icon: <Briefcase className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/officer/assigned-grievances?view=resolved`,
            label: t.portals.officer.nav.resolved,
            icon: <CheckCircle2 className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/officer/assigned-grievances?view=escalations`,
            label: t.portals.officer.nav.escalations,
            icon: <AlertTriangle className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/officer/civic-alerts`,
            label: language === 'mr' ? 'नागरी सूचना' : language === 'hi' ? 'नागरिक सूचनाएं' : 'Civic Alerts',
            icon: <BellRing className="h-4 w-4" />,
            end: true,
          },
        ];
      case 'department':
        return [
          {
            to: `${routePrefix}/department/dashboard`,
            label: t.portals.department.nav.dashboard,
            icon: <LayoutDashboard className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/department/dashboard?view=grievances`,
            label: t.portals.department.nav.grievances,
            icon: <ClipboardList className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/officer-performance`,
            label: t.portals.department.nav.performance,
            icon: <Users className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/dashboard?view=assign`,
            label: t.portals.department.nav.assign,
            icon: <UserCheck className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/dashboard?view=sla`,
            label: t.portals.department.nav.sla,
            icon: <Clock className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/dashboard?view=escalations`,
            label: t.portals.department.nav.escalations,
            icon: <AlertTriangle className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/department-analytics`,
            label: t.portals.department.nav.analytics,
            icon: <BarChart3 className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/department/recurring-hotspots`,
            label: language === 'mr' ? 'वारंवार होणारे हॉटस्पॉट' : language === 'hi' ? 'पुनरावृत्ति हॉटस्पॉट' : 'Recurring Hotspots',
            icon: <Repeat className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/department/civic-alerts`,
            label: language === 'mr' ? 'नागरी सूचना' : language === 'hi' ? 'नागरिक सूचनाएं' : 'Civic Alerts',
            icon: <BellRing className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/department/dashboard?view=audit`,
            label: t.portals.department.nav.audit,
            icon: <Scale className="h-4 w-4" />,
          },
        ];
      case 'human-review':
        return [
          {
            to: `${routePrefix}/human-review/dashboard`,
            label: t.portals.humanReview.nav.dashboard,
            icon: <UserCheck className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/human-review/dashboard?view=pending`,
            label: t.portals.humanReview.nav.pending,
            icon: <Clock className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/human-review/dashboard?view=history`,
            label: t.portals.humanReview.nav.history,
            icon: <Scale className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/human-review/sensitive-cases`,
            label: t.portals.humanReview.nav.sensitive,
            icon: <ShieldAlert className="h-4 w-4" />,
            end: true,
          },
        ];
      case 'admin':
        return [
          {
            to: `${routePrefix}/admin/dashboard`,
            label: t.portals.admin.nav.dashboard,
            icon: <LayoutDashboard className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/dashboard?view=grievances`,
            label: t.portals.admin.nav.grievances,
            icon: <ClipboardList className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/admin/departments`,
            label: t.portals.admin.nav.departments,
            icon: <Building2 className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/staff`,
            label: t.portals.admin.nav.staff,
            icon: <UserCog className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/policies`,
            label: language === 'mr' ? 'थेट धोरण व फॉर्म' : language === 'hi' ? 'लाइव नीति एवं फ़ॉर्म' : 'Live Policy & Schema',
            icon: <Sliders className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/dashboard?view=assign`,
            label: t.portals.admin.nav.assign,
            icon: <UserCheck className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/admin/escalations`,
            label: t.portals.admin.nav.sla,
            icon: <Clock className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/escalations?view=alerts`,
            label: t.portals.admin.nav.escalations,
            icon: <AlertTriangle className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/admin/analytics`,
            label: t.portals.admin.nav.analytics,
            icon: <BarChart3 className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/analytics?view=reports`,
            label: t.portals.admin.nav.reports,
            icon: <Activity className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/admin/recurring-hotspots`,
            label: language === 'mr' ? 'वारंवार होणारे हॉटस्पॉट' : language === 'hi' ? 'पुनरावृत्ति हॉटस्पॉट' : 'Recurring Hotspots',
            icon: <Repeat className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/civic-alerts`,
            label: language === 'mr' ? 'नागरी सूचना' : language === 'hi' ? 'नागरिक सूचनाएं' : 'Civic Alerts',
            icon: <BellRing className="h-4 w-4" />,
            end: true,
          },
          {
            to: `${routePrefix}/admin/staff?view=users`,
            label: t.portals.admin.nav.users,
            icon: <Users className="h-4 w-4" />,
          },
          {
            to: `${routePrefix}/admin/audit-logs`,
            label: t.portals.admin.nav.auditLogs,
            icon: <Scale className="h-4 w-4" />,
            end: true,
          },
        ];
    }
  }, [language, portal, routePrefix, t]);

  const allSwitchItems: Array<{ id: PortalId; label: string; to: string; icon: ReactNode }> = [
    { id: 'citizen', label: t.portals.citizen.shortName, to: `${routePrefix}${PORTAL_HOME.citizen}`, icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'officer', label: t.portals.officer.shortName, to: `${routePrefix}${PORTAL_HOME.officer}`, icon: <Briefcase className="h-3.5 w-3.5" /> },
    { id: 'department', label: t.portals.department.shortName, to: `${routePrefix}${PORTAL_HOME.department}`, icon: <Building2 className="h-3.5 w-3.5" /> },
    { id: 'human-review', label: t.portals.humanReview.shortName, to: `${routePrefix}${PORTAL_HOME['human-review']}`, icon: <UserCheck className="h-3.5 w-3.5" /> },
    { id: 'admin', label: t.portals.admin.shortName, to: `${routePrefix}${PORTAL_HOME.admin}`, icon: <Shield className="h-3.5 w-3.5" /> },
  ];
  const portalSwitchItems = isDevPreview
    ? allSwitchItems.filter((item) => item.id !== 'citizen')
    : allSwitchItems.filter((item) => canRoleAccessPortal(staffSession, item.id, citizenAuthed));

  const effectiveNotifRole: ActorType = isDevPreview
    ? PORTAL_DEFAULT_ROLE[portal]
    : staffSession?.role ?? (portal === 'citizen' ? 'CITIZEN' : PORTAL_DEFAULT_ROLE[portal]);

  const backendOnline = authMode === 'development' || authMode === 'production';

  const sidebarContent = (isDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between gap-4 p-3">
      <div className="space-y-4">
        {/* Brand mark */}
        <div className="flex items-center justify-between gap-2 px-1">
          <Link to="/" className="flex items-center min-w-0">
            <MastermindBrandLockup
              brandName={t.brand.name}
              subtitle={portalMeta.shortName}
              size="xs"
              showSubtitle={portal !== 'admin' && portal !== 'officer' && portal !== 'citizen'}
              hideText={collapsed && !isDrawer}
            />
          </Link>
          {isDrawer ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label={t.ui.closeBtn}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-indigo-50 dark:text-[#D8DCEB] dark:hover:bg-violet-500/15"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        <div aria-hidden="true" className="mx-1 border-t border-indigo-200/80 dark:border-violet-300/25" />

        {/* Active portal navigation */}
        <nav aria-label={portalMeta.name} className="space-y-1">
          {navItems.map((item) => {
            if (
              portal === 'officer' ||
              portal === 'department' ||
              portal === 'human-review' ||
              portal === 'admin'
            ) {
              const currentFull = `${location.pathname}${location.search}`;
              const isExactMatch = item.to.includes('?')
                ? currentFull === item.to
                : location.pathname === item.to && !location.search;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={isExactMatch ? 'page' : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                    isExactMatch
                      ? 'bg-gradient-to-r from-sky-500 to-violet-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-[#0F172A] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  {(!collapsed || isDrawer) && <span className="truncate">{item.label}</span>}
                </Link>
              );
            }
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                    isActive
                      ? usesCivicShell
                        ? 'bg-gradient-to-r from-sky-500 to-violet-600 text-white shadow-xs'
                        : 'border border-indigo-300 bg-indigo-600 text-white shadow-sm dark:border-violet-300/40 dark:bg-gradient-to-r dark:from-[#818CF8]/30 dark:to-[#A78BFA]/25 dark:text-[#F5F3FF]'
                      : usesCivicShell
                        ? 'text-slate-700 hover:bg-slate-100 hover:text-[#0F172A] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                        : 'text-slate-700 hover:bg-indigo-50/90 dark:text-[#D8DCEB]/85 dark:hover:bg-violet-500/15 dark:hover:text-[#F5F3FF]'
                  }`
                }
              >
                <span className="shrink-0">{item.icon}</span>
                {(!collapsed || isDrawer) && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>

      </div>

      {/* Sidebar footer: technical status (non-civic staff only) + compact session controls */}
      <div
        className={`space-y-2 border-t pt-3 ${
          usesCivicShell
            ? 'border-slate-200 dark:border-slate-800'
            : 'border-indigo-200/70 dark:border-violet-400/20'
        }`}
      >
        {!usesCivicShell && (!collapsed || isDrawer) && (
          <div className="midnights-subcard rounded-xl px-3 py-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0B1026] dark:text-[#F5F3FF]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    backendOnline
                      ? 'bg-indigo-500'
                      : isDemoPreviewEnabled()
                        ? 'bg-violet-400'
                        : 'bg-rose-500'
                  }`}
                />
                {backendOnline ? t.shell.backendConnected : t.shell.backendPreview}
              </span>
              {authMode !== 'unknown' && (
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-indigo-800 dark:bg-violet-500/20 dark:text-violet-200">
                  {authMode}
                </span>
              )}
            </div>
            <p className="mt-1 text-[10px] text-slate-500 dark:text-[#D8DCEB]/65">
              {t.shell.roleScopeNote}
            </p>
          </div>
        )}

        {(!collapsed || isDrawer) && (
          <div className="space-y-1.5">
            {isDevPreview ? (
              <div className="rounded-xl border border-violet-300/70 bg-violet-50 px-3 py-2 text-[11px] text-violet-900 dark:border-violet-400/35 dark:bg-violet-500/15 dark:text-violet-100">
                <p className="font-bold uppercase tracking-wider">DEV VISUAL PREVIEW</p>
                <p className="mt-0.5 text-[10px] opacity-85">
                  Local-only UI inspection using sample preview data. Production auth remains enforced.
                </p>
                <Link
                  to="/"
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-white px-2.5 py-1 text-[10px] font-semibold text-violet-900 hover:bg-violet-100 dark:border-violet-400/40 dark:bg-violet-950/50 dark:text-violet-100"
                >
                  Exit Preview
                </Link>
              </div>
            ) : staffSession ? (
              <div
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] ${
                  usesCivicShell
                    ? 'border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    : 'midnights-subcard'
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-violet-700 dark:text-violet-300">
                    {t.auth.signedInBadgePrefix} {staffSession.actorId}
                  </p>
                  <p className="truncate text-[10px] text-slate-600 dark:text-slate-300">
                    {staffSession.actorId.toLowerCase().startsWith('collector_')
                      ? 'Collector'
                      : t.auth.roleLabels[staffSession.role]}
                    {staffSession.departmentId ? ` · ${staffSession.departmentId}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  aria-label={t.auth.signOutBtn}
                  className={`rounded-lg border p-1.5 transition ${
                    usesCivicShell
                      ? 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-rose-300/35 dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-rose-300/55 dark:hover:bg-[#3A1B30]'
                      : 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-[#6F4B62] dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-[#95677F] dark:hover:bg-[#3A1B30]'
                  }`}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : citizenAuthed ? (
              <div
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] ${
                  usesCivicShell
                    ? 'border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    : 'midnights-subcard'
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-violet-700 dark:text-violet-300">
                    {t.auth.citizenSessionBadge}
                  </p>
                  <p className="truncate font-mono text-[10px] text-slate-600 dark:text-slate-300">
                    {getCitizenSessionDisplay() ?? 'Citizen'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  aria-label={t.auth.signOutBtn}
                  className={`rounded-lg border p-1.5 transition ${
                    usesCivicShell
                      ? 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-rose-300/35 dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-rose-300/55 dark:hover:bg-[#3A1B30]'
                      : 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-[#6F4B62] dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-[#95677F] dark:hover:bg-[#3A1B30]'
                  }`}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Link
                to="/"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-white/90 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 dark:border-violet-400/35 dark:bg-[#171B3D] dark:text-violet-200 dark:hover:bg-violet-500/20"
              >
                <Lock className="h-3.5 w-3.5" />
                {t.landing.loginBtn}
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={`relative min-h-screen overflow-x-clip ${
        usesCivicShell
          ? 'civic-portal bg-[#F8F7F4] text-[#0F172A] dark:bg-[#0B1324] dark:text-slate-100'
          : 'bg-[#F5F3FF] text-[#0B1026] dark:bg-[#0B1026] dark:text-[#F5F3FF]'
      }`}
    >
      {!usesCivicShell && <CelestialSkyOverlay />}

      <div className="relative z-10 flex h-screen overflow-hidden">
        {/* Desktop Persistent Sidebar */}
        <aside
          className={`hidden lg:flex lg:shrink-0 lg:flex-col border-r transition-all duration-200 ${
            usesCivicShell
              ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F172A]'
              : 'border-indigo-200/75 bg-white/80 backdrop-blur-md dark:border-violet-400/20 dark:bg-[#0E132E]/88'
          } ${collapsed ? 'lg:w-20' : 'lg:w-68'}`}
        >
          <div className="h-screen overflow-y-auto midnights-scroll">
            {sidebarContent(false)}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMobileOpen(false)}
            />
            <aside
              className={`relative z-10 h-full w-72 max-w-[85vw] overflow-y-auto border-r ${
                usesCivicShell
                  ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F172A]'
                  : 'border-indigo-200 bg-white dark:border-violet-400/30 dark:bg-[#0E132E]'
              }`}
            >
              {sidebarContent(true)}
            </aside>
          </div>
        )}

        {/* Workspace Column */}
        <div className="flex h-screen min-h-0 min-w-0 flex-1 flex-col overflow-y-auto midnights-scroll">
          {/* Top Header */}
          <header
            className={`sticky top-0 z-30 border-b px-4 py-3 sm:px-6 ${
              usesCivicShell
                ? 'border-slate-200 bg-white/95 backdrop-blur-xs dark:border-slate-800 dark:bg-[#0F172A]/95'
                : 'border-indigo-200/75 bg-white/82 backdrop-blur-md dark:border-violet-400/20 dark:bg-[#0B1026]/85'
            }`}
          >
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => !c)}
                  aria-label={collapsed ? t.shell.expandSidebar : t.shell.collapseSidebar}
                  title={collapsed ? t.shell.expandSidebar : t.shell.collapseSidebar}
                  className={`hidden rounded-xl border p-2 lg:inline-flex ${
                    usesCivicShell
                      ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      : 'border-indigo-200 bg-white/85 text-slate-600 hover:bg-indigo-50 dark:border-violet-400/25 dark:bg-[#171B3D]/90 dark:text-[#D8DCEB] dark:hover:bg-violet-500/15'
                  }`}
                >
                  {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label={t.shell.openMenu}
                  className={`rounded-xl border p-2 lg:hidden ${
                    usesCivicShell
                      ? 'border-slate-200 bg-white text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                      : 'border-indigo-200 bg-white text-[#0B1026] dark:border-violet-400/25 dark:bg-[#171B3D] dark:text-[#F5F3FF]'
                  }`}
                >
                  <Menu className="h-4 w-4" />
                </button>
                <div className="min-w-0">
                  <p
                    className={`truncate text-sm font-bold ${
                      usesCivicShell ? 'text-[#0F172A] dark:text-white' : 'text-[#0B1026] dark:text-[#F5F3FF]'
                    }`}
                  >
                    {portalMeta.name}
                  </p>
                  {portal !== 'admin' && portal !== 'officer' && portal !== 'citizen' && (
                    <p
                      className={`hidden truncate text-[11px] sm:block ${
                        usesCivicShell ? 'text-slate-500 dark:text-slate-400' : 'text-slate-600 dark:text-[#D8DCEB]/75'
                      }`}
                    >
                      {portalMeta.subtitle}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Fast portal switcher, kept in the fixed header for long sidebars. */}
                {(isDevPreview || portalSwitchItems.length > 1) && (
                  <div className="relative" ref={portalMenuRef}>
                    <button
                      type="button"
                      id="header-portal-switcher"
                      aria-label={t.shell.portalSwitcher}
                      aria-haspopup="listbox"
                      aria-expanded={portalMenuOpen}
                      onClick={() => setPortalMenuOpen((open) => !open)}
                      className={`inline-flex max-w-40 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition sm:max-w-52 ${
                        usesCivicShell
                          ? 'border-slate-200 bg-white text-[#0F172A] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
                          : 'border-indigo-200 bg-white/85 text-[#0B1026] hover:bg-indigo-50 dark:border-violet-400/25 dark:bg-[#171B3D]/90 dark:text-[#F5F3FF] dark:hover:bg-violet-500/15'
                      }`}
                    >
                      <span className="truncate">{portalSwitchItems.find((item) => item.id === portal)?.label}</span>
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${portalMenuOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {portalMenuOpen && (
                      <div
                        role="listbox"
                        aria-labelledby="header-portal-switcher"
                        className={`absolute right-0 top-full z-50 mt-2 max-h-[min(60vh,22rem)] min-w-48 overflow-y-auto rounded-xl border p-1.5 shadow-xl ${
                          usesCivicShell
                            ? 'border-slate-200 bg-white text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                            : 'border-indigo-200 bg-white text-[#0B1026] dark:border-violet-400/30 dark:bg-[#171B3D] dark:text-[#F5F3FF]'
                        }`}
                      >
                        {portalSwitchItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            role="option"
                            aria-selected={item.id === portal}
                            onClick={() => {
                              setPortalMenuOpen(false);
                              navigate(item.to);
                            }}
                            className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs transition ${
                              item.id === portal
                                ? 'bg-indigo-50 font-semibold text-indigo-800 dark:bg-violet-500/20 dark:text-violet-200'
                                : 'text-inherit hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                          >
                            <span className="shrink-0">{item.icon}</span>
                            <span className="truncate">{item.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Language Switcher */}
                <label className="sr-only" htmlFor="header-language-select">
                  {t.nav.languageLabel}
                </label>
                <div className="relative">
                  <select
                    id="header-language-select"
                    aria-label={t.nav.languageLabel}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                    className={`appearance-none rounded-xl border px-2.5 py-1.5 pr-9 text-xs font-semibold focus:outline-none ${
                      usesCivicShell
                        ? 'border-slate-200 bg-white text-[#0F172A] focus:border-violet-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                        : 'border-indigo-200 bg-white/85 text-[#0B1026] focus:border-violet-400 dark:border-violet-400/25 dark:bg-[#171B3D]/90 dark:text-[#F5F3FF]'
                    }`}
                  >
                    <option value="en">EN</option>
                    <option value="mr">मराठी</option>
                    <option value="hi">हिन्दी</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-violet-700 dark:text-violet-300" aria-hidden="true" />
                </div>

                {/* Theme Toggle */}
                <button
                  type="button"
                  onClick={handlePortalThemeToggle}
                  aria-label={theme === 'dark' ? t.nav.themeToLight : t.nav.themeToDark}
                  title={theme === 'dark' ? t.nav.themeToLight : t.nav.themeToDark}
                  className={`rounded-xl border p-2 transition ${
                    usesCivicShell
                      ? 'border-slate-200 bg-white text-[#0F172A] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
                      : 'border-indigo-200 bg-white/85 text-[#0B1026] hover:bg-indigo-50 dark:border-violet-400/25 dark:bg-[#171B3D]/90 dark:text-[#F5F3FF] dark:hover:bg-violet-500/15'
                  }`}
                >
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4 text-sky-500 dark:text-sky-300" />
                  ) : (
                    <Moon className="h-4 w-4 text-violet-600 dark:text-violet-300" />
                  )}
                </button>

                {/* Notifications */}
                <NotificationCenter authRole={effectiveNotifRole} />

                {/* Clean Sign Out button for authenticated sessions */}
                {!isDevPreview && (staffSession || citizenAuthed) && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className={`hidden sm:inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                      usesCivicShell
                        ? 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-rose-300/35 dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-rose-300/55 dark:hover:bg-[#3A1B30]'
                        : 'border-rose-300 bg-rose-50 text-rose-800 hover:border-rose-400 hover:bg-rose-100 dark:border-[#6F4B62] dark:bg-[#2A1425] dark:text-[#F3C4D4] dark:hover:border-[#95677F] dark:hover:bg-[#3A1B30]'
                    }`}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {t.auth.signOutBtn}
                  </button>
                )}
              </div>
            </div>
          </header>

          {/* Main Content */}
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
            <PortalErrorBoundary>{children ?? <Outlet />}</PortalErrorBoundary>
          </main>

        </div>
      </div>

      <StaffLoginModal
        isOpen={loginOpen}
        defaultRole={loginRole}
        onClose={() => setLoginOpen(false)}
      />
    </div>
  );
}

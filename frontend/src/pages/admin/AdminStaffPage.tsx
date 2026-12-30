import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Shield,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getExplicitStaffSession,
  isDevStaffPreviewActive,
  listStaffAccounts,
  provisionStaffAccount,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type {
  DepartmentRecord,
  GrievanceCase,
  StaffAccountRecord,
  StaffRole,
  StaffTier,
} from '../../types/grievance';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  FilterDropdown,
  SearchInput,
  UnavailableBanner,
  type DataTableColumn,
} from '../../components/ui';

const STAFF_USERNAME_REGEX = /^[A-Za-z0-9._@-]{3,80}$/;

const TIER_TO_ROLE: Record<StaffTier, StaffRole> = {
  DEPARTMENT_OFFICER: 'OFFICER',
  DEPARTMENT_SUPERVISOR: 'SUPERVISOR',
  HUMAN_REVIEWER: 'HUMAN_REVIEWER',
  DISTRICT_ADMIN: 'SUPERVISOR',
};

function tierRequiresDepartment(tier: StaffTier): boolean {
  return tier === 'DEPARTMENT_OFFICER' || tier === 'DEPARTMENT_SUPERVISOR';
}

function validateProvisionInputs(params: {
  fullName: string;
  username: string;
  staffTier: StaffTier;
  departmentId: string;
  password: string;
  departments: DepartmentRecord[];
}): string | null {
  const cleanName = params.fullName.trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 120) {
    return 'Full name must be between 2 and 120 characters.';
  }
  const cleanUser = params.username.trim();
  if (!STAFF_USERNAME_REGEX.test(cleanUser)) {
    return 'Username must be 3–80 characters using letters, digits, ".", "_", "@", or "-".';
  }
  if (tierRequiresDepartment(params.staffTier)) {
    if (!params.departmentId.trim()) {
      return 'Please select a department for Department Officer and Department Supervisor accounts.';
    }
    if (
      params.departments.length > 0 &&
      !params.departments.some((d) => d.department_id === params.departmentId.trim())
    ) {
      return 'Selected department is not in the active department directory.';
    }
  }
  if (params.password.length < 8 || params.password.length > 128) {
    return 'Initial password must be between 8 and 128 characters.';
  }
  if (
    !/[A-Z]/.test(params.password) ||
    !/[a-z]/.test(params.password) ||
    !/[0-9]/.test(params.password)
  ) {
    return 'Initial password must include at least one uppercase letter, one lowercase letter, and one digit.';
  }
  return null;
}

export function AdminStaffPage() {
  const { t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('view') === 'users' ? 'users' : 'staff';
  const isPreview = isDevStaffPreviewActive();

  const [staffSession, setStaffSession] = useState(() => getExplicitStaffSession());
  const isAuthorizedDistrictAdmin =
    isPreview ||
    (staffSession !== null &&
      staffSession.role === 'SUPERVISOR' &&
      !staffSession.departmentId);

  const [accounts, setAccounts] = useState<StaffAccountRecord[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [deptWarning, setDeptWarning] = useState<string | null>(null);

  // Directory filters
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Provisioning form state (password stays strictly in component memory only)
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [staffTier, setStaffTier] = useState<StaffTier>('DEPARTMENT_OFFICER');
  const [departmentId, setDepartmentId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<StaffAccountRecord | null>(null);

  // Citizen verification action (POST /api/auth/citizens/{account_id}/verify)
  const [citizenAccountId, setCitizenAccountId] = useState('');
  const [verifyingCitizen, setVerifyingCitizen] = useState(false);
  const [citizenVerifyFeedback, setCitizenVerifyFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const requiresDepartment = tierRequiresDepartment(staffTier);

  const loadDirectoryAndDepartments = useCallback(async () => {
    const currentSession = getExplicitStaffSession();
    const previewActive = isDevStaffPreviewActive();
    const authorized =
      previewActive ||
      (currentSession !== null &&
        currentSession.role === 'SUPERVISOR' &&
        !currentSession.departmentId);

    setStaffSession(currentSession);
    if (!authorized) {
      setAccounts([]);
      setLoading(false);
      setIsAuthError(true);
      setLoadError(
        'DISTRICT_ADMIN_REQUIRED: Staff management requires District Administrator / Collector authorization.'
      );
      return;
    }

    setLoading(true);
    setLoadError(null);
    setIsAuthError(false);
    setDeptWarning(null);

    const [staffResult, deptResult, casesResult] = await Promise.allSettled([
      listStaffAccounts(),
      grievanceService.listDepartments(),
      grievanceService.listGrievances({ limit: 100 }, 'SUPERVISOR'),
    ]);

    if (deptResult.status === 'fulfilled') {
      const sorted = [...deptResult.value].sort((a, b) =>
        a.department_id.localeCompare(b.department_id)
      );
      setDepartments(sorted);
    } else {
      setDeptWarning(
        deptResult.reason instanceof Error
          ? deptResult.reason.message
          : 'Unable to load departments from backend API.'
      );
    }

    if (casesResult.status === 'fulfilled') {
      setCases(casesResult.value);
    }

    if (staffResult.status === 'fulfilled') {
      setAccounts(staffResult.value);
    } else {
      const err = staffResult.reason;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setLoadError(err.detail);
      } else {
        setLoadError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    }

    setLoading(false);
  }, [t.ui.endpointUnavailable]);

  useEffect(() => {
    void loadDirectoryAndDepartments();
    const onAuthChanged = () => {
      void loadDirectoryAndDepartments();
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [loadDirectoryAndDepartments]);

  const handleTierChange = (nextTier: StaffTier) => {
    setStaffTier(nextTier);
    setFormError(null);
    if (!tierRequiresDepartment(nextTier)) {
      setDepartmentId('');
    }
  };

  const handleProvisionSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const validationError = validateProvisionInputs({
      fullName,
      username,
      staffTier,
      departmentId,
      password,
      departments,
    });
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const created = await provisionStaffAccount({
        full_name: fullName.trim(),
        username: username.trim(),
        staff_tier: staffTier,
        department_id: requiresDepartment ? departmentId.trim() : null,
        password,
      });

      setPassword('');
      setShowPassword(false);
      setFullName('');
      setUsername('');
      setDepartmentId('');
      setFormSuccess(created);

      try {
        const updatedList = await listStaffAccounts();
        setAccounts(updatedList);
      } catch {
        setAccounts((prev) => [...prev, created]);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.detail);
      } else {
        setFormError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyCitizen = async (e: FormEvent) => {
    e.preventDefault();
    const cleanId = citizenAccountId.trim();
    if (!cleanId) {
      setCitizenVerifyFeedback({ type: 'err', text: 'Enter a valid Citizen Account ID.' });
      return;
    }
    setVerifyingCitizen(true);
    setCitizenVerifyFeedback(null);
    try {
      const res = await grievanceService.verifyCitizenAccount(cleanId);
      setCitizenAccountId('');
      setCitizenVerifyFeedback({
        type: 'ok',
        text: `Citizen account ${res.account_id} marked ${res.verification_status}.`,
      });
    } catch (err) {
      setCitizenVerifyFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to verify citizen account.',
      });
    } finally {
      setVerifyingCitizen(false);
    }
  };

  const departmentNameMap = useMemo(
    () => new Map(departments.map((d) => [d.department_id, d.department_name])),
    [departments]
  );

  const workloadByAssignee = useMemo(() => {
    const map = new Map<string, { open: number; total: number }>();
    for (const c of cases) {
      if (!c.assignee_id) continue;
      const cur = map.get(c.assignee_id) ?? { open: 0, total: 0 };
      cur.total += 1;
      if (c.status !== 'RESOLVED' && c.status !== 'CLOSED') cur.open += 1;
      map.set(c.assignee_id, cur);
    }
    return map;
  }, [cases]);

  const tierLabels: Record<StaffTier, string> = useMemo(
    () => ({
      DEPARTMENT_OFFICER: t.landing.roles.DEPARTMENT_OFFICER,
      DEPARTMENT_SUPERVISOR: t.landing.roles.DEPARTMENT_SUPERVISOR,
      HUMAN_REVIEWER: t.landing.roles.HUMAN_REVIEWER,
      DISTRICT_ADMIN: t.landing.roles.DISTRICT_ADMIN,
    }),
    [t]
  );

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (tierFilter && acc.staff_tier !== tierFilter) return false;
      if (departmentFilter === '__NONE__' && acc.department_id !== null) return false;
      if (
        departmentFilter &&
        departmentFilter !== '__NONE__' &&
        acc.department_id !== departmentFilter
      ) {
        return false;
      }
      if (statusFilter === 'active' && !acc.is_active) return false;
      if (statusFilter === 'inactive' && acc.is_active) return false;
      if (!q) return true;
      const deptName = acc.department_id
        ? (departmentNameMap.get(acc.department_id) ?? '').toLowerCase()
        : 'district-wide';
      return (
        acc.full_name.toLowerCase().includes(q) ||
        acc.username.toLowerCase().includes(q) ||
        acc.staff_tier.toLowerCase().includes(q) ||
        acc.role.toLowerCase().includes(q) ||
        (acc.department_id ?? '').toLowerCase().includes(q) ||
        deptName.includes(q) ||
        acc.provisioned_by.toLowerCase().includes(q)
      );
    });
  }, [accounts, departmentFilter, departmentNameMap, search, statusFilter, tierFilter]);

  const kpis = useMemo(() => {
    const total = accounts.length;
    const activeCount = accounts.filter((a) => a.is_active).length;
    const deptScopedCount = accounts.filter((a) => a.department_id !== null).length;
    const districtWideCount = accounts.filter((a) => a.department_id === null).length;
    return { total, activeCount, deptScopedCount, districtWideCount };
  }, [accounts]);

  const columns: DataTableColumn<StaffAccountRecord>[] = [
    {
      key: 'member',
      header: `${t.adminPortal.staffFullNameLabel} & ${t.adminPortal.staffUsernameLabel}`,
      sortValue: (r) => r.full_name.toLowerCase(),
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0F172A] dark:text-white">{r.full_name}</p>
          <p className="font-mono text-xs text-[#6554D0] dark:text-violet-300">{r.username}</p>
        </div>
      ),
    },
    {
      key: 'tier',
      header: t.adminPortal.staffTierLabel,
      sortValue: (r) => r.staff_tier,
      render: (r) => (
        <div className="space-y-1">
          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] dark:bg-slate-800 dark:text-slate-100">
            {tierLabels[r.staff_tier] ?? r.staff_tier}
          </span>
          <p className="font-mono text-[10px] text-slate-500">
            {r.staff_tier} · {r.role}
          </p>
        </div>
      ),
    },
    {
      key: 'department',
      header: t.adminPortal.staffDepartmentCol,
      sortValue: (r) => r.department_id ?? 'ZZZ',
      render: (r) =>
        r.department_id ? (
          <div>
            <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-white">
              {r.department_id}
            </span>
            {departmentNameMap.get(r.department_id) && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {departmentNameMap.get(r.department_id)}
              </p>
            )}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-[#F8F7F4] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
            <Shield className="h-3 w-3 text-[#6554D0]" />
            {t.adminPortal.staffDistrictWideBadge}
          </span>
        ),
    },
    {
      key: 'workload',
      header: 'Caseload',
      sortValue: (r) => workloadByAssignee.get(r.username)?.open ?? 0,
      render: (r) => {
        const w = workloadByAssignee.get(r.username);
        return (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {w ? `${w.open} open / ${w.total} total` : '0 assigned'}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: t.adminPortal.staffStatusCol,
      sortValue: (r) => (r.is_active ? 1 : 0),
      render: (r) =>
        r.is_active ? (
          <span className="inline-flex rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
            {t.adminPortal.staffStatusActive}
          </span>
        ) : (
          <span className="inline-flex rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
            {t.adminPortal.staffStatusInactive}
          </span>
        ),
    },
    {
      key: 'created_at',
      header: t.adminPortal.staffCreatedCol,
      sortValue: (r) => r.created_at,
      render: (r) => (
        <div className="text-xs text-slate-600 dark:text-slate-300">
          <p>{new Date(r.created_at).toLocaleString()}</p>
          <p className="text-[10px] text-slate-500">by {r.provisioned_by}</p>
        </div>
      ),
    },
  ];

  const requestDistrictAdminLogin = () =>
    window.dispatchEvent(
      new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
    );

  if (!isAuthorizedDistrictAdmin) {
    return (
      <div className="space-y-5">
        <Breadcrumbs
          items={[
            { label: t.portals.admin.name, to: '/admin/dashboard' },
            { label: t.portals.admin.nav.staff },
          ]}
        />
        <ErrorState
          message={
            loadError ??
            'DISTRICT_ADMIN_REQUIRED: Staff management requires District Administrator / Collector authorization.'
          }
          isAuthError
          onRetry={() => void loadDirectoryAndDepartments()}
          onSignIn={requestDistrictAdminLogin}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          {
            label: t.portals.admin.name,
            to: isPreview ? '/dev-preview/admin/dashboard' : '/admin/dashboard',
          },
          {
            label:
              activeTab === 'users'
                ? t.portals.admin.nav.users
                : t.portals.admin.nav.staff,
          },
        ]}
      />

      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6D28D9] dark:text-violet-300">
              <UserCog className="h-3.5 w-3.5" />
              {t.portals.admin.shortName}
            </p>
            <h1 className="text-xl font-bold text-[#0F172A] sm:text-2xl dark:text-white">
              {t.adminPortal.staffTitle}
            </h1>
            <p className="max-w-3xl text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {t.adminPortal.staffSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDirectoryAndDepartments()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t.adminPortal.staffRefreshBtn}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'staff'
                ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {t.portals.admin.nav.staff}
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ view: 'users' })}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'users'
                ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {t.portals.admin.nav.users}
          </button>
        </div>
      </header>

      {activeTab === 'users' ? (
        <section className="space-y-4">
          <UnavailableBanner
            title="Citizen User Management Scope"
            detail="Backend supports authorized citizen verification by Account ID (POST /api/auth/citizens/{account_id}/verify). Full citizen account directory listing or user deactivation endpoints are not present in the API; newly registered citizens are immediately active under current production policy."
          />

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <h2 className="mb-3 text-base font-bold text-[#0F172A] dark:text-white">
              Verify Citizen Account by ID
            </h2>
            <form onSubmit={handleVerifyCitizen} className="flex flex-wrap items-end gap-3">
              <div className="min-w-[260px] flex-1">
                <label
                  htmlFor="verify-citizen-account-id"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Citizen Account ID
                </label>
                <input
                  id="verify-citizen-account-id"
                  type="text"
                  value={citizenAccountId}
                  onChange={(e) => setCitizenAccountId(e.target.value)}
                  placeholder="Enter citizen account_id..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-[#0F172A] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={verifyingCitizen || isPreview}
                className="rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-50"
              >
                {verifyingCitizen ? t.common.loading : 'Verify Citizen Account'}
              </button>
            </form>
            {citizenVerifyFeedback && (
              <p
                role={citizenVerifyFeedback.type === 'err' ? 'alert' : 'status'}
                className={`mt-3 rounded-lg px-3 py-2 text-xs font-semibold ${
                  citizenVerifyFeedback.type === 'ok'
                    ? 'bg-indigo-50 text-indigo-900'
                    : 'bg-rose-50 text-rose-900'
                }`}
              >
                {citizenVerifyFeedback.text}
              </p>
            )}
          </div>
        </section>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0F172A] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Users className="h-3.5 w-3.5" /> {t.adminPortal.staffTotalLabel}
              </p>
              <p className="mt-1 text-2xl font-bold text-[#0F172A] dark:text-white">{kpis.total}</p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-indigo-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <UserCheck className="h-3.5 w-3.5" /> {t.adminPortal.staffActiveLabel}
              </p>
              <p className="mt-1 text-2xl font-bold text-indigo-700">{kpis.activeCount}</p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Building2 className="h-3.5 w-3.5" /> {t.adminPortal.staffDeptScopedLabel}
              </p>
              <p className="mt-1 text-2xl font-bold text-[#6554D0]">{kpis.deptScopedCount}</p>
            </div>
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-violet-600 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Shield className="h-3.5 w-3.5" /> {t.adminPortal.staffDistrictWideLabel}
              </p>
              <p className="mt-1 text-2xl font-bold text-[#6D28D9]">{kpis.districtWideCount}</p>
            </div>
          </section>

          {deptWarning && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-violet-300 bg-violet-50 px-4 py-3 text-xs text-violet-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{deptWarning}</p>
            </div>
          )}

          {/* Add Staff Account Form */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-[#111C33]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#6554D0] text-white">
                  <UserPlus className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                    {t.adminPortal.staffAddTitle}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Backend Role: <span className="font-mono font-semibold">{TIER_TO_ROLE[staffTier]}</span> ·{' '}
                    {requiresDepartment ? 'Department assignment required' : 'District-wide (no department)'}
                  </p>
                </div>
              </div>
              {isPreview && (
                <span className="rounded-full border border-violet-300 bg-violet-50 px-2.5 py-1 text-[10px] font-bold uppercase text-violet-900">
                  Preview Read-Only
                </span>
              )}
            </div>

            <form onSubmit={handleProvisionSubmit} className="space-y-4" noValidate>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label
                    htmlFor="staff-full-name"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t.adminPortal.staffFullNameLabel} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="staff-full-name"
                    type="text"
                    required
                    maxLength={120}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t.adminPortal.staffFullNamePlaceholder}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#6554D0] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-username"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t.adminPortal.staffUsernameLabel} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="staff-username"
                    type="text"
                    required
                    maxLength={80}
                    autoComplete="off"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t.adminPortal.staffUsernamePlaceholder}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#6554D0] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">{t.adminPortal.staffUsernameHint}</p>
                </div>

                <div>
                  <label
                    htmlFor="staff-tier"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t.adminPortal.staffTierLabel} <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="staff-tier"
                    value={staffTier}
                    onChange={(e) => handleTierChange(e.target.value as StaffTier)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#6554D0] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="DEPARTMENT_OFFICER">{tierLabels.DEPARTMENT_OFFICER}</option>
                    <option value="DEPARTMENT_SUPERVISOR">{tierLabels.DEPARTMENT_SUPERVISOR}</option>
                    <option value="HUMAN_REVIEWER">{tierLabels.HUMAN_REVIEWER}</option>
                    <option value="DISTRICT_ADMIN">{tierLabels.DISTRICT_ADMIN}</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="staff-department"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t.adminPortal.staffDepartmentLabel}{' '}
                    {requiresDepartment && <span className="text-rose-500">*</span>}
                  </label>
                  <select
                    id="staff-department"
                    value={requiresDepartment ? departmentId : ''}
                    disabled={!requiresDepartment || departments.length === 0}
                    required={requiresDepartment}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#6554D0] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="">
                      {requiresDepartment
                        ? t.adminPortal.staffDepartmentSelectPlaceholder
                        : t.adminPortal.staffDistrictWideBadge}
                    </option>
                    {departments.map((dept) => (
                      <option key={dept.department_id} value={dept.department_id}>
                        {dept.department_id} — {dept.department_name}
                      </option>
                    ))}
                  </select>
                  {!requiresDepartment && (
                    <p className="mt-1 text-[10px] text-slate-500">
                      {t.adminPortal.staffDepartmentDisabledNote}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="staff-password"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t.adminPortal.staffPasswordLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="staff-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.adminPortal.staffPasswordPlaceholder}
                      className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-3 pr-10 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#6554D0] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide initial password' : 'Show initial password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-[#6554D0]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={submitting || isPreview}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#6554D0] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#5141B8] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t.adminPortal.staffCreatingBtn}
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-4 w-4" />
                        {t.adminPortal.staffSubmitBtn}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {formSuccess && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs font-medium text-indigo-900"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Provisioned <span className="font-mono font-bold">{formSuccess.username}</span> (
                    {formSuccess.staff_tier} → {formSuccess.role}
                    {formSuccess.department_id
                      ? `, Department ${formSuccess.department_id}`
                      : ', District-Wide'}
                    ).
                  </span>
                </div>
              )}
            </form>
          </section>

          {/* Staff Directory Controls & Table */}
          <section className="space-y-4">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#0F172A] dark:text-white">
                  {t.adminPortal.staffDirectoryTitle}
                </h2>
                <span className="text-xs text-slate-500">
                  {filteredAccounts.length} / {accounts.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search name, username, department..."
                  className="min-w-[220px] flex-1"
                />
                <FilterDropdown
                  label={`Filter by ${t.adminPortal.staffTierLabel}`}
                  value={tierFilter}
                  onChange={setTierFilter}
                  allLabel={t.adminPortal.staffAllTiers}
                  options={[
                    { value: 'DEPARTMENT_OFFICER', label: tierLabels.DEPARTMENT_OFFICER },
                    { value: 'DEPARTMENT_SUPERVISOR', label: tierLabels.DEPARTMENT_SUPERVISOR },
                    { value: 'HUMAN_REVIEWER', label: tierLabels.HUMAN_REVIEWER },
                    { value: 'DISTRICT_ADMIN', label: tierLabels.DISTRICT_ADMIN },
                  ]}
                />
                <FilterDropdown
                  label={`Filter by ${t.adminPortal.staffDepartmentCol}`}
                  value={departmentFilter}
                  onChange={setDepartmentFilter}
                  allLabel={t.adminPortal.staffAllDepartments}
                  options={[
                    { value: '__NONE__', label: t.adminPortal.staffDistrictWideBadge },
                    ...departments.map((d) => ({
                      value: d.department_id,
                      label: `${d.department_id} — ${d.department_name}`,
                    })),
                  ]}
                />
                <FilterDropdown
                  label={`Filter by ${t.adminPortal.staffStatusCol}`}
                  value={statusFilter}
                  onChange={setStatusFilter}
                  allLabel={t.adminPortal.staffAllStatuses}
                  options={[
                    { value: 'active', label: t.adminPortal.staffStatusActive },
                    { value: 'inactive', label: t.adminPortal.staffStatusInactive },
                  ]}
                />
              </div>
            </div>

            {loadError ? (
              <ErrorState
                message={loadError}
                isAuthError={isAuthError}
                onRetry={() => void loadDirectoryAndDepartments()}
                onSignIn={requestDistrictAdminLogin}
              />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <DataTable
                  data={filteredAccounts}
                  columns={columns}
                  rowKey={(r) => r.staff_id}
                  loading={loading}
                  emptyTitle={t.adminPortal.staffEmptyTitle}
                  emptyDescription={t.adminPortal.staffEmptyDesc}
                  pageSize={15}
                  initialSortKey="created_at"
                  initialSortDir="desc"
                />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

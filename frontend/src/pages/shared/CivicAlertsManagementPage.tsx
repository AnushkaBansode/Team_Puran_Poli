import { useLanguage } from '../../context/LanguageContext';
import { Breadcrumbs } from '../../components/ui';
import { StaffCivicAlertsPanel } from '../../components/civic-alerts/StaffCivicAlertsPanel';
import { STAFF_CIVIC_ALERT_COPY } from '../../components/civic-alerts/civicAlertCopy';
import type { PortalId } from '../../types/grievance';

interface CivicAlertsManagementPageProps {
  portal: Extract<PortalId, 'officer' | 'department' | 'admin'>;
}

export function CivicAlertsManagementPage({ portal }: CivicAlertsManagementPageProps) {
  const { language, t } = useLanguage();
  const copy = STAFF_CIVIC_ALERT_COPY[language] ?? STAFF_CIVIC_ALERT_COPY.en;

  const portalLabel =
    portal === 'officer'
      ? t.portals.officer.name
      : portal === 'department'
        ? t.portals.department.name
        : t.portals.admin.name;

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[{ label: portalLabel }, { label: copy.navLabel }]} />
      <StaffCivicAlertsPanel portal={portal} />
    </div>
  );
}

/**
 * Clearly labelled SYNTHETIC fixtures used strictly inside unit tests and the
 * development-only preview route (/dev-preview/citizen/civic-alerts).
 * Dynamically imported so zero bytes enter production Vite bundles.
 */

import type {
  CivicAlertDataProvider,
  PublicCivicAlert,
  PublicIncidentProgress,
} from '../../types/civicAlert';

export type PreviewScenarioId =
  | 'water-disruption'
  | 'already-affected'
  | 'progress-open'
  | 'multiple-alerts'
  | 'empty'
  | 'loading-and-error';

export const SYNTHETIC_ALERT_WATER: PublicCivicAlert = {
  alert_id: 'CA-DEMO-TARODA-001',
  incident_id: 'INC-DEMO-001',
  public_title: 'Water supply disruption — Taroda Naka',
  public_summary:
    'A pipeline failure has been reported in your locality. The Water Supply Department is investigating the issue.',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  public_progress_status: 'INVESTIGATING',
  is_resolved: false,
  physical_repair_verified: false,
  affected_citizen_count: 14,
  citizen_already_affected: false,
  published_at: '2026-12-29T08:00:00Z',
  updated_at: '2026-12-29T10:15:00Z',
  resolved_at: null,
  expires_at: null,
  can_still_file_individual_grievance: true,
};

export const SYNTHETIC_ALERT_ALREADY: PublicCivicAlert = {
  ...SYNTHETIC_ALERT_WATER,
  alert_id: 'CA-DEMO-TARODA-002',
  citizen_already_affected: true,
  affected_citizen_count: 15,
};

export const SYNTHETIC_ALERT_ROAD: PublicCivicAlert = {
  alert_id: 'CA-DEMO-CIDCO-003',
  incident_id: 'INC-DEMO-003',
  public_title: 'Road repair work — Cidco Main Road',
  public_summary:
    'Temporary lane diversion is reported near the main junction while Public Works crews assess road damage.',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Cidco Main Road',
  category_id: 'C001',
  category_label: 'Roads — Road damage and potholes',
  department_id: 'D001',
  department_name: 'Public Works Department',
  public_progress_status: 'WORK_IN_PROGRESS',
  is_resolved: false,
  physical_repair_verified: false,
  affected_citizen_count: 9,
  citizen_already_affected: false,
  published_at: '2026-12-28T11:30:00Z',
  updated_at: '2026-12-29T09:00:00Z',
  resolved_at: null,
  expires_at: null,
  can_still_file_individual_grievance: true,
};

export const SYNTHETIC_PROGRESS_WATER: PublicIncidentProgress = {
  alert_id: SYNTHETIC_ALERT_WATER.alert_id,
  incident_id: SYNTHETIC_ALERT_WATER.incident_id,
  public_title: SYNTHETIC_ALERT_WATER.public_title,
  public_summary: SYNTHETIC_ALERT_WATER.public_summary,
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  public_progress_status: 'WORK_IN_PROGRESS',
  physical_repair_verified: false,
  resolution_public_note: null,
  affected_citizen_count: 14,
  citizen_already_affected: false,
  verified_updates: [
    {
      update_id: 'UPD-DEMO-1',
      public_progress_status: 'INVESTIGATING',
      public_message: 'Civic advisory verified and published. Investigation is in progress.',
      physical_repair_verified: false,
      created_at: '2026-12-29T08:00:00Z',
    },
    {
      update_id: 'UPD-DEMO-2',
      public_progress_status: 'WORK_IN_PROGRESS',
      public_message: 'Water Supply field crew has isolated the affected feeder valve for inspection.',
      physical_repair_verified: false,
      created_at: '2026-12-29T10:15:00Z',
    },
  ],
  published_at: '2026-12-29T08:00:00Z',
  updated_at: '2026-12-29T10:15:00Z',
  resolved_at: null,
  expires_at: null,
  can_still_file_individual_grievance: true,
};

export function buildPreviewDataProvider(scenario: PreviewScenarioId): CivicAlertDataProvider {
  let registered = new Set<string>();
  const getItems = (): PublicCivicAlert[] => {
    switch (scenario) {
      case 'water-disruption':
      case 'progress-open':
        return [{ ...SYNTHETIC_ALERT_WATER }];
      case 'already-affected':
        return [{ ...SYNTHETIC_ALERT_ALREADY }];
      case 'multiple-alerts':
        return [{ ...SYNTHETIC_ALERT_WATER }, { ...SYNTHETIC_ALERT_ROAD }];
      case 'empty':
      case 'loading-and-error':
        return [];
    }
  };

  return {
    async listAlerts() {
      if (scenario === 'loading-and-error') {
        throw new Error('SYNTHETIC PREVIEW ERROR: Simulated backend outage.');
      }
      const items = getItems().map((item) => ({
        ...item,
        citizen_already_affected: item.citizen_already_affected || registered.has(item.alert_id),
        affected_citizen_count:
          item.affected_citizen_count +
          (!item.citizen_already_affected && registered.has(item.alert_id) ? 1 : 0),
      }));
      return {
        items,
        total: items.length,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: false,
        advisory_notice: 'SYNTHETIC PREVIEW ONLY',
      };
    },
    async registerAffected(alertId: string) {
      const target = getItems().find((i) => i.alert_id === alertId) ?? SYNTHETIC_ALERT_WATER;
      const already = target.citizen_already_affected || registered.has(alertId);
      registered.add(alertId);
      return {
        alert_id: alertId,
        incident_id: target.incident_id,
        registered: true,
        already_registered: already,
        affected_citizen_count:
          target.affected_citizen_count + (!target.citizen_already_affected ? 1 : 0),
        grievance_created: false,
        sla_modified: false,
        message: 'SYNTHETIC PREVIEW ONLY',
      };
    },
    async getProgress(alertId: string) {
      if (alertId === SYNTHETIC_ALERT_ROAD.alert_id) {
        return {
          ...SYNTHETIC_PROGRESS_WATER,
          alert_id: SYNTHETIC_ALERT_ROAD.alert_id,
          incident_id: SYNTHETIC_ALERT_ROAD.incident_id,
          public_title: SYNTHETIC_ALERT_ROAD.public_title,
          public_summary: SYNTHETIC_ALERT_ROAD.public_summary,
          broad_location_locality: SYNTHETIC_ALERT_ROAD.broad_location_locality,
          category_id: SYNTHETIC_ALERT_ROAD.category_id,
          category_label: SYNTHETIC_ALERT_ROAD.category_label,
          department_id: SYNTHETIC_ALERT_ROAD.department_id,
          department_name: SYNTHETIC_ALERT_ROAD.department_name,
          affected_citizen_count: SYNTHETIC_ALERT_ROAD.affected_citizen_count,
          verified_updates: [],
        };
      }
      return { ...SYNTHETIC_PROGRESS_WATER };
    },
  };
}

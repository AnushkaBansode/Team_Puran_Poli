import type { SupportedLanguage } from '../../types/grievance';
import type { RecurrenceStatus } from '../../types/recurrence';

export interface RecurrenceCopy {
  navLabel: string;
  pageTitle: string;
  adminSubtitle: string;
  departmentSubtitle: string;
  scopeDistrict: string;
  scopeDepartmentPrefix: string;
  advisoryBannerTitle: string;
  advisoryBannerBody: string;
  integrationPendingTitle: string;
  integrationPendingBody: string;
  previewBadge: string;
  previewNotice: string;
  kpiRecurringHotspots: string;
  kpiRecurringHint: string;
  kpiDistinctIncidents: string;
  kpiDistinctHint: string;
  kpiPriorResolutions: string;
  kpiPriorResHint: string;
  kpiRelatedPatterns: string;
  kpiRelatedHint: string;
  filtersTitle: string;
  filterLocalityPlaceholder: string;
  filterCategoryLabel: string;
  filterAllCategories: string;
  filterDepartmentLabel: string;
  filterAllDepartments: string;
  filterTimeRangeLabel: string;
  filterStatusLabel: string;
  filterAllStatuses: string;
  filterShowNonRecurring: string;
  filterReset: string;
  range1Year: string;
  range2Years: string;
  range3Years: string;
  rangeAll: string;
  colLocality: string;
  colCategory: string;
  colComplaintsVsIncidents: string;
  colPriorResolutions: string;
  colDateRange: string;
  colStatus: string;
  colAction: string;
  inspectBtn: string;
  totalComplaints: string;
  distinctIncidents: string;
  duplicateReports: string;
  emptyTitle: string;
  emptyDesc: string;
  noRecurringTitle: string;
  noRecurringDesc: string;
  unauthorizedTitle: string;
  unauthorizedDesc: string;
  privacyNoteTitle: string;
  privacyNoteBody: string;
  detailBack: string;
  detailTitle: string;
  timelineHeading: string;
  timelineSub: string;
  episodeLabel: string;
  singleIncidentNote: string;
  duplicateBadge: string;
  postRepairBadge: string;
  reopenedBadge: string;
  boundaryBadge: string;
  returnGapPrefix: string;
  returnGapSuffix: string;
  resolutionRecordedLabel: string;
  noResolutionRecorded: string;
  repairNotVerified: string;
  observedFactsTitle: string;
  inferredTitle: string;
  uncertaintyTitle: string;
  missingEvidenceTitle: string;
  crossCategoryTitle: string;
  crossCategoryNote: string;
  causalityUnconfirmed: string;
  statusHistoryLabel: string;
  noStatusHistory: string;
  aiHeading: string;
  aiSubtitle: string;
  aiAnalyzeBtn: string;
  aiReanalyzeBtn: string;
  aiLoading: string;
  aiIdleTitle: string;
  aiIdleBody: string;
  aiSourceGemini: string;
  aiSourceFallback: string;
  aiDegradedTitle: string;
  aiErrorTitle: string;
  aiPatternLabel: string;
  aiHypothesesLabel: string;
  aiInspectionLabel: string;
  aiDeptsLabel: string;
  aiUncertaintyLabel: string;
  aiVerificationLabel: string;
  aiRejectedRefsLabel: string;
  aiUnconfirmedBadge: string;
  officerReviewHeading: string;
  officerReviewBody: string;
  officerReviewBadge: string;
  noAutomatedActionNote: string;
  statusLabels: Record<RecurrenceStatus, string>;
}

const EN: RecurrenceCopy = {
  navLabel: 'Recurring Hotspots',
  pageTitle: 'Recurring Hotspots & Possible Root Causes',
  adminSubtitle:
    'District-wide oversight separating repeated post-repair incidents from multiple reports of a single unresolved issue.',
  departmentSubtitle:
    'Department-scoped oversight separating repeated post-repair incidents from multiple reports of a single unresolved issue.',
  scopeDistrict: 'District-Wide Scope (Non-Sensitive Records)',
  scopeDepartmentPrefix: 'Department Scope',
  advisoryBannerTitle: 'Advisory Analysis — Authorized Officer Review Required',
  advisoryBannerBody:
    'Findings highlight possible recurring patterns from recorded complaints and status dates. A closed status does not prove verified physical repair, and no automated actions or dispatches are taken.',
  integrationPendingTitle: 'Awaiting Phase 5 Live API Integration',
  integrationPendingBody:
    'This presentation view matches the Phase 3 backend contracts (/api/recurrence/hotspots). Live backend fetching and Gemini invocation will be connected in Phase 5; no fabricated data is shown in production.',
  previewBadge: 'Dev Preview · Synthetic Fixtures',
  previewNotice:
    'Displaying clearly labelled synthetic preview records strictly for local UI inspection. Production builds display live authorized data only.',
  kpiRecurringHotspots: 'Recurring Hotspots',
  kpiRecurringHint: 'Post-resolution returns detected',
  kpiDistinctIncidents: 'Distinct Incidents',
  kpiDistinctHint: 'Separate from duplicate reports (shown groups)',
  kpiPriorResolutions: 'Prior Resolutions',
  kpiPriorResHint: 'Recorded closures before later returns',
  kpiRelatedPatterns: 'Related-Category Links',
  kpiRelatedHint: 'Hotspots with unconfirmed associations',
  filtersTitle: 'Filter Hotspots',
  filterLocalityPlaceholder: 'Search locality or taluka…',
  filterCategoryLabel: 'Filter by category',
  filterAllCategories: 'All categories',
  filterDepartmentLabel: 'Filter by department',
  filterAllDepartments: 'All departments',
  filterTimeRangeLabel: 'Time range',
  filterStatusLabel: 'Recurrence status',
  filterAllStatuses: 'All statuses',
  filterShowNonRecurring: 'Show single-incident & uncertain groups',
  filterReset: 'Reset filters',
  range1Year: 'Last 1 year',
  range2Years: 'Last 2 years',
  range3Years: 'Last 3 years',
  rangeAll: 'All available records',
  colLocality: 'Locality / Taluka',
  colCategory: 'Primary & Related Categories',
  colComplaintsVsIncidents: 'Complaints vs Incidents',
  colPriorResolutions: 'Prior Resolutions',
  colDateRange: 'First → Latest',
  colStatus: 'Status & Uncertainty',
  colAction: 'Evidence',
  inspectBtn: 'Inspect Evidence',
  totalComplaints: 'complaints',
  distinctIncidents: 'distinct incidents',
  duplicateReports: 'duplicates',
  emptyTitle: 'No hotspot records available',
  emptyDesc: 'No eligible recurring hotspot findings match the current view or filter selection.',
  noRecurringTitle: 'No recurring post-repair incidents found',
  noRecurringDesc:
    'Multiple reports of a single unresolved incident are excluded from recurring hotspots. Toggle "Show single-incident & uncertain groups" to inspect them separately.',
  unauthorizedTitle: 'Access Restricted',
  unauthorizedDesc:
    'Recurring hotspot oversight is limited to authorized Collector/Admin and Department Supervisor accounts.',
  privacyNoteTitle: 'Privacy & Sensitivity Safeguard',
  privacyNoteBody:
    'Sensitive or identity-hiding complaints and personal citizen identifiers are excluded before hotspot analysis and never displayed here.',
  detailBack: 'Close evidence view',
  detailTitle: 'Supporting Evidence & Incident Timeline',
  timelineHeading: 'Chronological Incident Episodes',
  timelineSub:
    'Reports sharing one unresolved incident are grouped inside the same episode card. Separate episodes after a prior recorded resolution are marked as post-repair returns.',
  episodeLabel: 'Episode',
  singleIncidentNote: 'Multiple reports belonging to one unresolved incident (not counted as recurrence).',
  duplicateBadge: 'same-incident duplicate(s)',
  postRepairBadge: 'Returned after prior resolution',
  reopenedBadge: 'Reopened ticket (same incident)',
  boundaryBadge: 'Uncertain same-day boundary',
  returnGapPrefix: 'Issue returned',
  returnGapSuffix: 'days after prior recorded resolution',
  resolutionRecordedLabel: 'Recorded resolution',
  noResolutionRecorded: 'No recorded resolution timestamp',
  repairNotVerified: 'Physical repair not independently verified',
  observedFactsTitle: 'Observed Facts',
  inferredTitle: 'Inferred Grouping',
  uncertaintyTitle: 'Uncertainty & Data Limitations',
  missingEvidenceTitle: 'Missing Evidence',
  crossCategoryTitle: 'Potential Cross-Category Associations',
  crossCategoryNote: 'Possible association only — proximity does not prove a shared root cause.',
  causalityUnconfirmed: 'Unconfirmed · Officer review required',
  statusHistoryLabel: 'Recorded Status History',
  noStatusHistory: 'No status transition records stored for this entry.',
  aiHeading: 'AI Root-Cause Intelligence (Advisory)',
  aiSubtitle: 'Structured possible root causes grounded strictly in cited evidence below.',
  aiAnalyzeBtn: 'Analyze Possible Root Causes',
  aiReanalyzeBtn: 'Re-run Analysis',
  aiLoading: 'Analyzing cited evidence…',
  aiIdleTitle: 'Analysis has not been run for this hotspot',
  aiIdleBody:
    'Click "Analyze Possible Root Causes" to request structured, citation-checked hypotheses and a preventive inspection recommendation. List views never invoke AI automatically.',
  aiSourceGemini: 'Gemini Structured Output',
  aiSourceFallback: 'Deterministic Fallback',
  aiDegradedTitle: 'AI analysis unavailable — showing evidence-grounded fallback',
  aiErrorTitle: 'Unable to run root-cause analysis',
  aiPatternLabel: 'Observed Recurring Pattern',
  aiHypothesesLabel: 'Possible Root Causes (Unconfirmed Hypotheses)',
  aiInspectionLabel: 'Recommended Preventive Inspection',
  aiDeptsLabel: 'Relevant Responsible Departments',
  aiUncertaintyLabel: 'Uncertainty Explanation',
  aiVerificationLabel: 'Information Requiring Officer Verification',
  aiRejectedRefsLabel: 'Unverified AI citations automatically blocked',
  aiUnconfirmedBadge: 'Unconfirmed hypothesis',
  officerReviewHeading: 'Authorized Officer Review Required',
  officerReviewBody:
    'Persistent officer approval, dismissal, or inspection dispatch workflows are not yet enabled in the backend (awaiting coordinated schema migration). Review cited records directly before taking administrative action.',
  officerReviewBadge: 'Advisory Only · Pending Officer Review',
  noAutomatedActionNote: 'No ticket status changed, reassigned, closed, or dispatched automatically.',
  statusLabels: {
    RECURRING_AFTER_REPAIR: 'Recurring After Repair',
    DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION: 'Distinct (No Prior Resolution)',
    SINGLE_INCIDENT_CLUSTER: 'Single Incident Burst',
    REOPENED_SINGLE_INCIDENT: 'Reopened (Same Incident)',
    UNCERTAIN_BOUNDARY: 'Uncertain Boundary',
    INSUFFICIENT_EVIDENCE: 'Insufficient Evidence',
  },
};

const HI: RecurrenceCopy = {
  ...EN,
  navLabel: 'पुनरावृत्ति हॉटस्पॉट',
  pageTitle: 'पुनरावृत्ति हॉटस्पॉट और संभावित मूल कारण',
  adminSubtitle:
    'जिला-स्तरीय निगरानी जो एक ही अनसुलझी घटना की कई शिकायतों को मरम्मत के बाद बार-बार लौटने वाली घटनाओं से अलग करती है।',
  departmentSubtitle:
    'विभाग-स्तरीय निगरानी जो एक ही अनसुलझी घटना की कई शिकायतों को मरम्मत के बाद बार-बार लौटने वाली घटनाओं से अलग करती है।',
  scopeDistrict: 'जिला-स्तरीय दायरा (गैर-संवेदनशील रिकॉर्ड)',
  scopeDepartmentPrefix: 'विभाग दायरा',
  advisoryBannerTitle: 'सलाहकार विश्लेषण — अधिकृत अधिकारी की समीक्षा आवश्यक',
  previewBadge: 'डेव प्रीव्यू · सिंथेटिक डेटा',
  kpiRecurringHotspots: 'पुनरावृत्ति हॉटस्पॉट',
  kpiDistinctIncidents: 'अलग-अलग घटनाएं',
  kpiPriorResolutions: 'पिछले दर्ज समाधान',
  kpiRelatedPatterns: 'संबंधित-श्रेणी लिंक',
  filterLocalityPlaceholder: 'इलाका या तालुका खोजें…',
  filterAllCategories: 'सभी श्रेणियां',
  filterAllDepartments: 'सभी विभाग',
  filterAllStatuses: 'सभी स्थितियां',
  filterReset: 'फ़िल्टर रीसेट करें',
  inspectBtn: 'साक्ष्य देखें',
  aiHeading: 'AI मूल-कारण विश्लेषण (सलाहकार)',
  aiAnalyzeBtn: 'संभावित मूल कारणों का विश्लेषण करें',
  officerReviewHeading: 'अधिकृत अधिकारी की समीक्षा आवश्यक',
  statusLabels: {
    RECURRING_AFTER_REPAIR: 'मरम्मत के बाद पुनरावृत्ति',
    DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION: 'अलग घटनाएं (पूर्व समाधान नहीं)',
    SINGLE_INCIDENT_CLUSTER: 'एकल घटना की कई शिकायतें',
    REOPENED_SINGLE_INCIDENT: 'पुनः खोली गई (एक ही घटना)',
    UNCERTAIN_BOUNDARY: 'अनिश्चित समय सीमा',
    INSUFFICIENT_EVIDENCE: 'अपर्याप्त साक्ष्य',
  },
};

const MR: RecurrenceCopy = {
  ...EN,
  navLabel: 'वारंवार होणारे हॉटस्पॉट',
  pageTitle: 'वारंवार होणारे हॉटस्पॉट आणि संभाव्य मूळ कारणे',
  adminSubtitle:
    'जिल्हास्तरीय आढावा जो एकाच न सुटलेल्या घटनेच्या अनेक तक्रारींना दुरुस्तीनंतर पुन्हा उद्भवणाऱ्या घटनांपासून वेगळे करतो.',
  departmentSubtitle:
    'विभागस्तरीय आढावा जो एकाच न सुटलेल्या घटनेच्या अनेक तक्रारींना दुरुस्तीनंतर पुन्हा उद्भवणाऱ्या घटनांपासून वेगळे करतो.',
  scopeDistrict: 'जिल्हास्तरीय व्याप्ती (असंवेदनशील नोंदी)',
  scopeDepartmentPrefix: 'विभाग व्याप्ती',
  advisoryBannerTitle: 'सल्लागार विश्लेषण — अधिकृत अधिकाऱ्याचा आढावा आवश्यक',
  previewBadge: 'डेव्ह प्रीव्ह्यू · सिंथेटिक नोंदी',
  kpiRecurringHotspots: 'वारंवार होणारे हॉटस्पॉट',
  kpiDistinctIncidents: 'स्वतंत्र घटना',
  kpiPriorResolutions: 'पूर्वीचे नोंदवलेले निवारण',
  kpiRelatedPatterns: 'संबंधित-श्रेणी संबंध',
  filterLocalityPlaceholder: 'परिसर किंवा तालुका शोधा…',
  filterAllCategories: 'सर्व श्रेण्या',
  filterAllDepartments: 'सर्व विभाग',
  filterAllStatuses: 'सर्व स्थिती',
  filterReset: 'फिल्टर रीसेट करा',
  inspectBtn: 'पुरावे पहा',
  aiHeading: 'AI मूळ-कारण विश्लेषण (सल्लागार)',
  aiAnalyzeBtn: 'संभाव्य मूळ कारणांचे विश्लेषण करा',
  officerReviewHeading: 'अधिकृत अधिकाऱ्याचा आढावा आवश्यक',
  statusLabels: {
    RECURRING_AFTER_REPAIR: 'दुरुस्तीनंतर पुनरावृत्ती',
    DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION: 'स्वतंत्र घटना (पूर्वीचे निवारण नाही)',
    SINGLE_INCIDENT_CLUSTER: 'एकाच घटनेच्या अनेक तक्रारी',
    REOPENED_SINGLE_INCIDENT: 'पुन्हा उघडलेली (तीच घटना)',
    UNCERTAIN_BOUNDARY: 'अनिश्चित दिनांक सीमा',
    INSUFFICIENT_EVIDENCE: 'अपुरा पुरावा',
  },
};

export const RECURRENCE_COPY: Record<SupportedLanguage, RecurrenceCopy> = {
  en: EN,
  hi: HI,
  mr: MR,
};

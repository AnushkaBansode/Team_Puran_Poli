/**
 * Isolated en / hi / mr translation dictionary & display-only helpers for the
 * Analytics Dashboard Panel.
 *
 * Kept separate from shared `frontend/src/i18n/{en,hi,mr}.ts` to avoid merge conflicts.
 * Canonical backend status values, department IDs, category IDs, model versions,
 * API fields, and filter values are NEVER mutated — localization affects display text only.
 *
 * NOTE on department/category labels:
 * No authoritative Hindi/Marathi department or category translation file exists in the
 * repository (including origin/feature/anushka-core e725318). Entries below are concise
 * display-only administrative translations of the 20 departments and 30 categories defined
 * in `data/raw/department_directory.csv` and `data/raw/grievance_category_master.csv`
 * (plus preview fixture names). Official government department titles should be reviewed
 * by the district team prior to production rollout.
 */

import type { SupportedLanguage } from '../types/grievance';
import type { StatusGroup } from '../types/analytics';

export const ANALYTICS_COPY = {
  en: {
    locale: 'en-IN',
    headerEyebrow: 'District Administration · Intelligence & Oversight',
    title: 'Grievance Intelligence & Analytics',
    subtitle:
      'Read-only aggregate overview of grievance volume, departmental workload, geographic distribution, SLA compliance, and resolution trends.',
    datasetLive: 'Live Operational Data',
    datasetSynthetic: 'Synthetic Archive (Demo)',
    datasetBannerSynthetic:
      'Viewing synthetic test data (SYNTHETIC_DEMO). These historical records do not represent real citizen outcomes and are strictly isolated from live operational metrics.',
    timezoneLabel: 'Reporting TZ',
    dateRangeAll: 'All Available Dates',
    dateRangeStart: 'Start',
    dateRangeLatest: 'Latest',
    asOfLabel: 'Evaluated as of',
    refreshBtn: 'Refresh',
    exportBtn: 'Export CSV',
    exportingBtn: 'Preparing CSV...',
    exportAllOption: 'Complete Report (All Sections)',
    exportSections: {
      summary: 'Overall Summary',
      departments: 'Department-wise Statistics',
      statuses: 'Status Breakdown',
      talukas: 'Taluka-wise Distribution',
      localities: 'Locality-wise Distribution',
      categories: 'Category Distribution',
      monthly_trends: 'Monthly Trends',
      sla_performance: 'SLA Performance',
    },
    exportError: 'Unable to generate CSV export from the analytics endpoint.',
    exportSuccessPrefix: 'Exported aggregate report:',
    filters: {
      toolbarLabel: 'Analytics Filters',
      showFiltersBtn: 'Show Filters',
      hideFiltersBtn: 'Hide Filters',
      dataset: 'Dataset',
      dateFrom: 'From Date',
      dateTo: 'To Date',
      department: 'Department',
      category: 'Category',
      taluka: 'Taluka',
      locality: 'Locality',
      status: 'Status',
      allDepartments: 'All Departments',
      allCategories: 'All Categories',
      allTalukas: 'All Talukas',
      allLocalities: 'All Localities',
      allStatuses: 'All Statuses',
      unassignedDept: 'Unassigned (Pending Human Review)',
      unresolvedCat: 'Unresolved (Pending Human Review)',
      applyBtn: 'Apply Filters',
      resetBtn: 'Reset',
      invalidDateRange: 'From Date must be on or before To Date.',
      activeFiltersLabel: 'Active',
      noActiveFilters: 'No filters applied',
      deptScopedBadge: 'Department Scope Enforced',
    },
    kpis: {
      regionLabel: 'Key grievance performance indicators',
      totalTitle: 'Total Grievances',
      totalSub: 'Grievances matching selected filters',
      pendingTitle: 'Pending Cases',
      pendingSub: 'Active across open statuses',
      resolvedTitle: 'Resolved Cases',
      resolvedSub: 'Completed cases (resolved & closed)',
      otherLabel: 'Other statuses',
      overdueTitle: 'Confirmed Overdue',
      overdueBadge: 'Actual Breach',
      overdueSubOpen: 'Open past SLA deadline',
      overdueSubResolved: 'resolved late',
      overdueTitleHistorical: 'Resolved Past SLA',
      overdueBadgeHistorical: 'Historical SLA',
      overdueSubHistorical: 'Completed cases resolved after SLA days',
      overdueWithinSlaShort: 'within SLA',
      atRiskTitle: 'Predicted At-Risk',
      atRiskBadge: 'Advisory ML · Non-Overdue',
      atRiskSub: 'HIGH/CRITICAL risk before deadline',
      atRiskUnavailable: 'Not Available (historical archive)',
      suppressedLabel: 'Suppressed',
      notAvailable: 'N/A',
    },
    charts: {
      viewChart: 'Chart',
      viewTable: 'Table',
      monthlyTitle: 'Monthly Submissions & Resolutions',
      monthlySubtitle: 'Event-date counts in Asia/Kolkata (includes resolutions of earlier submissions)',
      monthlyModeAria: 'Monthly trend display mode',
      monthlyHoverHint: 'Tap, hover, or focus any month bar to inspect exact counts and net backlog change.',
      chartScrollHint: 'Swipe horizontally to view all months',
      submissions: 'Submissions',
      resolutions: 'Resolutions',
      netChange: 'Net Backlog Change',
      departmentTitle: 'Department Workload & Status Breakdown',
      departmentSubtitle: 'All authorized departments included (zero-case departments preserved)',
      deptModeAria: 'Department display mode',
      statusTitle: 'Status Distribution',
      statusSubtitle: 'Exact status counts preserved — no statuses renamed or omitted',
      statusModeAria: 'Status display mode',
      statusGroupingLive:
        'Live grouping: Pending includes Submitted, Triaged, Assigned, In Progress, Waiting for Citizen, and Human Review Required. Resolved includes Resolved and Closed. Other holds any non-canonical status.',
      statusGroupingHistorical:
        'Historical archive grouping: Pending includes Submitted and In Progress. Resolved includes Resolved and Closed. Other holds any non-canonical status.',
      locationTitle: 'Geographic Distribution',
      locationSubtitle: 'Taluka & locality counts with privacy suppression for small groups',
      geoLevelAria: 'Geographic level',
      locationModeAria: 'Location display mode',
      talukaTab: 'Taluka',
      localityTab: 'Locality',
      categoryTitle: 'Category Distribution',
      categorySubtitle: 'Most frequent grievance categories in the selected period',
      categoryModeAria: 'Category display mode',
      noDataInSection: 'No records available in this breakdown for the active filters.',
      protectedLocationTag: 'Protected',
      protectedLocationLabel: 'Protected (Identity Masked)',
      unspecifiedLabel: 'Unspecified',
      complementaryTag: 'Complementary',
      suppressedTag: 'Suppressed',
    },
    statusGroups: {
      pending: 'Pending',
      resolved: 'Resolved',
      other: 'Other',
    },
    statusLabels: {
      DRAFT: 'Draft',
      SUBMITTED: 'Submitted',
      TRIAGED: 'Triaged',
      ASSIGNED: 'Assigned',
      IN_PROGRESS: 'In Progress',
      WAITING_FOR_CITIZEN: 'Waiting for Citizen',
      HUMAN_REVIEW: 'Human Review Required',
      RESOLVED: 'Resolved',
      CLOSED: 'Closed',
      Submitted: 'Submitted',
      'In Progress': 'In Progress',
      Resolved: 'Resolved',
      Closed: 'Closed',
    } as Record<string, string>,
    riskBandLabels: {
      LOW: 'LOW',
      MEDIUM: 'MEDIUM',
      HIGH: 'HIGH',
      CRITICAL: 'CRITICAL',
    } as Record<string, string>,
    departmentLabels: {} as Record<string, string>,
    categoryLabels: {} as Record<string, string>,
    subcategoryLabels: {} as Record<string, string>,
    tables: {
      scrollHint: 'Scroll horizontally to view all columns',
      month: 'Month',
      department: 'Department',
      total: 'Total',
      pending: 'Pending',
      resolved: 'Resolved',
      other: 'Other',
      overdueOpen: 'Overdue (Open)',
      overdueResolved: 'Resolved Past SLA',
      atRisk: 'Predicted At-Risk',
      humanReview: 'Human Review',
      share: 'Share',
      status: 'Status',
      group: 'Group',
      count: 'Count',
      taluka: 'Taluka',
      locality: 'Locality',
      rank: 'Rank',
      category: 'Category',
      subcategory: 'Subcategory',
      notes: 'Privacy / Status',
    },
    slaPanel: {
      title: 'SLA Compliance & Model Provenance',
      confirmedGroup: 'Confirmed SLA Outcomes',
      predictedGroup: 'Predictive Risk (Separate from Breaches)',
      withinSlaResolved: 'Resolved within SLA',
      overdueResolved: 'Resolved past SLA',
      overdueOpen: 'Open confirmed overdue',
      withinDeadlineOpen: 'Open within deadline',
      missingBaselineResolved: 'Resolved missing SLA baseline',
      missingDueOpen: 'Open missing SLA deadline',
      atRiskNonOverdue: 'High/Critical risk (non-overdue open)',
      highRiskInclOverdue: 'High/Critical risk (incl. overdue, info only)',
      openWithoutPred: 'Open without prediction',
      modelVersions: 'Model version(s)',
      fallbackBadge: 'Contains Deterministic Fallback',
      syntheticModelBadge: 'Model trained on synthetic history',
      noPredictions: 'No persisted predictions in scope',
      disclaimerLive:
        'Confirmed overdue counts reflect open grievances past their SLA deadline (plus late resolutions shown separately). Predicted at-risk counts come from persisted SLA predictions (ML model trained on synthetic HackFusion history or deterministic fallback) and do not represent confirmed breaches.',
      disclaimerHistorical:
        'Historical archive SLA metrics compare resolution duration against SLA days for completed synthetic test records only. "Resolved Past SLA" and "Resolved Within SLA" apply to completed cases; live open overdue counts and ML risk predictions are Not Available.',
    },
    privacyPanel: {
      title: 'Privacy Safeguards & Data Notices',
      thresholdLabel: 'Minimum privacy group',
      recordsUnit: 'records',
      maskedRecordsLabel: 'Identity-masked records',
      suppressedGroupsLabel: 'Suppressed geographic groups',
      warningsTitle: 'Data Notices & Warnings',
      excludedFieldsLabel: 'Excluded PII & free-text fields',
      semanticsTitle: 'Date Filter Explanation',
      semanticsText:
        'Monthly trends count submissions and resolutions by the date each event occurred in Asia/Kolkata (including resolutions of earlier submissions). KPI cards, department, location, category, and SLA metrics reflect grievances submitted within the selected date range.',
      narrowSuppressedBanner:
        'Some aggregate counts are suppressed because the matching records fall below the minimum privacy group threshold.',
      noticeNoPii:
        'All citizen identifiers, session IDs, grievance references, and free-text descriptions are excluded.',
      noticeRareOmitted:
        'Rare (below minimum threshold) and identity-masked locations are omitted from filter options.',
      noticeMaskedPrefix: 'Identity-masked records aggregated under',
      noticeDeptScopePrefix: 'Server-side department scope enforced:',
      noticeComplementary:
        'Complementary suppression was applied to prevent single-cell subtraction within location tables.',
      noticeResidualRisk:
        'Residual risk note: cell suppression reduces single-table disclosure but cannot guarantee complete anonymity against cross-query differencing.',
    },
    knownWarnings: {
      previewFixture:
        'SYNTHETIC PREVIEW FIXTURE: Numbers shown here are static test data for visual layout verification only.',
      syntheticDemo:
        'Synthetic test data (SYNTHETIC_DEMO): these historical records are hackathon fixtures and must not be presented as real citizen outcomes.',
      fallbackSla:
        'Some SLA risk predictions originate from deterministic fallback rules rather than the trained ML model.',
      emptyLive: 'No live grievance records match the active filters.',
      nonCanonicalPrefix: 'Non-canonical status value(s) detected and grouped under "Other":',
    },
    states: {
      loadingTitle: 'Loading grievance intelligence...',
      loadingSubtitle: 'Fetching read-only aggregates from the analytics API.',
      emptyTitle: 'No matching grievances found',
      emptySubtitle: 'No records match the current filters in this dataset. Adjust the date range or reset filters to broaden the view.',
      unauthorizedTitle: 'Authentication Required (401)',
      unauthorizedSubtitle: 'Sign in with an authorized account to access grievance analytics.',
      forbiddenTitle: 'Access Restricted (403)',
      forbiddenSubtitle: 'Your account role or department assignment is not authorized for this analytics view.',
      unavailableTitle: 'Analytics API Unavailable',
      unavailableSubtitle: 'Unable to reach the analytics backend. No synthetic or fallback figures are displayed.',
      errorTitle: 'Unable to Load Analytics',
      retryBtn: 'Retry Request',
      signInBtn: 'Sign In',
      partialDataNotice: 'Partial data notice: one or more metrics are unavailable or missing underlying SLA baselines.',
    },
    preview: {
      badge: 'Dev Preview',
      scenarioLabel: 'Scenario',
      scenarioNormal: 'Simulated Live-Format (Static Fixture)',
      scenarioSynthetic: 'Synthetic Archive (Static Fixture)',
      scenarioSuppressed: 'Privacy Suppressed (<5)',
      scenarioEmpty: 'Empty Result',
      scenarioUnauthorized: '401 Unauthorized',
      scenarioForbidden: '403 Forbidden',
      scenarioUnavailable: 'API Unavailable',
      scenarioLoading: 'Loading Skeleton',
      themeToLight: 'Light',
      themeToDark: 'Dark',
      themeAria: 'Toggle preview theme',
      languageAria: 'Preview language',
      bannerTitle: 'SYNTHETIC TEST DATA — NOT LIVE DATA',
      bannerShort: 'Static test fixtures only. Individual filters & filtered CSVs require the connected backend.',
      bannerDetailsBtn: 'Details',
      bannerHideBtn: 'Hide',
      bannerFull:
        '“Live Operational Data” in this harness renders a simulated live-format static fixture (not real citizen records). Only switching the Dataset swaps fixtures. Individual filters (department, category, taluka, locality, date range, status) update the query sent to the client, while updated per-filter statistics and filtered CSV exports require the connected FastAPI backend.',
      liveFormatBadge: 'Simulated Live-Format (Static Test Data)',
      syntheticFormatBadge: 'Synthetic Archive (Static Test Data)',
      totalKpiSub: 'Static preview fixture (not recalculated by filters)',
      datasetLiveBtn: 'Simulated Live-Format',
      datasetSyntheticBtn: 'Synthetic Archive (Demo)',
      filterStaticNote:
        'Individual filter selections are NOT recalculated in static preview mode; connect the FastAPI backend for genuinely filtered results.',
    },
  },
  hi: {
    locale: 'hi-IN',
    headerEyebrow: 'ज़िला प्रशासन · विश्लेषण एवं निगरानी',
    title: 'शिकायत विश्लेषण एवं निगरानी डैशबोर्ड',
    subtitle:
      'शिकायतों की संख्या, विभागवार कार्यभार, भौगोलिक वितरण, SLA अनुपालन और मासिक निस्तारण प्रवृत्तियों का केवल-पठन समग्र विवरण।',
    datasetLive: 'लाइव परिचालन डेटा',
    datasetSynthetic: 'कृत्रिम ऐतिहासिक संग्रह (डेमो)',
    datasetBannerSynthetic:
      'आप कृत्रिम परीक्षण डेटा (SYNTHETIC_DEMO) देख रहे हैं। ये रिकॉर्ड वास्तविक नागरिक परिणाम नहीं हैं और लाइव परिचालन आँकड़ों से पूर्णतः अलग हैं।',
    timezoneLabel: 'रिपोर्टिंग समय क्षेत्र',
    dateRangeAll: 'सभी उपलब्ध तिथियाँ',
    dateRangeStart: 'प्रारंभ',
    dateRangeLatest: 'नवीनतम',
    asOfLabel: 'मूल्यांकन समय',
    refreshBtn: 'रीफ्रेश',
    exportBtn: 'CSV निर्यात',
    exportingBtn: 'CSV तैयार हो रही है...',
    exportAllOption: 'संपूर्ण रिपोर्ट (सभी अनुभाग)',
    exportSections: {
      summary: 'समग्र सारांश',
      departments: 'विभागवार आँकड़े',
      statuses: 'स्थिति विवरण',
      talukas: 'तालुकावार वितरण',
      localities: 'इलाकावार वितरण',
      categories: 'श्रेणीवार वितरण',
      monthly_trends: 'मासिक प्रवृत्तियाँ',
      sla_performance: 'SLA प्रदर्शन',
    },
    exportError: 'विश्लेषण एंडपॉइंट से CSV निर्यात तैयार करने में असमर्थ।',
    exportSuccessPrefix: 'समग्र रिपोर्ट निर्यात की गई:',
    filters: {
      toolbarLabel: 'विश्लेषण फ़िल्टर',
      showFiltersBtn: 'फ़िल्टर दिखाएँ',
      hideFiltersBtn: 'फ़िल्टर छिपाएँ',
      dataset: 'डेटासेट',
      dateFrom: 'प्रारंभ तिथि',
      dateTo: 'अंतिम तिथि',
      department: 'विभाग',
      category: 'श्रेणी',
      taluka: 'तालुका',
      locality: 'इलाका',
      status: 'स्थिति',
      allDepartments: 'सभी विभाग',
      allCategories: 'सभी श्रेणियाँ',
      allTalukas: 'सभी तालुका',
      allLocalities: 'सभी इलाके',
      allStatuses: 'सभी स्थितियाँ',
      unassignedDept: 'असाइन नहीं (मानव समीक्षाधीन)',
      unresolvedCat: 'अनिर्णीत (मानव समीक्षाधीन)',
      applyBtn: 'फ़िल्टर लागू करें',
      resetBtn: 'रीसेट',
      invalidDateRange: 'प्रारंभ तिथि, अंतिम तिथि से पहले या बराबर होनी चाहिए।',
      activeFiltersLabel: 'सक्रिय',
      noActiveFilters: 'कोई फ़िल्टर लागू नहीं',
      deptScopedBadge: 'विभागीय सीमा लागू',
    },
    kpis: {
      regionLabel: 'मुख्य शिकायत प्रदर्शन संकेतक',
      totalTitle: 'कुल शिकायतें',
      totalSub: 'चयनित फ़िल्टर से मेल खाने वाली शिकायतें',
      pendingTitle: 'लंबित शिकायतें',
      pendingSub: 'सक्रिय खुली स्थितियाँ',
      resolvedTitle: 'निस्तारित शिकायतें',
      resolvedSub: 'पूर्ण मामले (निस्तारित एवं बंद)',
      otherLabel: 'अन्य स्थितियाँ',
      overdueTitle: 'पुष्ट समय-सीमा उल्लंघन',
      overdueBadge: 'वास्तविक उल्लंघन',
      overdueSubOpen: 'खुले मामले (समय-सीमा पार)',
      overdueSubResolved: 'देर से निस्तारित',
      overdueTitleHistorical: 'निर्धारित समय-सीमा के बाद निस्तारित',
      overdueBadgeHistorical: 'ऐतिहासिक SLA',
      overdueSubHistorical: 'SLA दिनों के बाद निस्तारित पूर्ण शिकायतें',
      overdueWithinSlaShort: 'SLA के भीतर',
      atRiskTitle: 'अनुमानित जोखिम वाले',
      atRiskBadge: 'परामर्श ML · समय-सीमा से पहले',
      atRiskSub: 'समय-सीमा से पूर्व उच्च/गंभीर जोखिम',
      atRiskUnavailable: 'उपलब्ध नहीं (ऐतिहासिक संग्रह)',
      suppressedLabel: 'गोपनीयता हेतु छिपाया गया',
      notAvailable: 'उपलब्ध नहीं',
    },
    charts: {
      viewChart: 'चार्ट',
      viewTable: 'तालिका',
      monthlyTitle: 'मासिक शिकायतें एवं निस्तारण',
      monthlySubtitle: 'Asia/Kolkata में घटना-तिथि आधारित गणना (पूर्ववर्ती मामलों के निस्तारण सहित)',
      monthlyModeAria: 'मासिक प्रवृत्ति प्रदर्शन मोड',
      monthlyHoverHint: 'सटीक संख्या और लंबित परिवर्तन देखने के लिए किसी भी माह पर टैप, होवर या फ़ोकस करें।',
      chartScrollHint: 'सभी माह देखने के लिए दाएँ-बाएँ स्क्रॉल करें',
      submissions: 'दर्ज शिकायतें',
      resolutions: 'निस्तारण',
      netChange: 'शुद्ध लंबित परिवर्तन',
      departmentTitle: 'विभागवार कार्यभार एवं स्थिति विवरण',
      departmentSubtitle: 'सभी अधिकृत विभाग शामिल (शून्य मामलों वाले विभाग सहित)',
      deptModeAria: 'विभाग प्रदर्शन मोड',
      statusTitle: 'स्थिति वितरण',
      statusSubtitle: 'सटीक स्थिति गणना — कोई स्थिति बदली या हटाई नहीं गई',
      statusModeAria: 'स्थिति प्रदर्शन मोड',
      statusGroupingLive:
        'लाइव समूहीकरण: लंबित में दर्ज, वर्गीकृत, आवंटित, प्रगति पर, नागरिक जानकारी की प्रतीक्षा और मानव समीक्षा आवश्यक शामिल हैं। निस्तारित में समाधान हो गया और बंद शामिल हैं। अन्य में गैर-मानक स्थितियाँ रखी जाती हैं।',
      statusGroupingHistorical:
        'ऐतिहासिक संग्रह समूहीकरण: लंबित में दर्ज की गई और प्रगति पर शामिल हैं। निस्तारित में समाधान हो गया और बंद शामिल हैं। अन्य में गैर-मानक स्थितियाँ रखी जाती हैं।',
      locationTitle: 'भौगोलिक वितरण',
      locationSubtitle: 'छोटे समूहों के लिए गोपनीयता संरक्षण सहित तालुका व इलाका गणना',
      geoLevelAria: 'भौगोलिक स्तर',
      locationModeAria: 'स्थान प्रदर्शन मोड',
      talukaTab: 'तालुका',
      localityTab: 'इलाका',
      categoryTitle: 'श्रेणीवार वितरण',
      categorySubtitle: 'चयनित अवधि में सर्वाधिक प्रचलित शिकायत श्रेणियाँ',
      categoryModeAria: 'श्रेणी प्रदर्शन मोड',
      noDataInSection: 'सक्रिय फ़िल्टर के लिए इस अनुभाग में कोई रिकॉर्ड नहीं है।',
      protectedLocationTag: 'संरक्षित',
      protectedLocationLabel: 'संरक्षित (पहचान गोपनीय)',
      unspecifiedLabel: 'अनिर्दिष्ट',
      complementaryTag: 'पूरक संरक्षण',
      suppressedTag: 'गोपनीयता हेतु छिपाया गया',
    },
    statusGroups: {
      pending: 'लंबित',
      resolved: 'निस्तारित',
      other: 'अन्य',
    },
    statusLabels: {
      DRAFT: 'ड्राफ्ट',
      SUBMITTED: 'दर्ज की गई',
      TRIAGED: 'वर्गीकृत',
      ASSIGNED: 'आवंटित',
      IN_PROGRESS: 'प्रगति पर',
      WAITING_FOR_CITIZEN: 'नागरिक जानकारी की प्रतीक्षा',
      HUMAN_REVIEW: 'मानव समीक्षा आवश्यक',
      RESOLVED: 'समाधान हो गया',
      CLOSED: 'बंद',
      Submitted: 'दर्ज की गई',
      'In Progress': 'प्रगति पर',
      Resolved: 'समाधान हो गया',
      Closed: 'बंद',
    } as Record<string, string>,
    riskBandLabels: {
      LOW: 'कम',
      MEDIUM: 'मध्यम',
      HIGH: 'उच्च',
      CRITICAL: 'गंभीर',
    } as Record<string, string>,
    departmentLabels: {
      // Official 20 departments from data/raw/department_directory.csv (display-only)
      'Public Works Department': 'लोक निर्माण विभाग',
      'Water Supply Department': 'जल आपूर्ति विभाग',
      'Sanitation Department': 'स्वच्छता विभाग',
      'Public Health Department': 'लोक स्वास्थ्य विभाग',
      'Electricity Distribution Department': 'विद्युत वितरण विभाग',
      'Revenue Department': 'राजस्व विभाग',
      'Rural Development Department': 'ग्रामीण विकास विभाग',
      'Municipal Administration': 'नगर प्रशासन',
      'Women and Child Development Department': 'महिला एवं बाल विकास विभाग',
      'Social Justice Department': 'सामाजिक न्याय विभाग',
      'Education Department': 'शिक्षा विभाग',
      'Transport Department': 'परिवहन विभाग',
      'Agriculture Department': 'कृषि विभाग',
      'Animal Husbandry Department': 'पशुपालन विभाग',
      'Food and Civil Supplies Department': 'खाद्य एवं नागरिक आपूर्ति विभाग',
      'Police / Public Safety Liaison': 'पुलिस / जन सुरक्षा संपर्क',
      'District Women Support Cell': 'ज़िला महिला सहायता प्रकोष्ठ',
      'District Child Protection Unit': 'ज़िला बाल संरक्षण इकाई',
      'Disaster Management Cell': 'आपदा प्रबंधन प्रकोष्ठ',
      'District Grievance Coordination Cell': 'ज़िला शिकायत समन्वय प्रकोष्ठ',
      // Preview fixture aliases (display-only)
      'Water Supply & Sanitation': 'जल आपूर्ति एवं स्वच्छता',
      'Public Works & Roads': 'लोक निर्माण एवं सड़कें',
      'Electricity & Street Lighting': 'विद्युत एवं स्ट्रीट लाइट',
      'Municipal Solid Waste': 'नगर ठोस अपशिष्ट',
      'Public Health & Clinics': 'लोक स्वास्थ्य एवं चिकित्सालय',
      'Women & Child Development (Zero Cases)': 'महिला एवं बाल विकास (शून्य मामले)',
      'Unassigned (Pending Human Review)': 'असाइन नहीं (मानव समीक्षाधीन)',
    } as Record<string, string>,
    categoryLabels: {
      // Official categories from data/raw/grievance_category_master.csv (display-only)
      'Roads and Infrastructure': 'सड़कें एवं बुनियादी ढाँचा',
      'Water Supply': 'जल आपूर्ति',
      'Sanitation and Waste': 'स्वच्छता एवं कचरा प्रबंधन',
      'Drainage and Flooding': 'जल निकासी एवं जलभराव',
      'Street Lighting and Electricity': 'स्ट्रीट लाइट एवं विद्युत',
      'Public Health Services': 'लोक स्वास्थ्य सेवाएँ',
      'Revenue and Land Records': 'राजस्व एवं भूमि अभिलेख',
      'Rural Civic Services': 'ग्रामीण नागरिक सेवाएँ',
      'Municipal Civic Services': 'नगर नागरिक सेवाएँ',
      'Women and Child Welfare': 'महिला एवं बाल कल्याण',
      'Social Welfare': 'सामाजिक कल्याण',
      Education: 'शिक्षा',
      Transport: 'परिवहन',
      Agriculture: 'कृषि',
      'Animal Husbandry': 'पशुपालन',
      'Food and Civil Supplies': 'खाद्य एवं नागरिक आपूर्ति',
      'Public Safety': 'जन सुरक्षा',
      'Disaster Management': 'आपदा प्रबंधन',
      'District Coordination': 'ज़िला समन्वय',
      // Preview fixture labels (display-only)
      'Roads & Drains': 'सड़कें एवं नालियाँ',
      Electricity: 'विद्युत',
      Sanitation: 'स्वच्छता',
      'Public Health': 'लोक स्वास्थ्य',
      'Unresolved (Pending Human Review)': 'अनिर्णीत (मानव समीक्षाधीन)',
    } as Record<string, string>,
    subcategoryLabels: {
      'Pipeline Leak & Low Pressure': 'पाइपलाइन रिसाव एवं कम दबाव',
      'Pipeline Leak': 'पाइपलाइन रिसाव',
      'Pothole & Surface Repair': 'गड्ढे एवं सड़क मरम्मत',
      'Pothole Repair': 'गड्ढा मरम्मत',
      'Streetlight Outage': 'स्ट्रीट लाइट बंद होना',
      'Garbage Collection Delay': 'कचरा संग्रहण में देरी',
      'Drainage & Vector Control': 'जल निकासी एवं रोग नियंत्रण',
    } as Record<string, string>,
    tables: {
      scrollHint: 'सभी कॉलम देखने के लिए दाएँ-बाएँ स्क्रॉल करें',
      month: 'माह',
      department: 'विभाग',
      total: 'कुल',
      pending: 'लंबित',
      resolved: 'निस्तारित',
      other: 'अन्य',
      overdueOpen: 'अतिदेय (खुले)',
      overdueResolved: 'निर्धारित समय-सीमा के बाद निस्तारित',
      atRisk: 'अनुमानित जोखिम',
      humanReview: 'मानव समीक्षा',
      share: 'हिस्सा',
      status: 'स्थिति',
      group: 'समूह',
      count: 'संख्या',
      taluka: 'तालुका',
      locality: 'इलाका',
      rank: 'क्रम',
      category: 'श्रेणी',
      subcategory: 'उप-श्रेणी',
      notes: 'गोपनीयता / स्थिति',
    },
    slaPanel: {
      title: 'SLA अनुपालन एवं मॉडल विवरण',
      confirmedGroup: 'पुष्ट SLA परिणाम',
      predictedGroup: 'अनुमानित जोखिम (उल्लंघन से अलग)',
      withinSlaResolved: 'SLA के भीतर निस्तारित',
      overdueResolved: 'निर्धारित समय-सीमा के बाद निस्तारित',
      overdueOpen: 'खुले पुष्ट अतिदेय',
      withinDeadlineOpen: 'समय-सीमा के भीतर खुले',
      missingBaselineResolved: 'बिना SLA आधार के निस्तारित',
      missingDueOpen: 'बिना समय-सीमा के खुले',
      atRiskNonOverdue: 'उच्च/गंभीर जोखिम (गैर-अतिदेय खुले)',
      highRiskInclOverdue: 'उच्च/गंभीर जोखिम (अतिदेय सहित, सूचनात्मक)',
      openWithoutPred: 'बिना पूर्वानुमान के खुले',
      modelVersions: 'मॉडल संस्करण',
      fallbackBadge: 'निर्धारणात्मक फ़ॉलबैक शामिल',
      syntheticModelBadge: 'कृत्रिम इतिहास पर प्रशिक्षित मॉडल',
      noPredictions: 'कोई सहेजे गए पूर्वानुमान नहीं',
      disclaimerLive:
        'पुष्ट अतिदेय संख्या उन खुली शिकायतों को दर्शाती है जिनकी SLA समय-सीमा पार हो चुकी है (देर से निस्तारित मामले अलग दिखाए गए हैं)। अनुमानित जोखिम संख्या सहेजे गए SLA पूर्वानुमानों (कृत्रिम इतिहास पर प्रशिक्षित ML मॉडल या निर्धारणात्मक फ़ॉलबैक) पर आधारित है और पुष्ट उल्लंघन नहीं है।',
      disclaimerHistorical:
        'ऐतिहासिक संग्रह के SLA आँकड़े केवल पूर्ण कृत्रिम परीक्षण रिकॉर्ड के लिए निस्तारण अवधि की तुलना SLA दिनों से करते हैं। यहाँ “निर्धारित समय-सीमा के बाद निस्तारित” व “SLA के भीतर निस्तारित” केवल पूर्ण शिकायतों के लिए हैं; लाइव खुले अतिदेय और ML जोखिम पूर्वानुमान उपलब्ध नहीं हैं।',
    },
    privacyPanel: {
      title: 'गोपनीयता सुरक्षा एवं डेटा सूचनाएँ',
      thresholdLabel: 'न्यूनतम गोपनीयता समूह',
      recordsUnit: 'रिकॉर्ड',
      maskedRecordsLabel: 'पहचान-संरक्षित रिकॉर्ड',
      suppressedGroupsLabel: 'छिपाए गए भौगोलिक समूह',
      warningsTitle: 'डेटा सूचनाएँ एवं चेतावनियाँ',
      excludedFieldsLabel: 'हटाए गए निजी व विवरण फ़ील्ड',
      semanticsTitle: 'तिथि फ़िल्टर व्याख्या',
      semanticsText:
        'मासिक प्रवृत्तियाँ Asia/Kolkata में घटना की तिथि के अनुसार दर्ज और निस्तारित शिकायतें गिनती हैं (पूर्ववर्ती मामलों के निस्तारण सहित)। KPI कार्ड, विभाग, स्थान, श्रेणी और SLA आँकड़े चयनित तिथि अवधि में दर्ज शिकायतों को दर्शाते हैं।',
      narrowSuppressedBanner:
        'न्यूनतम गोपनीयता समूह सीमा से कम संख्या होने के कारण कुछ समग्र आँकड़े गोपनीयता हेतु छिपाए गए हैं।',
      noticeNoPii:
        'सभी नागरिक पहचानकर्ता, सत्र ID, शिकायत संदर्भ संख्या और विस्तृत पाठ विवरण बाहर रखे गए हैं।',
      noticeRareOmitted:
        'न्यूनतम सीमा से कम संख्या वाले और पहचान-संरक्षित स्थान फ़िल्टर विकल्पों में नहीं दिखाए जाते।',
      noticeMaskedPrefix: 'पहचान-संरक्षित रिकॉर्ड इस समूह में जोड़े गए:',
      noticeDeptScopePrefix: 'सर्वर-स्तरीय विभागीय सीमा लागू:',
      noticeComplementary:
        'किसी एकल छोटे समूह की गणना अनुमान से रोकने हेतु पूरक संरक्षण लागू किया गया है।',
      noticeResidualRisk:
        'शेष जोखिम सूचना: समूह संरक्षण एकल तालिका में पहचान रोकता है, पर बार-बार ओवरलैपिंग प्रश्नों के विरुद्ध पूर्ण अनामत्व की गारंटी नहीं देता।',
    },
    knownWarnings: {
      previewFixture:
        'कृत्रिम प्रीव्यू डेटा: यहाँ दिखाए गए आँकड़े केवल लेआउट जाँच हेतु स्थिर परीक्षण डेटा हैं।',
      syntheticDemo:
        'कृत्रिम परीक्षण डेटा (SYNTHETIC_DEMO): ये ऐतिहासिक रिकॉर्ड हैकथॉन परीक्षण डेटा हैं और वास्तविक नागरिक परिणाम नहीं हैं।',
      fallbackSla:
        'कुछ SLA जोखिम पूर्वानुमान प्रशिक्षित ML मॉडल के बजाय निर्धारणात्मक फ़ॉलबैक नियमों से उत्पन्न हुए हैं।',
      emptyLive: 'वर्तमान फ़िल्टर से कोई लाइव शिकायत रिकॉर्ड मेल नहीं खाता।',
      nonCanonicalPrefix: 'गैर-मानक स्थिति मान पाए गए और "अन्य" में समूहित किए गए:',
    },
    states: {
      loadingTitle: 'विश्लेषण डेटा लोड हो रहा है...',
      loadingSubtitle: 'एनालिटिक्स API से केवल-पठन समग्र डेटा प्राप्त किया जा रहा है।',
      emptyTitle: 'कोई मेल खाने वाली शिकायत नहीं मिली',
      emptySubtitle: 'वर्तमान फ़िल्टर से कोई रिकॉर्ड नहीं मिला। कृपया तिथि या फ़िल्टर बदलें।',
      unauthorizedTitle: 'प्रमाणीकरण आवश्यक (401)',
      unauthorizedSubtitle: 'शिकायत विश्लेषण देखने के लिए अधिकृत खाते से साइन इन करें।',
      forbiddenTitle: 'पहुँच प्रतिबंधित (403)',
      forbiddenSubtitle: 'आपकी भूमिका या विभाग को इस विश्लेषण दृश्य की अनुमति नहीं है।',
      unavailableTitle: 'एनालिटिक्स API अनुपलब्ध',
      unavailableSubtitle: 'बैकएंड से संपर्क नहीं हो सका। कोई नकली या डेमो आँकड़े नहीं दिखाए जाते।',
      errorTitle: 'विश्लेषण लोड करने में असमर्थ',
      retryBtn: 'पुनः प्रयास करें',
      signInBtn: 'साइन इन करें',
      partialDataNotice: 'आंशिक डेटा सूचना: कुछ मान उपलब्ध नहीं हैं या SLA आधार अनुपस्थित है।',
    },
    preview: {
      badge: 'डेव प्रीव्यू',
      scenarioLabel: 'परिदृश्य',
      scenarioNormal: 'सिम्युलेटेड लाइव-फ़ॉर्मेट (स्थिर डेटा)',
      scenarioSynthetic: 'कृत्रिम संग्रह (स्थिर डेटा)',
      scenarioSuppressed: 'गोपनीयता संरक्षित (<5)',
      scenarioEmpty: 'खाली परिणाम',
      scenarioUnauthorized: '401 अनधिकृत',
      scenarioForbidden: '403 प्रतिबंधित',
      scenarioUnavailable: 'API अनुपलब्ध',
      scenarioLoading: 'लोडिंग स्केलेटन',
      themeToLight: 'लाइट',
      themeToDark: 'डार्क',
      themeAria: 'प्रीव्यू थीम बदलें',
      languageAria: 'प्रीव्यू भाषा',
      bannerTitle: 'कृत्रिम परीक्षण डेटा — वास्तविक डेटा नहीं',
      bannerShort: 'केवल स्थिर परीक्षण डेटा। व्यक्तिगत फ़िल्टर व CSV के लिए बैकएंड कनेक्शन आवश्यक है।',
      bannerDetailsBtn: 'विवरण',
      bannerHideBtn: 'छिपाएँ',
      bannerFull:
        'यहाँ “लाइव परिचालन डेटा” मोड सिम्युलेटेड लाइव-फ़ॉर्मेट स्थिर फ़िक्सचर दिखाता है (वास्तविक नागरिक रिकॉर्ड नहीं)। केवल डेटासेट बदलने पर फ़िक्सचर बदलता है। व्यक्तिगत फ़िल्टर (विभाग, श्रेणी, तालुका, इलाका, तिथि, स्थिति) के अनुसार अद्यतन आँकड़े व CSV निर्यात कनेक्टेड FastAPI बैकएंड से ही मिलेंगे।',
      liveFormatBadge: 'सिम्युलेटेड लाइव-फ़ॉर्मेट (स्थिर परीक्षण डेटा)',
      syntheticFormatBadge: 'कृत्रिम ऐतिहासिक संग्रह (स्थिर परीक्षण डेटा)',
      totalKpiSub: 'स्थिर प्रीव्यू डेटा (फ़िल्टर से पुनः गणना नहीं होती)',
      datasetLiveBtn: 'सिम्युलेटेड लाइव-फ़ॉर्मेट',
      datasetSyntheticBtn: 'कृत्रिम संग्रह (डेमो)',
      filterStaticNote:
        'स्थिर प्रीव्यू मोड में व्यक्तिगत फ़िल्टर लागू नहीं होते; वास्तविक फ़िल्टर किए गए आँकड़ों के लिए FastAPI बैकएंड जोड़ें।',
    },
  },
  mr: {
    locale: 'mr-IN',
    headerEyebrow: 'जिल्हा प्रशासन · विश्लेषण आणि नियंत्रण',
    title: 'तक्रार विश्लेषण व नियंत्रण डॅशबोर्ड',
    subtitle:
      'तक्रारींची संख्या, विभागनिहाय कार्यभार, भौगोलिक वितरण, SLA पालन आणि मासिक निराकरण प्रवृत्तींचा केवळ-वाचन समग्र आढावा.',
    datasetLive: 'थेट परिचालन डेटा',
    datasetSynthetic: 'कृत्रिम ऐतिहासिक संग्रह (डेमो)',
    datasetBannerSynthetic:
      'आपण कृत्रिम चाचणी डेटा (SYNTHETIC_DEMO) पाहत आहात. या नोंदी वास्तविक नागरिकांचे परिणाम नाहीत आणि थेट परिचालन आकडेवारीपासून पूर्णपणे वेगळ्या आहेत.',
    timezoneLabel: 'वेळ क्षेत्र',
    dateRangeAll: 'सर्व उपलब्ध तारखा',
    dateRangeStart: 'सुरुवात',
    dateRangeLatest: 'नवीनतम',
    asOfLabel: 'मूल्यांकन वेळ',
    refreshBtn: 'रीफ्रेश',
    exportBtn: 'CSV निर्यात',
    exportingBtn: 'CSV तयार होत आहे...',
    exportAllOption: 'संपूर्ण अहवाल (सर्व विभाग)',
    exportSections: {
      summary: 'एकूण सारांश',
      departments: 'विभागनिहाय आकडेवारी',
      statuses: 'स्थिती तपशील',
      talukas: 'तालुकानिहाय वितरण',
      localities: 'परिसरनिहाय वितरण',
      categories: 'वर्गवारीनुसार वितरण',
      monthly_trends: 'मासिक प्रवृत्ती',
      sla_performance: 'SLA कामगिरी',
    },
    exportError: 'विश्लेषण एंडपॉइंटवरून CSV निर्यात करता आली नाही.',
    exportSuccessPrefix: 'समग्र अहवाल निर्यात केला:',
    filters: {
      toolbarLabel: 'विश्लेषण फिल्टर',
      showFiltersBtn: 'फिल्टर दाखवा',
      hideFiltersBtn: 'फिल्टर लपवा',
      dataset: 'डेटासेट',
      dateFrom: 'सुरुवातीची तारीख',
      dateTo: 'शेवटची तारीख',
      department: 'विभाग',
      category: 'वर्गवारी',
      taluka: 'तालुका',
      locality: 'परिसर',
      status: 'स्थिती',
      allDepartments: 'सर्व विभाग',
      allCategories: 'सर्व वर्गवारी',
      allTalukas: 'सर्व तालुके',
      allLocalities: 'सर्व परिसर',
      allStatuses: 'सर्व स्थिती',
      unassignedDept: 'नेमून दिलेले नाही (मानवी पुनरावलोकन)',
      unresolvedCat: 'अनिश्चित (मानवी पुनरावलोकन)',
      applyBtn: 'फिल्टर लागू करा',
      resetBtn: 'रीसेट',
      invalidDateRange: 'सुरुवातीची तारीख शेवटच्या तारखेपेक्षा आधी किंवा समान असावी.',
      activeFiltersLabel: 'सक्रिय',
      noActiveFilters: 'कोणताही फिल्टर लागू नाही',
      deptScopedBadge: 'विभागीय मर्यादा लागू',
    },
    kpis: {
      regionLabel: 'मुख्य तक्रार कामगिरी निर्देशक',
      totalTitle: 'एकूण तक्रारी',
      totalSub: 'निवडलेल्या फिल्टरशी जुळणाऱ्या तक्रारी',
      pendingTitle: 'प्रलंबित तक्रारी',
      pendingSub: 'सक्रिय उघड्या स्थिती',
      resolvedTitle: 'निकाली काढलेल्या तक्रारी',
      resolvedSub: 'पूर्ण झालेली प्रकरणे (निकाली व बंद)',
      otherLabel: 'इतर स्थिती',
      overdueTitle: 'पुष्ट कालबाह्य प्रकरणे',
      overdueBadge: 'प्रत्यक्ष उल्लंघन',
      overdueSubOpen: 'मुदत उलटलेली उघडी प्रकरणे',
      overdueSubResolved: 'उशिरा निकाली',
      overdueTitleHistorical: 'निर्धारित कालमर्यादेनंतर निकाली काढलेल्या तक्रारी',
      overdueBadgeHistorical: 'ऐतिहासिक SLA',
      overdueSubHistorical: 'SLA दिवसांनंतर निकाली काढलेल्या पूर्ण तक्रारी',
      overdueWithinSlaShort: 'SLA मर्यादेत',
      atRiskTitle: 'अंदाजित जोखीम प्रकरणे',
      atRiskBadge: 'सल्लागार ML · मुदतीपूर्वी',
      atRiskSub: 'मुदतीपूर्वी उच्च/गंभीर जोखीम',
      atRiskUnavailable: 'उपलब्ध नाही (ऐतिहासिक संग्रह)',
      suppressedLabel: 'गोपनीयतेसाठी लपवलेले',
      notAvailable: 'उपलब्ध नाही',
    },
    charts: {
      viewChart: 'तक्ता',
      viewTable: 'सारणी',
      monthlyTitle: 'मासिक तक्रारी व निराकरण',
      monthlySubtitle: 'Asia/Kolkata मधील घटना-तारीख गणना (पूर्वीच्या तक्रारींच्या निराकरणासह)',
      monthlyModeAria: 'मासिक प्रवृत्ती प्रदर्शन मोड',
      monthlyHoverHint: 'अचूक संख्या व निव्वळ बदल पाहण्यासाठी कोणत्याही महिन्यावर टॅप, होवर किंवा फोकस करा.',
      chartScrollHint: 'सर्व महिने पाहण्यासाठी डावी-उजवीकडे स्क्रोल करा',
      submissions: 'नोंदवलेल्या तक्रारी',
      resolutions: 'निराकरण',
      netChange: 'निव्वळ प्रलंबित बदल',
      departmentTitle: 'विभागनिहाय कार्यभार व स्थिती तपशील',
      departmentSubtitle: 'सर्व अधिकृत विभाग समाविष्ट (शून्य प्रकरणांचे विभाग जतन)',
      deptModeAria: 'विभाग प्रदर्शन मोड',
      statusTitle: 'स्थिती वितरण',
      statusSubtitle: 'अचूक स्थिती गणना — कोणतीही स्थिती बदलली किंवा वगळली नाही',
      statusModeAria: 'स्थिती प्रदर्शन मोड',
      statusGroupingLive:
        'थेट समूहीकरण: प्रलंबित मध्ये सादर केलेली, वर्गीकृत, नेमून दिलेली, प्रगतीपथावर, नागरिकांच्या माहितीची प्रतीक्षा आणि मानवी पुनरावलोकनासाठी यांचा समावेश आहे. निकाली मध्ये निराकरण झाले आणि बंद केली यांचा समावेश आहे. इतर मध्ये गैर-मानक स्थिती ठेवल्या जातात.',
      statusGroupingHistorical:
        'ऐतिहासिक संग्रह समूहीकरण: प्रलंबित मध्ये सादर केलेली आणि प्रगतीपथावर यांचा समावेश आहे. निकाली मध्ये निराकरण झाले आणि बंद केली यांचा समावेश आहे. इतर मध्ये गैर-मानक स्थिती ठेवल्या जातात.',
      locationTitle: 'भौगोलिक वितरण',
      locationSubtitle: 'लहान गटांसाठी गोपनीयता संरक्षणासह तालुका व परिसर गणना',
      geoLevelAria: 'भौगोलिक स्तर',
      locationModeAria: 'स्थान प्रदर्शन मोड',
      talukaTab: 'तालुका',
      localityTab: 'परिसर',
      categoryTitle: 'वर्गवारीनुसार वितरण',
      categorySubtitle: 'निवडलेल्या कालावधीतील सर्वाधिक वारंवार वर्गवारी',
      categoryModeAria: 'वर्गवारी प्रदर्शन मोड',
      noDataInSection: 'सक्रिय फिल्टरसाठी या विभागात नोंदी उपलब्ध नाहीत.',
      protectedLocationTag: 'संरक्षित',
      protectedLocationLabel: 'संरक्षित (ओळख गोपनीय)',
      unspecifiedLabel: 'अनिर्दिष्ट',
      complementaryTag: 'पूरक संरक्षण',
      suppressedTag: 'गोपनीयतेसाठी लपवलेले',
    },
    statusGroups: {
      pending: 'प्रलंबित',
      resolved: 'निकाली',
      other: 'इतर',
    },
    statusLabels: {
      DRAFT: 'मसुदा',
      SUBMITTED: 'सादर केलेली',
      TRIAGED: 'वर्गीकृत',
      ASSIGNED: 'नेमून दिलेली',
      IN_PROGRESS: 'प्रगतीपथावर',
      WAITING_FOR_CITIZEN: 'नागरिकांच्या माहितीची प्रतीक्षा',
      HUMAN_REVIEW: 'मानवी पुनरावलोकनासाठी',
      RESOLVED: 'निराकरण झाले',
      CLOSED: 'बंद केली',
      Submitted: 'सादर केलेली',
      'In Progress': 'प्रगतीपथावर',
      Resolved: 'निराकरण झाले',
      Closed: 'बंद केली',
    } as Record<string, string>,
    riskBandLabels: {
      LOW: 'कमी',
      MEDIUM: 'मध्यम',
      HIGH: 'उच्च',
      CRITICAL: 'गंभीर',
    } as Record<string, string>,
    departmentLabels: {
      // Official 20 departments from data/raw/department_directory.csv (display-only)
      'Public Works Department': 'सार्वजनिक बांधकाम विभाग',
      'Water Supply Department': 'पाणीपुरवठा विभाग',
      'Sanitation Department': 'स्वच्छता विभाग',
      'Public Health Department': 'सार्वजनिक आरोग्य विभाग',
      'Electricity Distribution Department': 'विद्युत वितरण विभाग',
      'Revenue Department': 'महसूल विभाग',
      'Rural Development Department': 'ग्रामीण विकास विभाग',
      'Municipal Administration': 'नगरपालिका प्रशासन',
      'Women and Child Development Department': 'महिला व बालविकास विभाग',
      'Social Justice Department': 'सामाजिक न्याय विभाग',
      'Education Department': 'शिक्षण विभाग',
      'Transport Department': 'परिवहन विभाग',
      'Agriculture Department': 'कृषी विभाग',
      'Animal Husbandry Department': 'पशुसंवर्धन विभाग',
      'Food and Civil Supplies Department': 'अन्न व नागरी पुरवठा विभाग',
      'Police / Public Safety Liaison': 'पोलीस / सार्वजनिक सुरक्षा संपर्क',
      'District Women Support Cell': 'जिल्हा महिला सहाय्य कक्ष',
      'District Child Protection Unit': 'जिल्हा बाल संरक्षण कक्ष',
      'Disaster Management Cell': 'आपत्ती व्यवस्थापन कक्ष',
      'District Grievance Coordination Cell': 'जिल्हा तक्रार समन्वय कक्ष',
      // Preview fixture aliases (display-only)
      'Water Supply & Sanitation': 'पाणीपुरवठा व स्वच्छता',
      'Public Works & Roads': 'सार्वजनिक बांधकाम व रस्ते',
      'Electricity & Street Lighting': 'विद्युत व पथदिवे',
      'Municipal Solid Waste': 'नगर घनकचरा व्यवस्थापन',
      'Public Health & Clinics': 'सार्वजनिक आरोग्य व दवाखाने',
      'Women & Child Development (Zero Cases)': 'महिला व बालविकास (शून्य प्रकरणे)',
      'Unassigned (Pending Human Review)': 'नेमून दिलेले नाही (मानवी पुनरावलोकन)',
    } as Record<string, string>,
    categoryLabels: {
      // Official categories from data/raw/grievance_category_master.csv (display-only)
      'Roads and Infrastructure': 'रस्ते व पायाभूत सुविधा',
      'Water Supply': 'पाणीपुरवठा',
      'Sanitation and Waste': 'स्वच्छता व कचरा व्यवस्थापन',
      'Drainage and Flooding': 'सांडपाणी निचरा व पाणी साचणे',
      'Street Lighting and Electricity': 'पथदिवे व विद्युत',
      'Public Health Services': 'सार्वजनिक आरोग्य सेवा',
      'Revenue and Land Records': 'महसूल व भूमी अभिलेख',
      'Rural Civic Services': 'ग्रामीण नागरी सेवा',
      'Municipal Civic Services': 'नगर नागरी सेवा',
      'Women and Child Welfare': 'महिला व बालकल्याण',
      'Social Welfare': 'समाजकल्याण',
      Education: 'शिक्षण',
      Transport: 'परिवहन',
      Agriculture: 'कृषी',
      'Animal Husbandry': 'पशुसंवर्धन',
      'Food and Civil Supplies': 'अन्न व नागरी पुरवठा',
      'Public Safety': 'सार्वजनिक सुरक्षा',
      'Disaster Management': 'आपत्ती व्यवस्थापन',
      'District Coordination': 'जिल्हा समन्वय',
      // Preview fixture labels (display-only)
      'Roads & Drains': 'रस्ते व गटारे',
      Electricity: 'विद्युत',
      Sanitation: 'स्वच्छता',
      'Public Health': 'सार्वजनिक आरोग्य',
      'Unresolved (Pending Human Review)': 'अनिश्चित (मानवी पुनरावलोकन)',
    } as Record<string, string>,
    subcategoryLabels: {
      'Pipeline Leak & Low Pressure': 'जलवाहिनी गळती व कमी दाब',
      'Pipeline Leak': 'जलवाहिनी गळती',
      'Pothole & Surface Repair': 'खड्डे व रस्ता दुरुस्ती',
      'Pothole Repair': 'खड्डे दुरुस्ती',
      'Streetlight Outage': 'पथदिवे बंद',
      'Garbage Collection Delay': 'कचरा संकलनास विलंब',
      'Drainage & Vector Control': 'सांडपाणी निचरा व रोग नियंत्रण',
    } as Record<string, string>,
    tables: {
      scrollHint: 'सर्व स्तंभ पाहण्यासाठी डावी-उजवीकडे स्क्रोल करा',
      month: 'महिना',
      department: 'विभाग',
      total: 'एकूण',
      pending: 'प्रलंबित',
      resolved: 'निकाली',
      other: 'इतर',
      overdueOpen: 'कालबाह्य (उघडी)',
      overdueResolved: 'निर्धारित कालमर्यादेनंतर निकाली काढलेल्या तक्रारी',
      atRisk: 'अंदाजित जोखीम',
      humanReview: 'मानवी पुनरावलोकन',
      share: 'वाटा',
      status: 'स्थिती',
      group: 'गट',
      count: 'संख्या',
      taluka: 'तालुका',
      locality: 'परिसर',
      rank: 'क्रमांक',
      category: 'वर्गवारी',
      subcategory: 'उप-वर्गवारी',
      notes: 'गोपनीयता / स्थिती',
    },
    slaPanel: {
      title: 'SLA पालन व मॉडेल माहिती',
      confirmedGroup: 'पुष्ट SLA परिणाम',
      predictedGroup: 'अंदाजित जोखीम (उल्लंघनापासून वेगळे)',
      withinSlaResolved: 'SLA मर्यादेत निकाली',
      overdueResolved: 'निर्धारित कालमर्यादेनंतर निकाली काढलेल्या तक्रारी',
      overdueOpen: 'उघडी पुष्ट कालबाह्य',
      withinDeadlineOpen: 'मुदतीतील उघडी प्रकरणे',
      missingBaselineResolved: 'SLA आधार नसलेली निकाली',
      missingDueOpen: 'मुदत नसलेली उघडी प्रकरणे',
      atRiskNonOverdue: 'उच्च/गंभीर जोखीम (गैर-कालबाह्य उघडी)',
      highRiskInclOverdue: 'उच्च/गंभीर जोखीम (कालबाह्यसह, माहितीसाठी)',
      openWithoutPred: 'अंदाज नसलेली उघडी प्रकरणे',
      modelVersions: 'मॉडेल आवृत्ती',
      fallbackBadge: 'निर्धारणात्मक फॉलबॅक समाविष्ट',
      syntheticModelBadge: 'कृत्रिम इतिहासावर प्रशिक्षित मॉडेल',
      noPredictions: 'कोणतेही जतन अंदाज उपलब्ध नाहीत',
      disclaimerLive:
        'पुष्ट कालबाह्य संख्या मुदत उलटलेली उघडी प्रकरणे दर्शवते (उशिरा निकाली प्रकरणे स्वतंत्रपणे दाखवली आहेत). अंदाजित जोखीम संख्या जतन केलेल्या SLA अंदाजांवर (कृत्रिम इतिहासावर प्रशिक्षित ML मॉडेल किंवा निर्धारणात्मक फॉलबॅक) आधारित असून ती प्रत्यक्ष उल्लंघन नाही.',
      disclaimerHistorical:
        'ऐतिहासिक संग्रहाची SLA आकडेवारी केवळ पूर्ण कृत्रिम चाचणी नोंदींसाठी निराकरण कालावधीची तुलना SLA दिवसांशी करते. “निर्धारित कालमर्यादेनंतर निकाली काढलेल्या तक्रारी” व “SLA मर्यादेत निकाली” केवळ पूर्ण तक्रारींसाठी लागू आहेत; थेट उघडी कालबाह्य व ML जोखीम अंदाज उपलब्ध नाहीत.',
    },
    privacyPanel: {
      title: 'गोपनीयता संरक्षण व डेटा सूचना',
      thresholdLabel: 'न्यूनतम गोपनीयता गट',
      recordsUnit: 'नोंदी',
      maskedRecordsLabel: 'ओळख-संरक्षित नोंदी',
      suppressedGroupsLabel: 'लपवलेले भौगोलिक गट',
      warningsTitle: 'डेटा सूचना व इशारे',
      excludedFieldsLabel: 'वगळलेली वैयक्तिक व वर्णन माहिती',
      semanticsTitle: 'तारीख फिल्टर स्पष्टीकरण',
      semanticsText:
        'मासिक प्रवृत्ती Asia/Kolkata मधील घटना तारखेनुसार नोंदवलेल्या व निकाली तक्रारी मोजतात (पूर्वीच्या तक्रारींच्या निराकरणासह). KPI कार्ड, विभाग, स्थान, वर्गवारी व SLA आकडेवारी निवडलेल्या कालावधीत नोंदवलेल्या तक्रारी दर्शवते.',
      narrowSuppressedBanner:
        'न्यूनतम गोपनीयता गट मर्यादेपेक्षा संख्या कमी असल्याने काही समग्र आकडेवारी गोपनीयतेसाठी लपवली आहे.',
      noticeNoPii:
        'सर्व नागरिक ओळखकर्ता, सत्र ID, तक्रार संदर्भ क्रमांक आणि वर्णन मजकूर वगळले आहेत.',
      noticeRareOmitted:
        'न्यूनतम मर्यादेपेक्षा कमी संख्या असलेली व ओळख-संरक्षित ठिकाणे फिल्टर पर्यायांत दाखवली जात नाहीत.',
      noticeMaskedPrefix: 'ओळख-संरक्षित नोंदी या गटात एकत्रित केल्या:',
      noticeDeptScopePrefix: 'सर्व्हर-स्तरीय विभागीय मर्यादा लागू:',
      noticeComplementary:
        'एखाद्या लहान गटाची संख्या वजाबाकीने ओळखता येऊ नये म्हणून पूरक संरक्षण लागू केले आहे.',
      noticeResidualRisk:
        'उर्वरित जोखीम सूचना: गट संरक्षण एकाच सारणीतील उघड होणे कमी करते, परंतु परस्पर-व्यापी प्रश्नांविरुद्ध पूर्ण अनामत्वाची हमी देत नाही.',
    },
    knownWarnings: {
      previewFixture:
        'कृत्रिम प्रीव्यू डेटा: येथे दाखवलेली आकडेवारी केवळ लेआउट तपासणीसाठी स्थिर चाचणी डेटा आहे.',
      syntheticDemo:
        'कृत्रिम चाचणी डेटा (SYNTHETIC_DEMO): या ऐतिहासिक नोंदी हॅकाथॉन चाचणी डेटा आहेत आणि वास्तविक नागरिक परिणाम नाहीत.',
      fallbackSla:
        'काही SLA जोखीम अंदाज प्रशिक्षित ML मॉडेलऐवजी निर्धारणात्मक फॉलबॅक नियमांमधून आले आहेत.',
      emptyLive: 'सक्रिय फिल्टरशी कोणतीही थेट तक्रार नोंद जुळत नाही.',
      nonCanonicalPrefix: 'गैर-मानक स्थिती मूल्ये आढळली व "इतर" मध्ये समूहित केली:',
    },
    states: {
      loadingTitle: 'विश्लेषण डेटा लोड होत आहे...',
      loadingSubtitle: 'अ‍ॅनालिटिक्स API कडून केवळ-वाचन समग्र डेटा आणला जात आहे.',
      emptyTitle: 'जुळणाऱ्या तक्रारी आढळल्या नाहीत',
      emptySubtitle: 'सध्याच्या फिल्टरसाठी नोंदी नाहीत. कृपया तारीख किंवा फिल्टर बदला.',
      unauthorizedTitle: 'प्रमाणीकरण आवश्यक (401)',
      unauthorizedSubtitle: 'तक्रार विश्लेषण पाहण्यासाठी अधिकृत खात्याने साइन इन करा.',
      forbiddenTitle: 'प्रवेश प्रतिबंधित (403)',
      forbiddenSubtitle: 'आपल्या भूमिकेला किंवा विभागाला या विश्लेषण दृश्याची परवानगी नाही.',
      unavailableTitle: 'अ‍ॅनालिटिक्स API अनुपलब्ध',
      unavailableSubtitle: 'बॅकएंडशी संपर्क साधता आला नाही. कोणतीही बनावट किंवा डेमो आकडेवारी दाखवली जात नाही.',
      errorTitle: 'विश्लेषण लोड करता आले नाही',
      retryBtn: 'पुन्हा प्रयत्न करा',
      signInBtn: 'साइन इन करा',
      partialDataNotice: 'आंशिक डेटा सूचना: काही आकडेवारी उपलब्ध नाही किंवा SLA आधार गहाळ आहे.',
    },
    preview: {
      badge: 'डेव्ह प्रीव्यू',
      scenarioLabel: 'परिस्थिती',
      scenarioNormal: 'सिम्युलेटेड थेट-स्वरूप (स्थिर डेटा)',
      scenarioSynthetic: 'कृत्रिम संग्रह (स्थिर डेटा)',
      scenarioSuppressed: 'गोपनीयता संरक्षित (<5)',
      scenarioEmpty: 'रिकामे परिणाम',
      scenarioUnauthorized: '401 अनधिकृत',
      scenarioForbidden: '403 प्रतिबंधित',
      scenarioUnavailable: 'API अनुपलब्ध',
      scenarioLoading: 'लोडिंग स्केलेटन',
      themeToLight: 'लाईट',
      themeToDark: 'डार्क',
      themeAria: 'प्रीव्यू थीम बदला',
      languageAria: 'प्रीव्यू भाषा',
      bannerTitle: 'कृत्रिम चाचणी डेटा — प्रत्यक्ष डेटा नाही',
      bannerShort: 'केवळ स्थिर चाचणी डेटा. वैयक्तिक फिल्टर व CSV साठी बॅकएंड जोडणी आवश्यक आहे.',
      bannerDetailsBtn: 'तपशील',
      bannerHideBtn: 'लपवा',
      bannerFull:
        'येथे “थेट परिचालन डेटा” मोड सिम्युलेटेड थेट-स्वरूपातील स्थिर डेटा दाखवतो (प्रत्यक्ष नागरिक नोंदी नाहीत). केवळ डेटासेट बदलल्यावर डेटा बदलतो. वैयक्तिक फिल्टरनुसार (विभाग, वर्गवारी, तालुका, परिसर, तारीख, स्थिती) अद्ययावत आकडेवारी व CSV निर्यातीसाठी जोडलेला FastAPI बॅकएंड आवश्यक आहे.',
      liveFormatBadge: 'सिम्युलेटेड थेट-स्वरूप (स्थिर चाचणी डेटा)',
      syntheticFormatBadge: 'कृत्रिम ऐतिहासिक संग्रह (स्थिर चाचणी डेटा)',
      totalKpiSub: 'स्थिर प्रीव्यू डेटा (फिल्टरनुसार पुन्हा गणना होत नाही)',
      datasetLiveBtn: 'सिम्युलेटेड थेट-स्वरूप',
      datasetSyntheticBtn: 'कृत्रिम संग्रह (डेमो)',
      filterStaticNote:
        'स्थिर प्रीव्यू मोडमध्ये वैयक्तिक फिल्टरची गणना होत नाही; प्रत्यक्ष फिल्टर केलेल्या आकडेवारीसाठी FastAPI बॅकएंड जोडा.',
    },
  },
} as const;

export type AnalyticsCopy = (typeof ANALYTICS_COPY)['en'];

export function getAnalyticsCopy(lang: SupportedLanguage): AnalyticsCopy {
  return ANALYTICS_COPY[lang] as AnalyticsCopy;
}

/** Display-only localization for canonical backend status values (never mutates API values). */
export function localizeStatus(copy: AnalyticsCopy, rawStatus: string): string {
  return copy.statusLabels[rawStatus] ?? rawStatus;
}

/** Display-only localization for status groups ('pending' | 'resolved' | 'other'). */
export function localizeStatusGroup(copy: AnalyticsCopy, group: StatusGroup): string {
  return copy.statusGroups[group] ?? group;
}

/** Display-only localization for known sentinel and directory department names (IDs untouched). */
export function localizeDepartmentName(
  copy: AnalyticsCopy,
  departmentId: string,
  originalName: string
): string {
  if (departmentId === 'UNASSIGNED') return copy.filters.unassignedDept;
  return copy.departmentLabels[originalName] ?? originalName;
}

/** Display-only localization for known sentinel and master category names (IDs untouched). */
export function localizeCategoryName(
  copy: AnalyticsCopy,
  categoryId: string,
  originalName: string
): string {
  if (categoryId === 'UNRESOLVED') return copy.filters.unresolvedCat;
  return copy.categoryLabels[originalName] ?? originalName;
}

/** Display-only localization for known subcategory names; preserves unknown values verbatim. */
export function localizeSubcategoryName(copy: AnalyticsCopy, rawSubcategory: string): string {
  return copy.subcategoryLabels[rawSubcategory] ?? rawSubcategory;
}

/** Display-only localization for protected / unspecified location labels; preserves place names verbatim. */
export function localizeLocationText(
  copy: AnalyticsCopy,
  rawLabel: string,
  isProtected = false
): string {
  if (isProtected || rawLabel === 'Protected (Identity Masked)') {
    return copy.charts.protectedLocationLabel;
  }
  if (rawLabel === 'Unspecified') {
    return copy.charts.unspecifiedLabel;
  }
  return rawLabel;
}

/** Display-only localization for suppressed count tokens ('Suppressed' → localized); keeps '<5' intact. */
export function localizeDisplayCount(
  copy: AnalyticsCopy,
  displayVal: string,
  suppressed: boolean
): string {
  if (suppressed && displayVal === 'Suppressed') {
    return copy.kpis.suppressedLabel;
  }
  return displayVal;
}

/** Safe structured localization for known warnings only; unknown free-text preserved verbatim. */
export function localizeKnownWarning(copy: AnalyticsCopy, raw: string): string {
  if (raw.startsWith('SYNTHETIC PREVIEW FIXTURE:')) return copy.knownWarnings.previewFixture;
  if (raw.startsWith('SYNTHETIC_DEMO dataset:')) return copy.knownWarnings.syntheticDemo;
  if (raw.startsWith('Some SLA risk predictions originate from deterministic fallback')) {
    return copy.knownWarnings.fallbackSla;
  }
  if (raw === 'No live grievance records match the active filters.') {
    return copy.knownWarnings.emptyLive;
  }
  const nonCanonPrefix = 'Non-canonical status value(s) detected and grouped under "other": ';
  if (raw.startsWith(nonCanonPrefix)) {
    const tail = raw.slice(nonCanonPrefix.length).trim();
    return `${copy.knownWarnings.nonCanonicalPrefix} ${tail}`;
  }
  return raw;
}

/** Localized short month label (e.g. 'Jul 26') for chart axes using Intl.DateTimeFormat. */
export function formatMonthAxisLabel(ym: string, locale: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return ym;
  }
}

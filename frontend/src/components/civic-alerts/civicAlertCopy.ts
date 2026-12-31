import type { SupportedLanguage } from '../../types/grievance';
import type { AlertPublicProgressStatus } from '../../types/civicAlert';

export interface CivicAlertCopy {
  sectionHeading: string;
  sectionSubtext: string;
  previewBadge: string;
  previewNotice: string;
  integrationPendingTitle: string;
  integrationPendingBody: string;
  loadingLabel: string;
  emptyTitle: string;
  emptyBody: string;
  errorTitle: string;
  retryBtn: string;
  authRequiredTitle: string;
  authRequiredBody: string;
  subscribeTitle: string;
  subscribeBody: string;
  talukaLabel: string;
  talukaPlaceholder: string;
  localityLabel: string;
  localityPlaceholder: string;
  subscribeBtn: string;
  subscribingBtn: string;
  subscribeError: string;
  manageLocalityBtn: string;
  affectedBtn: string;
  affectedPendingBtn: string;
  affectedDoneBadge: string;
  affectedRegisteredMsg: string;
  affectedAlreadyMsg: string;
  affectedUnavailableMsg: string;
  affectedRetryMsg: string;
  affectedCountSuffix: string;
  trackBtn: string;
  rightToComplainNote: string;
  fileIndividualLink: string;
  updatedPrefix: string;
  departmentPrefix: string;
  progressTitle: string;
  progressCloseBtn: string;
  progressLoading: string;
  progressError: string;
  progressEmptyUpdates: string;
  repairNotVerifiedNote: string;
  repairVerifiedNote: string;
  resolutionNoteLabel: string;
  unavailableAlertBadge: string;
  statusLabels: Record<AlertPublicProgressStatus, string>;
}

const EN: CivicAlertCopy = {
  sectionHeading: 'Important Civic Update',
  sectionSubtext: 'Verified public advisories for your subscribed locality.',
  previewBadge: 'Dev Preview · Synthetic Fixtures',
  previewNotice:
    'Displaying clearly labelled synthetic preview records strictly for local UI inspection. Production views never display invented alerts.',
  integrationPendingTitle: 'Civic alerts live sync pending (Phase 5)',
  integrationPendingBody:
    'This Citizen Dashboard section is ready for /api/civic-alerts. Live authenticated fetching and impact registration will be connected in Phase 5; no fabricated alerts are shown here.',
  loadingLabel: 'Checking for verified civic updates in your locality…',
  emptyTitle: 'No active civic alerts for your locality',
  emptyBody: 'There are currently no approved advisories matching your subscribed area.',
  errorTitle: 'Unable to load civic updates right now',
  retryBtn: 'Try again',
  authRequiredTitle: 'Sign in required for civic updates',
  authRequiredBody: 'Please sign in again with your citizen session to view locality alerts.',
  subscribeTitle: 'Set your locality for civic updates',
  subscribeBody:
    'Enter your taluka and locality to see approved advisories near you. No GPS permission is required.',
  talukaLabel: 'Taluka',
  talukaPlaceholder: 'e.g. Nanded',
  localityLabel: 'Locality / Area',
  localityPlaceholder: 'e.g. Taroda Naka',
  subscribeBtn: 'Save locality',
  subscribingBtn: 'Saving…',
  subscribeError: 'Please enter a valid taluka and specific locality.',
  manageLocalityBtn: 'Change locality',
  affectedBtn: "I'm affected by this issue",
  affectedPendingBtn: 'Registering…',
  affectedDoneBadge: 'Your concern has been registered.',
  affectedRegisteredMsg:
    'Your concern has been registered. You do not need to file another complaint for this same issue.',
  affectedAlreadyMsg:
    'You are already registered as affected by this incident. No duplicate complaint was created.',
  affectedUnavailableMsg:
    'This alert is no longer active for new affected registrations.',
  affectedRetryMsg: 'Could not register your concern. Please try again.',
  affectedCountSuffix: 'citizens affected',
  trackBtn: 'Track existing incident',
  rightToComplainNote: 'You can still submit an individual grievance anytime if your issue differs.',
  fileIndividualLink: 'Register a grievance',
  updatedPrefix: 'Updated',
  departmentPrefix: 'Department',
  progressTitle: 'Public Incident Progress',
  progressCloseBtn: 'Close progress view',
  progressLoading: 'Loading public incident updates…',
  progressError: 'Unable to load incident progress right now.',
  progressEmptyUpdates: 'No verified public progress updates have been posted yet.',
  repairNotVerifiedNote:
    'Recorded resolution status does not confirm independent physical repair verification.',
  repairVerifiedNote: 'Physical repair was marked verified by the responsible department.',
  resolutionNoteLabel: 'Public resolution note',
  unavailableAlertBadge: 'No longer active',
  statusLabels: {
    INVESTIGATING: 'Investigation in progress',
    WORK_IN_PROGRESS: 'Work in progress',
    RESOLVED: 'Resolved',
    WITHDRAWN: 'Withdrawn',
    EXPIRED: 'Expired',
  },
};

const HI: CivicAlertCopy = {
  ...EN,
  sectionHeading: 'महत्वपूर्ण नागरिक सूचना',
  sectionSubtext: 'आपके चुने हुए इलाके के लिए सत्यापित सार्वजनिक सूचनाएं।',
  previewBadge: 'डेव प्रीव्यू · सिंथेटिक डेटा',
  loadingLabel: 'आपके इलाके के लिए नागरिक सूचनाएं जांची जा रही हैं…',
  emptyTitle: 'आपके इलाके में कोई सक्रिय नागरिक सूचना नहीं है',
  emptyBody: 'अभी आपके चुने हुए क्षेत्र के लिए कोई स्वीकृत सूचना उपलब्ध नहीं है।',
  errorTitle: 'अभी नागरिक सूचनाएं लोड नहीं हो सकीं',
  retryBtn: 'पुनः प्रयास करें',
  authRequiredTitle: 'सूचनाएं देखने के लिए साइन इन आवश्यक है',
  authRequiredBody: 'कृपया अपने नागरिक सत्र से दोबारा साइन इन करें।',
  subscribeTitle: 'नागरिक सूचनाओं के लिए अपना इलाका चुनें',
  subscribeBody:
    'अपने क्षेत्र की स्वीकृत सूचनाएं देखने के लिए तालुका और इलाका दर्ज करें। GPS की आवश्यकता नहीं है।',
  talukaLabel: 'तालुका',
  localityLabel: 'इलाका / क्षेत्र',
  subscribeBtn: 'इलाका सहेजें',
  subscribingBtn: 'सहेजा जा रहा है…',
  subscribeError: 'कृपया सही तालुका और स्पष्ट इलाका दर्ज करें।',
  manageLocalityBtn: 'इलाका बदलें',
  affectedBtn: 'मैं इस समस्या से प्रभावित हूँ',
  affectedPendingBtn: 'दर्ज किया जा रहा है…',
  affectedDoneBadge: 'आपकी समस्या दर्ज कर ली गई है।',
  affectedRegisteredMsg:
    'आपकी समस्या दर्ज कर ली गई है। इसी घटना के लिए अलग शिकायत दर्ज करने की आवश्यकता नहीं है।',
  affectedAlreadyMsg:
    'आप इस घटना से प्रभावित के रूप में पहले ही दर्ज हैं। कोई अतिरिक्त शिकायत नहीं बनाई गई।',
  affectedUnavailableMsg: 'यह सूचना अब नए पंजीकरण के लिए सक्रिय नहीं है।',
  affectedRetryMsg: 'दर्ज करने में समस्या आई। कृपया पुनः प्रयास करें।',
  affectedCountSuffix: 'नागरिक प्रभावित',
  trackBtn: 'मौजूदा घटना की स्थिति देखें',
  rightToComplainNote: 'यदि आपकी समस्या अलग है तो आप कभी भी व्यक्तिगत शिकायत दर्ज कर सकते हैं।',
  fileIndividualLink: 'नई शिकायत दर्ज करें',
  updatedPrefix: 'अपडेट',
  departmentPrefix: 'विभाग',
  progressTitle: 'सार्वजनिक घटना की प्रगति',
  progressCloseBtn: 'बंद करें',
  progressLoading: 'प्रगति जानकारी लोड हो रही है…',
  progressError: 'अभी प्रगति जानकारी उपलब्ध नहीं है।',
  progressEmptyUpdates: 'अभी तक कोई सत्यापित सार्वजनिक अपडेट दर्ज नहीं है।',
  resolutionNoteLabel: 'सार्वजनिक समाधान नोट',
  unavailableAlertBadge: 'अब सक्रिय नहीं',
  statusLabels: {
    INVESTIGATING: 'जांच जारी है',
    WORK_IN_PROGRESS: 'कार्य प्रगति पर है',
    RESOLVED: 'समाधान हो गया',
    WITHDRAWN: 'वापस लिया गया',
    EXPIRED: 'समय सीमा समाप्त',
  },
};

const MR: CivicAlertCopy = {
  ...EN,
  sectionHeading: 'महत्त्वाची नागरी सूचना',
  sectionSubtext: 'तुमच्या निवडलेल्या परिसरासाठी प्रमाणित सार्वजनिक सूचना.',
  previewBadge: 'डेव्ह प्रीव्ह्यू · सिंथेटिक डेटा',
  loadingLabel: 'तुमच्या परिसरातील नागरी सूचना तपासत आहोत…',
  emptyTitle: 'तुमच्या परिसरासाठी कोणतीही सक्रिय नागरी सूचना नाही',
  emptyBody: 'सध्या तुमच्या निवडलेल्या भागासाठी कोणतीही मंजूर सूचना उपलब्ध नाही.',
  errorTitle: 'सध्या नागरी सूचना लोड करता आल्या नाहीत',
  retryBtn: 'पुन्हा प्रयत्न करा',
  authRequiredTitle: 'सूचना पाहण्यासाठी साइन इन आवश्यक आहे',
  authRequiredBody: 'कृपया तुमच्या नागरिक सत्राने पुन्हा साइन इन करा.',
  subscribeTitle: 'नागरी सूचनांसाठी तुमचा परिसर निवडा',
  subscribeBody:
    'तुमच्या भागातील मंजूर सूचना पाहण्यासाठी तालुका आणि परिसर नोंदवा. GPS परवानगीची गरज नाही.',
  talukaLabel: 'तालुका',
  localityLabel: 'परिसर / भाग',
  subscribeBtn: 'परिसर जतन करा',
  subscribingBtn: 'जतन होत आहे…',
  subscribeError: 'कृपया योग्य तालुका आणि स्पष्ट परिसर नोंदवा.',
  manageLocalityBtn: 'परिसर बदला',
  affectedBtn: 'मलाही या समस्येचा त्रास होत आहे',
  affectedPendingBtn: 'नोंद होत आहे…',
  affectedDoneBadge: 'तुमची नोंद झाली आहे.',
  affectedRegisteredMsg:
    'तुमची नोंद झाली आहे. याच घटनेसाठी वेगळी तक्रार नोंदवण्याची आवश्यकता नाही.',
  affectedAlreadyMsg:
    'तुमची या घटनेसाठी आधीच नोंद झालेली आहे. नवीन तक्रार तयार केली नाही.',
  affectedUnavailableMsg: 'ही सूचना आता नवीन नोंदीसाठी सक्रिय नाही.',
  affectedRetryMsg: 'नोंद करता आली नाही. कृपया पुन्हा प्रयत्न करा.',
  affectedCountSuffix: 'नागरिक प्रभावित',
  trackBtn: 'विद्यमान घटनेची स्थिती पहा',
  rightToComplainNote: 'तुमची समस्या वेगळी असल्यास तुम्ही केव्हाही स्वतंत्र तक्रार नोंदवू शकता.',
  fileIndividualLink: 'स्वतंत्र तक्रार नोंदवा',
  updatedPrefix: 'अद्यतन',
  departmentPrefix: 'विभाग',
  progressTitle: 'सार्वजनिक घटनेची प्रगती',
  progressCloseBtn: 'बंद करा',
  progressLoading: 'प्रगती माहिती लोड होत आहे…',
  progressError: 'सध्या प्रगती माहिती उपलब्ध नाही.',
  progressEmptyUpdates: 'अद्याप कोणतेही प्रमाणित सार्वजनिक अद्यतन उपलब्ध नाही.',
  resolutionNoteLabel: 'सार्वजनिक निराकरण नोंद',
  unavailableAlertBadge: 'आता सक्रिय नाही',
  statusLabels: {
    INVESTIGATING: 'तपासणी सुरू आहे',
    WORK_IN_PROGRESS: 'काम सुरू आहे',
    RESOLVED: 'निराकरण झाले',
    WITHDRAWN: 'मागे घेतले',
    EXPIRED: 'मुदत संपली',
  },
};

export const CIVIC_ALERT_COPY: Record<SupportedLanguage, CivicAlertCopy> = {
  en: EN,
  hi: HI,
  mr: MR,
};

export interface StaffCivicAlertCopy {
  navLabel: string;
  pageEyebrow: string;
  pageTitle: string;
  pageSubtitle: string;
  scopeBadgePrefix: string;
  districtWideScope: string;
  approvalNoticeSupervisor: string;
  approvalNoticeOfficer: string;
  refreshBtn: string;
  tabAlerts: string;
  tabEligible: string;
  includeIneligibleLabel: string;
  statusFilterLabel: string;
  allStatusesOption: string;
  emptyAlertsTitle: string;
  emptyAlertsBody: string;
  emptyEligibleTitle: string;
  emptyEligibleBody: string;
  draftAlertBtn: string;
  draftWithAiLabel: string;
  submitOnCreateLabel: string;
  customTitleLabel: string;
  customSummaryLabel: string;
  createDraftBtn: string;
  creatingDraftBtn: string;
  submitApprovalBtn: string;
  approvePublishBtn: string;
  postProgressBtn: string;
  withdrawBtn: string;
  viewPublicBtn: string;
  cancelBtn: string;
  confirmPublishBtn: string;
  confirmWithdrawBtn: string;
  progressStatusLabel: string;
  progressMessageLabel: string;
  progressMessagePlaceholder: string;
  physicalRepairVerifiedLabel: string;
  saveProgressBtn: string;
  withdrawReasonLabel: string;
  withdrawReasonPlaceholder: string;
  affectedLabel: string;
  proposedByLabel: string;
  approvedByLabel: string;
  sourceLabel: string;
  eligibleBadge: string;
  ineligibleBadge: string;
  alreadyHasAlertBadge: string;
  linkedTicketsLabel: string;
  distinctSessionsLabel: string;
  unresolvedLabel: string;
  authRequiredTitle: string;
  authRequiredBody: string;
  signInBtn: string;
  lifecycleLabels: Record<
    'DRAFT' | 'PENDING_APPROVAL' | 'PUBLISHED' | 'RESOLVED' | 'WITHDRAWN' | 'EXPIRED',
    string
  >;
}

const STAFF_EN: StaffCivicAlertCopy = {
  navLabel: 'Civic Alerts',
  pageEyebrow: 'Zero-Complaint Proactive Communication',
  pageTitle: 'Civic Alerts Command & Publication',
  pageSubtitle:
    'Detect shared civic infrastructure incidents, prepare PII-safe public advisories, approve publication, and post verified repair updates without modifying individual grievance SLAs.',
  scopeBadgePrefix: 'Department Scope',
  districtWideScope: 'District-Wide Oversight',
  approvalNoticeSupervisor:
    'Supervisor Authority: You can draft, approve & publish advisories, update verified public progress, or withdraw alerts.',
  approvalNoticeOfficer:
    'Officer Scope: You can prepare drafts, submit advisories for supervisor approval, and post verified repair progress. Publication and withdrawal require Supervisor approval.',
  refreshBtn: 'Refresh Queue',
  tabAlerts: 'Advisories Queue',
  tabEligible: 'Eligible Incidents',
  includeIneligibleLabel: 'Show ineligible incidents',
  statusFilterLabel: 'Lifecycle Filter',
  allStatusesOption: 'All statuses',
  emptyAlertsTitle: 'No civic advisories in this queue',
  emptyAlertsBody:
    'Check Eligible Incidents to prepare a PII-safe advisory for a shared locality incident.',
  emptyEligibleTitle: 'No eligible shared civic incidents found',
  emptyEligibleBody:
    'Only non-sensitive, locality-verified civic incidents qualify for public advisories.',
  draftAlertBtn: 'Draft Advisory',
  draftWithAiLabel: 'Use structured AI advisory copy (deterministic fallback on outage)',
  submitOnCreateLabel: 'Submit immediately for Supervisor approval',
  customTitleLabel: 'Optional custom public title (5–180 chars)',
  customSummaryLabel: 'Optional custom public summary (15–450 chars)',
  createDraftBtn: 'Create Advisory Draft',
  creatingDraftBtn: 'Creating Draft…',
  submitApprovalBtn: 'Submit for Approval',
  approvePublishBtn: 'Approve & Publish',
  postProgressBtn: 'Post Public Update',
  withdrawBtn: 'Withdraw Alert',
  viewPublicBtn: 'Public Progress',
  cancelBtn: 'Cancel',
  confirmPublishBtn: 'Publish Public Alert',
  confirmWithdrawBtn: 'Confirm Withdrawal',
  progressStatusLabel: 'Public Progress Stage',
  progressMessageLabel: 'Verified Public Update Message (no citizen PII or internal notes)',
  progressMessagePlaceholder: 'e.g. Feeder valve isolated; repair crew on site.',
  physicalRepairVerifiedLabel: 'Mark physical repair independently verified by department',
  saveProgressBtn: 'Publish Update',
  withdrawReasonLabel: 'Withdrawal Reason (audited, min 5 chars)',
  withdrawReasonPlaceholder: 'e.g. Superseded by repaired feeder line / misclassified incident.',
  affectedLabel: 'Affected Citizens',
  proposedByLabel: 'Prepared By',
  approvedByLabel: 'Approved By',
  sourceLabel: 'Draft Source',
  eligibleBadge: 'Eligible',
  ineligibleBadge: 'Ineligible',
  alreadyHasAlertBadge: 'Advisory Exists',
  linkedTicketsLabel: 'Linked Grievances',
  distinctSessionsLabel: 'Distinct Citizens',
  unresolvedLabel: 'Unresolved',
  authRequiredTitle: 'Authorized Staff Sign-In Required',
  authRequiredBody: 'Sign in with an Officer or Supervisor session to manage civic advisories.',
  signInBtn: 'Staff Sign In',
  lifecycleLabels: {
    DRAFT: 'Draft',
    PENDING_APPROVAL: 'Pending Approval',
    PUBLISHED: 'Published',
    RESOLVED: 'Resolved',
    WITHDRAWN: 'Withdrawn',
    EXPIRED: 'Expired',
  },
};

const STAFF_HI: StaffCivicAlertCopy = {
  ...STAFF_EN,
  navLabel: 'नागरिक सूचनाएं',
  pageEyebrow: 'सक्रिय जन-संचार प्रणाली',
  pageTitle: 'नागरिक सूचना प्रबंधन एवं प्रकाशन',
  pageSubtitle:
    'साझा नागरिक बुनियादी ढांचा घटनाओं की पहचान करें, PII-मुक्त सार्वजनिक सूचना तैयार करें, स्वीकृति दें और सत्यापित प्रगति साझा करें।',
  scopeBadgePrefix: 'विभाग सीमा',
  districtWideScope: 'जिला-स्तरीय निगरानी',
  approvalNoticeSupervisor:
    'पर्यवेक्षक अधिकार: आप ड्राफ्ट बना सकते हैं, सूचना स्वीकृत व प्रकाशित कर सकते हैं, प्रगति जोड़ सकते हैं या सूचना वापस ले सकते हैं।',
  approvalNoticeOfficer:
    'अधिकारी अधिकार: आप ड्राफ्ट तैयार कर सकते हैं, पर्यवेक्षक स्वीकृति हेतु भेज सकते हैं और सत्यापित प्रगति जोड़ सकते हैं।',
  refreshBtn: 'रीफ़्रेश करें',
  tabAlerts: 'सूचना कतार',
  tabEligible: 'पात्र घटनाएं',
  includeIneligibleLabel: 'अपात्र घटनाएं भी दिखाएं',
  statusFilterLabel: 'स्थिति फ़िल्टर',
  allStatusesOption: 'सभी स्थितियां',
  emptyAlertsTitle: 'इस कतार में कोई नागरिक सूचना नहीं है',
  emptyAlertsBody: 'साझा क्षेत्रीय घटना के लिए सूचना तैयार करने हेतु "पात्र घटनाएं" देखें।',
  emptyEligibleTitle: 'कोई पात्र साझा नागरिक घटना नहीं मिली',
  emptyEligibleBody: 'केवल गैर-संवेदनशील और स्थान-सत्यापित नागरिक घटनाएं ही सार्वजनिक सूचना के योग्य हैं।',
  draftAlertBtn: 'सूचना ड्राफ्ट बनाएं',
  draftWithAiLabel: 'AI द्वारा संरचित सार्वजनिक सूचना मसौदा तैयार करें',
  submitOnCreateLabel: 'तुरंत पर्यवेक्षक स्वीकृति के लिए भेजें',
  createDraftBtn: 'ड्राफ्ट सहेजें',
  creatingDraftBtn: 'ड्राफ्ट बन रहा है…',
  submitApprovalBtn: 'स्वीकृति के लिए भेजें',
  approvePublishBtn: 'स्वीकृत व प्रकाशित करें',
  postProgressBtn: 'सार्वजनिक प्रगति जोड़ें',
  withdrawBtn: 'सूचना वापस लें',
  viewPublicBtn: 'सार्वजनिक स्थिति',
  cancelBtn: 'रद्द करें',
  confirmPublishBtn: 'सार्वजनिक सूचना प्रकाशित करें',
  confirmWithdrawBtn: 'वापसी की पुष्टि करें',
  saveProgressBtn: 'अद्यतन प्रकाशित करें',
  affectedLabel: 'प्रभावित नागरिक',
  authRequiredTitle: 'अधिकृत स्टाफ लॉगिन आवश्यक',
  authRequiredBody: 'नागरिक सूचनाएं प्रबंधित करने के लिए अधिकारी या पर्यवेक्षक के रूप में साइन इन करें।',
  signInBtn: 'स्टाफ साइन इन',
  lifecycleLabels: {
    DRAFT: 'ड्राफ्ट',
    PENDING_APPROVAL: 'स्वीकृति लंबित',
    PUBLISHED: 'प्रकाशित',
    RESOLVED: 'निराकृत',
    WITHDRAWN: 'वापस ली गई',
    EXPIRED: 'अवधि समाप्त',
  },
};

const STAFF_MR: StaffCivicAlertCopy = {
  ...STAFF_EN,
  navLabel: 'नागरी सूचना',
  pageEyebrow: 'सक्रिय जनसंपर्क प्रणाली',
  pageTitle: 'नागरी सूचना व्यवस्थापन व प्रकाशन',
  pageSubtitle:
    'सार्वजनिक नागरी समस्यांच्या घटना ओळखा, वैयक्तिक माहितीशिवाय मसुदा तयार करा, मंजुरी देऊन प्रसिद्ध करा आणि प्रमाणित प्रगती अद्यतने नोंदवा.',
  scopeBadgePrefix: 'विभाग कार्यक्षेत्र',
  districtWideScope: 'जिल्हास्तरीय देखरेख',
  approvalNoticeSupervisor:
    'पर्यवेक्षक अधिकार: तुम्ही सूचना मसुदा तयार करू शकता, मंजूर करून प्रसिद्ध करू शकता, प्रगती अद्यतन देऊ शकता किंवा सूचना मागे घेऊ शकता.',
  approvalNoticeOfficer:
    'अधिकारी अधिकार: तुम्ही मसुदा तयार करू शकता, पर्यवेक्षक मंजुरीसाठी पाठवू शकता आणि प्रमाणित प्रगती नोंदवू शकता.',
  refreshBtn: 'रिफ्रेश करा',
  tabAlerts: 'सूचना यादी',
  tabEligible: 'पात्र घटना',
  includeIneligibleLabel: 'अपात्र घटना दाखवा',
  statusFilterLabel: 'स्थिती फिल्टर',
  allStatusesOption: 'सर्व स्थिती',
  emptyAlertsTitle: 'या यादीत सध्या कोणतीही नागरी सूचना नाही',
  emptyAlertsBody: 'सार्वजनिक समस्येसाठी मसुदा तयार करण्यासाठी "पात्र घटना" पहा.',
  emptyEligibleTitle: 'पात्र सार्वजनिक नागरी घटना आढळल्या नाहीत',
  emptyEligibleBody: 'फक्त असंवेदनशील व स्थान-प्रमाणित नागरी घटनाच सार्वजनिक सूचनेसाठी पात्र ठरतात.',
  draftAlertBtn: 'सूचना मसुदा तयार करा',
  draftWithAiLabel: 'AI सहाय्याने संरचित सार्वजनिक मसुदा तयार करा',
  submitOnCreateLabel: 'लगेच पर्यवेक्षक मंजुरीसाठी पाठवा',
  createDraftBtn: 'मसुदा जतन करा',
  creatingDraftBtn: 'मसुदा तयार होत आहे…',
  submitApprovalBtn: 'मंजुरीसाठी पाठवा',
  approvePublishBtn: 'मंजूर व प्रसिद्ध करा',
  postProgressBtn: 'सार्वजनिक प्रगती नोंदवा',
  withdrawBtn: 'सूचना मागे घ्या',
  viewPublicBtn: 'सार्वजनिक प्रगती',
  cancelBtn: 'रद्द करा',
  confirmPublishBtn: 'सार्वजनिक सूचना प्रसिद्ध करा',
  confirmWithdrawBtn: 'मागे घेण्याची पुष्टी करा',
  saveProgressBtn: 'अद्यतन प्रसिद्ध करा',
  affectedLabel: 'प्रभावित नागरिक',
  authRequiredTitle: 'अधिकृत अधिकारी लॉगिन आवश्यक',
  authRequiredBody: 'नागरी सूचना व्यवस्थापित करण्यासाठी अधिकारी किंवा पर्यवेक्षक खात्याने साइन इन करा.',
  signInBtn: 'स्टाफ साइन इन',
  lifecycleLabels: {
    DRAFT: 'मसुदा',
    PENDING_APPROVAL: 'मंजुरी प्रलंबित',
    PUBLISHED: 'प्रसिद्ध',
    RESOLVED: 'निराकरण झाले',
    WITHDRAWN: 'मागे घेतली',
    EXPIRED: 'मुदत संपली',
  },
};

export const STAFF_CIVIC_ALERT_COPY: Record<SupportedLanguage, StaffCivicAlertCopy> = {
  en: STAFF_EN,
  hi: STAFF_HI,
  mr: STAFF_MR,
};

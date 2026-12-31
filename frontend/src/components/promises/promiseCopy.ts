import type { SupportedLanguage } from '../../types/grievance';
import type { PromiseDisplayStatus } from '../../types/promise';

export interface PromiseCopy {
  title: string;
  subtitle: string;
  citizenSubtitle: string;
  independentNotice: string;
  extractBtn: string;
  extractModalTitle: string;
  extractModalSubtitle: string;
  responseLabel: string;
  responsePlaceholder: string;
  analyzeBtn: string;
  analyzing: string;
  confirmBtn: string;
  confirming: string;
  cancelBtn: string;
  closeBtn: string;
  loadSampleBtn: string;
  sampleResponse: string;
  advisoryBadge: string;
  geminiSource: string;
  fallbackSource: string;
  privacyLocalBadge: string;
  securityWarningTitle: string;
  rejectedCountLabel: string;
  selectToConfirm: string;
  actionFieldLabel: string;
  quoteFieldLabel: string;
  deadlineFieldLabel: string;
  authorityFieldLabel: string;
  clarificationBadge: string;
  clarificationRequiredError: string;
  noCandidatesSelected: string;
  emptyTitle: string;
  emptyCitizenBody: string;
  emptyOfficerBody: string;
  loadError: string;
  retryBtn: string;
  grievanceSlaComparison: string;
  withinSla: string;
  outsideSla: string;
  totalLabel: string;
  pendingLabel: string;
  approachingLabel: string;
  overdueLabel: string;
  fulfilledLabel: string;
  revisedLabel: string;
  cancelledLabel: string;
  repeatedRevisionsLabel: string;
  originalDeadline: string;
  currentDeadline: string;
  authorityLabel: string;
  completionNoteLabel: string;
  evidenceRefLabel: string;
  evidenceDisclaimer: string;
  cancellationReasonLabel: string;
  viewHistory: string;
  hideHistory: string;
  noHistory: string;
  reviseDeadlineBtn: string;
  markFulfilledBtn: string;
  cancelPromiseBtn: string;
  reviseModalTitle: string;
  fulfillModalTitle: string;
  cancelModalTitle: string;
  newDeadlineLabel: string;
  reasonLabel: string;
  reasonMinError: string;
  completionNotePlaceholder: string;
  evidenceRefPlaceholder: string;
  submitBtn: string;
  savingBtn: string;
  successConfirmed: string;
  successRevised: string;
  successFulfilled: string;
  successCancelled: string;
  overdueWithinSlaBadge: string;
  originalMissedBadge: string;
  repeatedRevisionBadge: string;
  hoursRemaining: string;
  hoursOverdue: string;
  monitoringDeptTitle: string;
  monitoringDistrictTitle: string;
  monitoringSubtitle: string;
  fulfilmentRate: string;
  originalCompliance: string;
  currentCompliance: string;
  overdueWithinSlaMetric: string;
  deptBreakdownTitle: string;
  attentionQueueTitle: string;
  allFilter: string;
  inspectGrievance: string;
  runSweepBtn: string;
  sweeping: string;
  sweepSummaryTemplate: string;
  simulatedDeliveryNote: string;
  noAttentionItems: string;
  statusLabels: Record<PromiseDisplayStatus, string>;
  eventLabels: Record<string, string>;
}

const EN: PromiseCopy = {
  title: 'Civic Promise Tracker',
  subtitle: 'Track individual officer commitments independently of the overall grievance SLA.',
  citizenSubtitle: 'Official commitments confirmed by the department for your grievance.',
  independentNotice:
    'Commitments are tracked independently and never automatically close, resolve, or alter the grievance SLA.',
  extractBtn: 'Extract Commitments',
  extractModalTitle: 'Extract Official Commitments',
  extractModalSubtitle:
    'Paste an officer response to identify individual actions and deadlines. Suggestions stay advisory until confirmed.',
  responseLabel: 'Officer Response Text',
  responsePlaceholder:
    'e.g. We will arrange a water tanker tomorrow, inspect the damaged pipeline within two days and complete repairs within five days.',
  analyzeBtn: 'Analyze Response',
  analyzing: 'Analyzing...',
  confirmBtn: 'Confirm Selected Commitments',
  confirming: 'Confirming...',
  cancelBtn: 'Cancel',
  closeBtn: 'Close',
  loadSampleBtn: 'Load water supply demo',
  sampleResponse:
    'We will arrange a water tanker tomorrow, inspect the damaged pipeline within two days and complete repairs within five days.',
  advisoryBadge: 'Advisory Drafts Only',
  geminiSource: 'Gemini AI Extraction',
  fallbackSource: 'Deterministic Local Parser',
  privacyLocalBadge: 'Local-Only Privacy Mode (no external AI)',
  securityWarningTitle: 'Security Notice (Ext 02)',
  rejectedCountLabel: 'ungrounded AI suggestion(s) filtered',
  selectToConfirm: 'Include',
  actionFieldLabel: 'Promised Action',
  quoteFieldLabel: 'Source Quote',
  deadlineFieldLabel: 'Confirmed Deadline (IST)',
  authorityFieldLabel: 'Responsible Authority',
  clarificationBadge: 'Needs Clarification',
  clarificationRequiredError:
    'Every selected commitment must have an explicit deadline before confirming.',
  noCandidatesSelected: 'Select at least one commitment to confirm.',
  emptyTitle: 'No Confirmed Commitments Yet',
  emptyCitizenBody:
    'No official time-bound commitments have been confirmed by the department for this grievance yet.',
  emptyOfficerBody:
    'Use "Extract Commitments" to turn an officer response into individually tracked promises.',
  loadError: 'Unable to load civic commitments.',
  retryBtn: 'Retry',
  grievanceSlaComparison: 'Overall Grievance SLA',
  withinSla: 'Within SLA',
  outsideSla: 'Past SLA',
  totalLabel: 'Confirmed',
  pendingLabel: 'Pending',
  approachingLabel: 'Approaching',
  overdueLabel: 'Overdue',
  fulfilledLabel: 'Fulfilled',
  revisedLabel: 'Revised',
  cancelledLabel: 'Cancelled',
  repeatedRevisionsLabel: 'Repeated Revisions',
  originalDeadline: 'Original Deadline',
  currentDeadline: 'Current Deadline',
  authorityLabel: 'Responsible Authority',
  completionNoteLabel: 'Completion Note',
  evidenceRefLabel: 'Evidence Reference (optional)',
  evidenceDisclaimer: 'Officer-supplied reference only; not independently verified.',
  cancellationReasonLabel: 'Cancellation Reason',
  viewHistory: 'Show history',
  hideHistory: 'Hide history',
  noHistory: 'No events recorded.',
  reviseDeadlineBtn: 'Revise Deadline',
  markFulfilledBtn: 'Mark Fulfilled',
  cancelPromiseBtn: 'Cancel Commitment',
  reviseModalTitle: 'Revise Commitment Deadline',
  fulfillModalTitle: 'Mark Commitment Fulfilled',
  cancelModalTitle: 'Cancel Official Commitment',
  newDeadlineLabel: 'New Deadline (local time)',
  reasonLabel: 'Mandatory Reason (min 10 characters)',
  reasonMinError: 'Please provide a clear reason of at least 10 characters.',
  completionNotePlaceholder: 'Summarize the completed action...',
  evidenceRefPlaceholder: 'e.g. LOG-TANKER-901 (optional reference ID)',
  submitBtn: 'Save Changes',
  savingBtn: 'Saving...',
  successConfirmed: 'Official commitments confirmed and published to timeline.',
  successRevised: 'Deadline updated; original deadline and history preserved.',
  successFulfilled: 'Commitment marked fulfilled. Parent grievance status unchanged.',
  successCancelled: 'Commitment cancelled with recorded reason.',
  overdueWithinSlaBadge: 'Overdue (Grievance Within SLA)',
  originalMissedBadge: 'Original Deadline Missed Despite Revision',
  repeatedRevisionBadge: 'Repeated Revisions',
  hoursRemaining: 'h remaining',
  hoursOverdue: 'h overdue',
  monitoringDeptTitle: 'Department Promise Accountability',
  monitoringDistrictTitle: 'District Promise Accountability',
  monitoringSubtitle:
    'Tracks individual officer commitments, deadline compliance, and promises overdue inside healthy grievance SLAs.',
  fulfilmentRate: 'Fulfilment Rate',
  originalCompliance: 'Original Deadline Compliance',
  currentCompliance: 'Current Deadline Compliance',
  overdueWithinSlaMetric: 'Overdue Within Grievance SLA',
  deptBreakdownTitle: 'Department-Wise Breakdown',
  attentionQueueTitle: 'Overdue & Approaching Commitments',
  allFilter: 'All',
  inspectGrievance: 'Inspect Case',
  runSweepBtn: 'Check Deadlines Now',
  sweeping: 'Checking...',
  sweepSummaryTemplate:
    'Scanned {scanned} commitments. New overdue alerts: {overdue}. New approaching alerts: {approaching}. Simulated delivery only.',
  simulatedDeliveryNote: 'Alerts use simulated portal notifications only (no external SMS/email).',
  noAttentionItems: 'No overdue or approaching commitments match the selected filter.',
  statusLabels: {
    PENDING: 'Pending',
    APPROACHING_DEADLINE: 'Approaching',
    OVERDUE: 'Overdue',
    FULFILLED: 'Fulfilled',
    CANCELLED: 'Cancelled',
  },
  eventLabels: {
    CONFIRMED: 'Confirmed',
    DEADLINE_REVISED: 'Deadline Revised',
    FULFILLED: 'Fulfilled',
    CANCELLED: 'Cancelled',
    ALERT_APPROACHING: 'Approaching Alert',
    ALERT_OVERDUE: 'Overdue Alert',
  },
};

const HI: PromiseCopy = {
  ...EN,
  title: 'नागरिक वचन ट्रैकर (Civic Promise Tracker)',
  subtitle: 'समग्र शिकायत SLA से स्वतंत्र रूप से अधिकारियों के प्रत्येक वचन की निगरानी करें।',
  citizenSubtitle: 'आपकी शिकायत के लिए विभाग द्वारा पुष्टि किए गए आधिकारिक वचन।',
  independentNotice:
    'वचनों की स्वतंत्र निगरानी होती है; ये शिकायत को स्वतः बंद नहीं करते और न ही SLA बदलते हैं।',
  extractBtn: 'वचन निकालें',
  extractModalTitle: 'आधिकारिक वचन निकालें',
  extractModalSubtitle:
    'अधिकारी का उत्तर दर्ज करें। AI सुझाव पुष्टि होने तक केवल सलाहकारी रहते हैं।',
  responseLabel: 'अधिकारी का उत्तर',
  analyzeBtn: 'उत्तर का विश्लेषण करें',
  analyzing: 'विश्लेषण जारी...',
  confirmBtn: 'चयनित वचनों की पुष्टि करें',
  confirming: 'पुष्टि हो रही है...',
  cancelBtn: 'रद्द करें',
  closeBtn: 'बंद करें',
  loadSampleBtn: 'जल आपूर्ति उदाहरण लोड करें',
  advisoryBadge: 'केवल सलाहकारी मसौदा',
  fallbackSource: 'नियतात्मक स्थानीय पार्सर',
  privacyLocalBadge: 'स्थानीय गोपनीयता मोड (बाहरी AI नहीं)',
  securityWarningTitle: 'सुरक्षा सूचना (Ext 02)',
  rejectedCountLabel: 'अप्रमाणित AI सुझाव फ़िल्टर किए गए',
  selectToConfirm: 'शामिल करें',
  actionFieldLabel: 'घोषित कार्य',
  quoteFieldLabel: 'मूल उद्धरण',
  deadlineFieldLabel: 'पुष्ट समयसीमा (IST)',
  authorityFieldLabel: 'उत्तरदायी प्राधिकरण',
  clarificationBadge: 'स्पष्टीकरण आवश्यक',
  clarificationRequiredError: 'पुष्टि से पहले प्रत्येक चयनित वचन के लिए स्पष्ट समयसीमा आवश्यक है।',
  noCandidatesSelected: 'पुष्टि के लिए कम से कम एक वचन चुनें।',
  emptyTitle: 'अभी कोई पुष्ट वचन नहीं',
  emptyCitizenBody: 'इस शिकायत के लिए विभाग द्वारा अभी तक कोई आधिकारिक वचन दर्ज नहीं किया गया है।',
  emptyOfficerBody: 'उत्तर से व्यक्तिगत वचन बनाने के लिए "वचन निकालें" का उपयोग करें।',
  loadError: 'वचन डेटा लोड करने में असमर्थ।',
  retryBtn: 'पुनः प्रयास करें',
  grievanceSlaComparison: 'समग्र शिकायत SLA',
  withinSla: 'SLA के भीतर',
  outsideSla: 'SLA समाप्त',
  totalLabel: 'पुष्ट',
  pendingLabel: 'लंबित',
  approachingLabel: 'निकट समयसीमा',
  overdueLabel: 'समयसीमा पार',
  fulfilledLabel: 'पूर्ण',
  revisedLabel: 'संशोधित',
  cancelledLabel: 'रद्द',
  repeatedRevisionsLabel: 'बार-बार संशोधन',
  originalDeadline: 'मूल समयसीमा',
  currentDeadline: 'वर्तमान समयसीमा',
  authorityLabel: 'उत्तरदायी प्राधिकरण',
  completionNoteLabel: 'पूर्णता टिप्पणी',
  evidenceRefLabel: 'साक्ष्य संदर्भ (वैकल्पिक)',
  evidenceDisclaimer: 'केवल अधिकारी द्वारा दिया गया संदर्भ; स्वतंत्र रूप से सत्यापित नहीं।',
  cancellationReasonLabel: 'रद्द करने का कारण',
  viewHistory: 'इतिहास देखें',
  hideHistory: 'इतिहास छुपाएं',
  noHistory: 'कोई घटना दर्ज नहीं है।',
  reviseDeadlineBtn: 'समयसीमा संशोधित करें',
  markFulfilledBtn: 'पूर्ण चिह्नित करें',
  cancelPromiseBtn: 'वचन रद्द करें',
  reviseModalTitle: 'वचन समयसीमा संशोधित करें',
  fulfillModalTitle: 'वचन पूर्ण चिह्नित करें',
  cancelModalTitle: 'आधिकारिक वचन रद्द करें',
  newDeadlineLabel: 'नई समयसीमा (स्थानीय समय)',
  reasonLabel: 'अनिवार्य कारण (न्यूनतम 10 अक्षर)',
  reasonMinError: 'कृपया कम से कम 10 अक्षरों का स्पष्ट कारण लिखें।',
  completionNotePlaceholder: 'पूर्ण कार्य का संक्षिप्त विवरण लिखें...',
  evidenceRefPlaceholder: 'उदा. LOG-TANKER-901 (वैकल्पिक संदर्भ ID)',
  submitBtn: 'परिवर्तन सहेजें',
  savingBtn: 'सहेज रहे हैं...',
  successConfirmed: 'आधिकारिक वचन पुष्ट होकर समयरेखा में जोड़े गए।',
  successRevised: 'समयसीमा अद्यतन हुई; मूल समयसीमा और इतिहास सुरक्षित हैं।',
  successFulfilled: 'वचन पूर्ण चिह्नित हुआ। मूल शिकायत की स्थिति अपरिवर्तित है।',
  successCancelled: 'दर्ज कारण के साथ वचन रद्द किया गया।',
  overdueWithinSlaBadge: 'समयसीमा पार (शिकायत SLA के भीतर)',
  originalMissedBadge: 'संशोधन के बावजूद मूल समयसीमा छूटी',
  repeatedRevisionBadge: 'बार-बार संशोधन',
  hoursRemaining: ' घंटे शेष',
  hoursOverdue: ' घंटे विलंबित',
  monitoringDeptTitle: 'विभागीय वचन जवाबदेही',
  monitoringDistrictTitle: 'जिला वचन जवाबदेही',
  monitoringSubtitle: 'व्यक्तिगत वचनों, समयसीमा अनुपालन और SLA के भीतर विलंबित वचनों की निगरानी।',
  fulfilmentRate: 'पूर्णता दर',
  originalCompliance: 'मूल समयसीमा अनुपालन',
  currentCompliance: 'वर्तमान समयसीमा अनुपालन',
  overdueWithinSlaMetric: 'SLA के भीतर समयसीमा पार वचन',
  deptBreakdownTitle: 'विभाग-वार विवरण',
  attentionQueueTitle: 'समयसीमा पार और निकट वचन',
  allFilter: 'सभी',
  inspectGrievance: 'मामला देखें',
  runSweepBtn: 'समयसीमा जांचें',
  sweeping: 'जांच जारी...',
  sweepSummaryTemplate:
    'कुल {scanned} वचन जांचे गए। नए अतिदेय अलर्ट: {overdue}। नए निकट समयसीमा अलर्ट: {approaching}। केवल सिम्युलेटेड डिलीवरी।',
  simulatedDeliveryNote: 'अलर्ट केवल सिम्युलेटेड पोर्टल सूचनाएं हैं (कोई बाहरी SMS/ईमेल नहीं)।',
  noAttentionItems: 'चयनित फ़िल्टर के लिए कोई विलंबित या निकट वचन नहीं है।',
  statusLabels: {
    PENDING: 'लंबित',
    APPROACHING_DEADLINE: 'निकट समयसीमा',
    OVERDUE: 'समयसीमा पार',
    FULFILLED: 'पूर्ण',
    CANCELLED: 'रद्द',
  },
  eventLabels: {
    CONFIRMED: 'पुष्ट',
    DEADLINE_REVISED: 'समयसीमा संशोधित',
    FULFILLED: 'पूर्ण',
    CANCELLED: 'रद्द',
    ALERT_APPROACHING: 'निकट चेतावनी',
    ALERT_OVERDUE: 'अतिदेय चेतावनी',
  },
};

const MR: PromiseCopy = {
  ...EN,
  title: 'नागरी वचन ट्रॅकर (Civic Promise Tracker)',
  subtitle: 'एकूण तक्रार SLA पेक्षा स्वतंत्रपणे अधिकाऱ्यांच्या प्रत्येक वचनाचा मागोवा घ्या.',
  citizenSubtitle: 'तुमच्या तक्रारीसाठी विभागाने निश्चित केलेली अधिकृत वचने.',
  independentNotice:
    'वचनांचा स्वतंत्रपणे मागोवा घेतला जातो; ती तक्रार आपोआप बंद करत नाहीत किंवा SLA बदलत नाहीत.',
  extractBtn: 'वचने काढा',
  extractModalTitle: 'अधिकृत वचने काढा',
  extractModalSubtitle:
    'अधिकाऱ्याचा प्रतिसाद प्रविष्ट करा. निश्चित होईपर्यंत AI सूचना केवळ सल्लागार असतात.',
  responseLabel: 'अधिकाऱ्याचा प्रतिसाद',
  analyzeBtn: 'प्रतिसादाचे विश्लेषण करा',
  analyzing: 'विश्लेषण सुरू...',
  confirmBtn: 'निवडलेली वचने निश्चित करा',
  confirming: 'निश्चित होत आहे...',
  cancelBtn: 'रद्द करा',
  closeBtn: 'बंद करा',
  loadSampleBtn: 'पाणीपुरवठा नमुना लोड करा',
  advisoryBadge: 'केवळ सल्लागार मसुदा',
  fallbackSource: 'स्थानिक निर्धारक पार्सर',
  privacyLocalBadge: 'स्थानिक गोपनीयता मोड (बाह्य AI नाही)',
  securityWarningTitle: 'सुरक्षा सूचना (Ext 02)',
  rejectedCountLabel: 'अप्रमाणित AI सूचना गाळल्या गेल्या',
  selectToConfirm: 'समाविष्ट करा',
  actionFieldLabel: 'आश्वासित कृती',
  quoteFieldLabel: 'मूळ अवतरण',
  deadlineFieldLabel: 'निश्चित मुदत (IST)',
  authorityFieldLabel: 'जबाबदार प्राधिकरण',
  clarificationBadge: 'स्पष्टीकरण आवश्यक',
  clarificationRequiredError: 'निश्चित करण्यापूर्वी प्रत्येक निवडलेल्या वचनासाठी स्पष्ट मुदत आवश्यक आहे.',
  noCandidatesSelected: 'निश्चित करण्यासाठी किमान एक वचन निवडा.',
  emptyTitle: 'अद्याप कोणतेही निश्चित वचन नाही',
  emptyCitizenBody: 'या तक्रारीसाठी विभागाने अद्याप कोणतेही अधिकृत वचन निश्चित केलेले नाही.',
  emptyOfficerBody: 'प्रतिसादातून वैयक्तिक वचने तयार करण्यासाठी "वचने काढा" वापरा.',
  loadError: 'वचन माहिती लोड करता आली नाही.',
  retryBtn: 'पुन्हा प्रयत्न करा',
  grievanceSlaComparison: 'एकूण तक्रार SLA',
  withinSla: 'SLA मध्ये',
  outsideSla: 'SLA संपला',
  totalLabel: 'निश्चित',
  pendingLabel: 'प्रलंबित',
  approachingLabel: 'जवळची मुदत',
  overdueLabel: 'मुदत उलटली',
  fulfilledLabel: 'पूर्ण',
  revisedLabel: 'सुधारित',
  cancelledLabel: 'रद्द',
  repeatedRevisionsLabel: 'वारंवार बदल',
  originalDeadline: 'मूळ मुदत',
  currentDeadline: 'सध्याची मुदत',
  authorityLabel: 'जबाबदार प्राधिकरण',
  completionNoteLabel: 'पूर्णता नोंद',
  evidenceRefLabel: 'पुरावा संदर्भ (पर्यायी)',
  evidenceDisclaimer: 'केवळ अधिकाऱ्याने दिलेला संदर्भ; स्वतंत्रपणे पडताळलेला नाही.',
  cancellationReasonLabel: 'रद्द करण्याचे कारण',
  viewHistory: 'इतिहास पहा',
  hideHistory: 'इतिहास लपवा',
  noHistory: 'कोणत्याही नोंदी उपलब्ध नाहीत.',
  reviseDeadlineBtn: 'मुदत बदला',
  markFulfilledBtn: 'पूर्ण नोंदवा',
  cancelPromiseBtn: 'वचन रद्द करा',
  reviseModalTitle: 'वचन मुदत बदला',
  fulfillModalTitle: 'वचन पूर्ण नोंदवा',
  cancelModalTitle: 'अधिकृत वचन रद्द करा',
  newDeadlineLabel: 'नवीन मुदत (स्थानिक वेळ)',
  reasonLabel: 'अनिवार्य कारण (किमान 10 अक्षरे)',
  reasonMinError: 'कृपया किमान 10 अक्षरांचे स्पष्ट कारण द्या.',
  completionNotePlaceholder: 'पूर्ण झालेल्या कामाचा थोडक्यात तपशील...',
  evidenceRefPlaceholder: 'उदा. LOG-TANKER-901 (पर्यायी संदर्भ ID)',
  submitBtn: 'बदल जतन करा',
  savingBtn: 'जतन होत आहे...',
  successConfirmed: 'अधिकृत वचने निश्चित करून टाइमलाइनमध्ये जोडली गेली.',
  successRevised: 'मुदत अद्यतनित झाली; मूळ मुदत आणि इतिहास सुरक्षित ठेवला आहे.',
  successFulfilled: 'वचन पूर्ण नोंदवले गेले. मूळ तक्रारीची स्थिती बदललेली नाही.',
  successCancelled: 'नोंदवलेल्या कारणासह वचन रद्द करण्यात आले.',
  overdueWithinSlaBadge: 'मुदत उलटली (तक्रार SLA मध्ये)',
  originalMissedBadge: 'बदल असूनही मूळ मुदत चुकली',
  repeatedRevisionBadge: 'वारंवार बदल',
  hoursRemaining: ' तास शिल्लक',
  hoursOverdue: ' तास उशीर',
  monitoringDeptTitle: 'विभागीय वचन उत्तरदायित्व',
  monitoringDistrictTitle: 'जिल्हा वचन उत्तरदायित्व',
  monitoringSubtitle: 'वैयक्तिक वचने, मुदत पालन आणि SLA मधील मुदतबाह्य वचनांचा मागोवा.',
  fulfilmentRate: 'पूर्णता दर',
  originalCompliance: 'मूळ मुदत पालन',
  currentCompliance: 'सध्याचे मुदत पालन',
  overdueWithinSlaMetric: 'SLA मधील मुदतबाह्य वचने',
  deptBreakdownTitle: 'विभागनिहाय तपशील',
  attentionQueueTitle: 'मुदतबाह्य आणि जवळची वचने',
  allFilter: 'सर्व',
  inspectGrievance: 'तक्रार पहा',
  runSweepBtn: 'मुदत तपासा',
  sweeping: 'तपासणी सुरू...',
  sweepSummaryTemplate:
    'एकूण {scanned} वचने तपासली गेली. नवीन मुदतबाह्य इशारे: {overdue}. नवीन जवळच्या मुदतीचे इशारे: {approaching}. केवळ सिम्युलेटेड वितरण.',
  simulatedDeliveryNote: 'इशारे केवळ सिम्युलेटेड पोर्टल सूचना आहेत (बाह्य SMS/ईमेल नाही).',
  noAttentionItems: 'निवडलेल्या फिल्टरसाठी कोणतेही मुदतबाह्य किंवा जवळचे वचन नाही.',
  statusLabels: {
    PENDING: 'प्रलंबित',
    APPROACHING_DEADLINE: 'जवळची मुदत',
    OVERDUE: 'मुदत उलटली',
    FULFILLED: 'पूर्ण',
    CANCELLED: 'रद्द',
  },
  eventLabels: {
    CONFIRMED: 'निश्चित',
    DEADLINE_REVISED: 'मुदत सुधारित',
    FULFILLED: 'पूर्ण',
    CANCELLED: 'रद्द',
    ALERT_APPROACHING: 'जवळच्या मुदतीचा इशारा',
    ALERT_OVERDUE: 'मुदतबाह्य इशारा',
  },
};

const DICT: Record<SupportedLanguage, PromiseCopy> = { en: EN, hi: HI, mr: MR };

export function getPromiseCopy(language: SupportedLanguage): PromiseCopy {
  return DICT[language] ?? EN;
}

/**
 * Parse API timestamps safely as UTC instants.
 * Appends 'Z' only when a legacy/naive ISO timestamp omits an explicit timezone offset.
 */
export function parseApiUtcDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const normalizedSpace = trimmed.includes(' ') && !trimmed.includes('T')
    ? trimmed.replace(' ', 'T')
    : trimmed;
  const hasExplicitTz = /[zZ]$|[+-]\d{2}:\d{2}$/.test(normalizedSpace);
  const date = new Date(hasExplicitTz ? normalizedSpace : `${normalizedSpace}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Consistent IST (Asia/Kolkata) timestamp formatting across all Civic Promise Tracker views. */
export function formatIstDateTime(iso: string | null | undefined): string {
  const date = parseApiUtcDate(iso);
  if (!date) return '—';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

/** Convert an API UTC timestamp into YYYY-MM-DDTHH:mm formatted explicitly in IST for datetime-local inputs. */
export function toIstDatetimeLocalValue(iso: string | null | undefined): string {
  const date = parseApiUtcDate(iso);
  if (!date) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}

/** Interpret a datetime-local value explicitly as IST (+05:30) and return a UTC ISO-8601 string. */
export function istDatetimeLocalToUtcIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const sec = match[3] ?? '00';
  const parsed = new Date(`${match[1]}T${match[2]}:${sec}+05:30`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function formatSweepSummary(
  copy: PromiseCopy,
  counts: { scanned: number; overdue: number; approaching: number }
): string {
  return copy.sweepSummaryTemplate
    .replace('{scanned}', String(counts.scanned))
    .replace('{overdue}', String(counts.overdue))
    .replace('{approaching}', String(counts.approaching));
}

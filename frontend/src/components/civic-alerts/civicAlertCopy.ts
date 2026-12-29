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

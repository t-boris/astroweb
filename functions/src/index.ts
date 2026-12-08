// Cloud Functions Gen 2 — required for Node.js 22 runtime
import { initializeApp } from "firebase-admin/app";

initializeApp();

export { createProfile } from "./api/createProfile";
export { claimProfiles } from "./api/claimProfiles";
export { listProfiles } from "./api/listProfiles";
export { getProfile } from "./api/getProfile";
export { updateProfile } from "./api/updateProfile";
export { deleteProfile } from "./api/deleteProfile";
export { archiveProfile } from "./api/archiveProfile";
export { computeNatalChart } from "./api/computeNatalChart";
export { getChart } from "./api/getChart";
export { deepenInterpretation } from "./api/deepenInterpretation";
export { askOracle } from "./api/askOracle";
export { askRelationship } from "./api/askRelationship";
export { getForecast } from "./api/getForecast";
export { getWallet } from "./api/getWallet";

// Personal Astrologer — Phase 1 (dossier)
export {
  getDossierData,
  updateDossier,
  setDossierInterests,
  setDossierConsent,
  addDossierFact,
  confirmDossierFact,
  deleteDossierFact,
  forgetDossierData,
  exportUserData,
} from "./api/dossier";

// Personal Astrologer — Phase 2 (letter engine)
export { generateLetterNow } from "./api/generateLetterNow";
export { processLetterJob } from "./api/processLetterJob";
export { scheduleLetters } from "./api/scheduleLetters";

// Personal Astrologer — Phase 3 (delivery)
export {
  listLetters,
  getLetter,
  markLetterRead,
  setLetterFeedback,
  answerLetterQuestion,
  askInLetter,
} from "./api/letters";

// Personal Astrologer — push notifications
export { registerPushSubscription, unregisterPushSubscription } from "./api/pushSubscription";

// Personal Astrologer — Phase 4 (billing)
export { subscribeAstrologer } from "./api/subscribeAstrologer";
export {
  getAstrologerStatus,
  cancelSubscription,
  pauseSubscription,
  resumeSubscription,
  setSubscriptionChannels,
} from "./api/astrologerSubscription";
export { downloadPremiumPdf } from "./api/downloadPremiumPdf";
export { enqueuePremiumPdf } from "./api/enqueuePremiumPdf";
export { getPremiumPdfJob } from "./api/getPremiumPdfJob";

// Stripe / Monetization
export { createCheckoutSession } from "./api/createCheckoutSession";
export { unlockFeature } from "./api/unlockFeature";
export { stripeWebhook } from "./api/stripeWebhook";
export { processPdfJob } from "./api/processPdfJob";

// Direct-service checkout, period horoscopes & fulfillment (REQ-001..REQ-005)
export {
  listProfileHoroscopes,
  getDirectCheckoutQuote,
  createDirectCheckout,
  cancelDirectCheckout,
  fulfillDirectOrder,
} from "./api/directCheckout";

// Per-profile server-side content (REQ-002..005, REQ-007, REQ-009)
export { getProfileContent, uploadLocalContent, deleteProfileContentItem } from "./api/profileContent";

// Admin (gated to t.boris@gmail.com)
export {
  adminListProfiles,
  adminListPurchases,
  adminGrantTokens,
  adminListUsers,
  adminGrantToWallet,
  adminStats,
} from "./api/admin";

// Admin AI settings: models, limits and prompts per AI task (gated to the admin)
export { adminGetAiSettings, adminSaveAiSettings, adminResetAiSettings, adminTestAiTask } from "./api/adminAi";

// Explain my natal chart: a chart picture -> the birth, the story, a profile
export { readChartImage, describeChartReading } from "./api/chartReading";

// Global Destination Map (Relocation & Birthday modes + Amadeus trip verification)
export { getDestinationMap, verifyDestinationTrips } from "./api/destinationMap";

// Personal turning points and transit journal: owner-only entries, per-note-consent reflection questions and exact
// transit-to-natal aspects (docs/features/personal-turning-points-and-transit-journal)
export { getJournal, saveJournalEntry, deleteJournalEntry, tailorJournalQuestion } from "./api/journal";
export { getJournalTransits } from "./api/journalTransits";

/**
 * Périmètre fonctionnel — Cahier des charges TrustMove Tunisie.
 * V1 = Client + Transitaire (+ administration web plus tard).
 * Les fonctions V2 / V3 restent désactivées : on ne les code pas dans ce projet.
 */
export const FEATURES = {
  // ── V1 (cahier §7) ──
  clientTransit: true,
  transitaireSpace: true,
  whatsappConsultation: true,
  trustmoveFeePayment: true,
  inAppNotifications: true,
  // ── V2 (cahier §8) — NON incluses dans cette version ──
  transport: false,
  transporteurSpace: false,
  customsSimulator: false,
  darija: false,
  // ── V3 (cahier §9) — NON incluses dans cette version ──
  aiAssistant: false,
  // ── Outils de test (à mettre à false avant la mise en production) ──
  devTools: false,
} as const;

/** Identifiant public de l'application OneSignal (notifications push). */
export const ONESIGNAL_APP_ID = '150e02ee-32ff-4478-b0ce-6313b154e188';

/** Valeurs par défaut des réglages (seront pilotés par l'administration web, cahier §7.3). */
export const DEFAULT_SETTINGS = {
  /** Redevance TrustMove : 10 % de l'offre, le même taux que commission_settings côté serveur. */
  fee: { mode: 'percentage' as const, fixedTnd: 0, percent: 10, minTnd: 0 },
  /** Cahier §7.1.3 : validité d'une offre = 24 h, fixée par le système. */
  offerValidityHours: 24,
  /** Cahier §7.1.7 : numéro WhatsApp officiel, modifiable par l'admin sans toucher au code. */
  whatsappNumber: '21621315213',
  whatsappOpenHour: 9,
  whatsappCloseHour: 18,
};

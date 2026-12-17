import type { Currency, Unit } from '../types';

export const UNITS: Unit[] = ['units', 'packages', 'pallets', 'containers', 'kg'];
export const CURRENCIES: Currency[] = ['USD', 'EUR', 'CNY', 'TND'];

/** Cahier §7.1.3 / §7.2.4 : services inclus / non inclus dans une offre de transit. */
export const INCLUDED_SERVICES = [
  'customsFormalities',
  'customsDeclaration',
  'inspectionAssistance',
  'foreignTradeTitle',
  'warehouseAssistance',
] as const;

export const EXCLUDED_SERVICES = ['dutiesAndTaxes', 'trampageWarehouse', 'roadTransport', 'insurance'] as const;

/** Cahier §7.1.5 : les 11 étapes du dossier de transit. */
export const STEP_COUNT = 11;
export const STEP_IDS = Array.from({ length: STEP_COUNT }, (_, i) => i + 1);

/** Étape 7 = redevances TrustMove (paiement en ligne => mise à jour automatique). */
export const FEE_STEP = 7;
/** Étapes 8 et 9 = paiements faits directement au transitaire, hors plateforme. */
export const OFFPLATFORM_STEPS = [8, 9];
/** Étape 5 = dossier provisoire ou rejeté (résultat + motif obligatoires). */
export const RESULT_STEP = 5;

import type { OfferState, RequestState, Verification } from '../types';

export const STEP_NAMES: Record<number, string> = {
  1: 'Titre (titre de commerce extérieur)',
  2: 'Déclaration',
  3: 'Affectation (renvoi à la douane)',
  4: 'Visite (inspection)',
  5: 'Dossier provisoire ou rejeté',
  6: 'Admis conforme',
  7: 'Paiement des redevances TrustMove',
  8: 'Paiement des droits et taxes de douane',
  9: 'Paiement Trampage & magasinage',
  10: 'Marchandise sur le quai',
  11: 'Fin de mission',
};
export const STEP_STATUS_LABEL = { todo: 'Non commencée', doing: 'En cours', done: 'Terminée' } as const;

export const VERIFICATION_LABEL: Record<Verification, string> = {
  pending: 'En attente de révision',
  incomplete: 'Documents manquants',
  approved: 'Approuvé',
  rejected: 'Refusé',
  suspended: 'Suspendu',
};
export const REQUEST_STATE_LABEL: Record<RequestState, string> = {
  awaiting: "En attente d'offres",
  hasOffers: 'Offres reçues',
  inProgress: 'En cours',
  completed: 'Terminée',
};
export const OFFER_STATE_LABEL: Record<OfferState, string> = {
  pending: 'En attente du client',
  selected: 'Choisie',
  rejected: 'Non choisie',
  expired: 'Expirée',
};
export const PLACE_LABEL: Record<string, string> = {
  shenzhen: 'Shenzhen', ningbo: 'Ningbo-Zhoushan', shanghai: 'Shanghai', guangzhou: 'Guangzhou', yiwu: 'Yiwu',
  qingdao: 'Qingdao', airportShenzhen: 'Aéroport Shenzhen', airportPudong: 'Aéroport Shanghai-Pudong',
  airportCanton: 'Aéroport Canton', portRades: 'Port de Radès', portSousse: 'Port de Sousse', portSfax: 'Port de Sfax',
  airportCarthage: 'Aéroport Tunis-Carthage', airportMonastir: 'Aéroport Monastir', zoneSousse: 'Zone ind. Sousse',
  zoneSfax: 'Zone ind. Sfax', post: 'Poste (colis postaux)', portShanghai: 'Port de Shanghai', portNingbo: 'Port de Ningbo',
};

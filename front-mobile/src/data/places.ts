import type { Operation, TransitRequest, ZoneId } from '../types';

export interface Place {
  id: string;
  /** Zone douanière tunisienne associée (sert à orienter la demande vers les transitaires). */
  zone?: ZoneId;
}

/** Cahier §7.1.2 : pays d'origine (Tunisie ou Chine) avec le lieu précis, et point d'arrivée. */
export const ORIGIN_PLACES: Record<'china' | 'tunisia', Place[]> = {
  china: [
    { id: 'shenzhen' },
    { id: 'ningbo' },
    { id: 'shanghai' },
    { id: 'guangzhou' },
    { id: 'yiwu' },
    { id: 'qingdao' },
    { id: 'airportShenzhen' },
    { id: 'airportPudong' },
    { id: 'airportCanton' },
  ],
  tunisia: [
    { id: 'portRades', zone: 'rades' },
    { id: 'portSousse', zone: 'sousse' },
    { id: 'portSfax', zone: 'sfax' },
    { id: 'airportCarthage', zone: 'carthage' },
    { id: 'airportMonastir', zone: 'monastir' },
    { id: 'zoneSousse', zone: 'sousse' },
    { id: 'zoneSfax', zone: 'sfax' },
  ],
};

export const DESTINATION_PLACES: Record<'china' | 'tunisia', Place[]> = {
  // Import (origine Chine) : arrivée en Tunisie
  china: [
    { id: 'portRades', zone: 'rades' },
    { id: 'portSousse', zone: 'sousse' },
    { id: 'airportCarthage', zone: 'carthage' },
    { id: 'post', zone: 'poste' },
  ],
  // Export (origine Tunisie) : arrivée en Chine
  tunisia: [{ id: 'portShanghai' }, { id: 'portNingbo' }, { id: 'airportCanton' }],
};

export const ZONES: ZoneId[] = ['rades', 'sousse', 'sfax', 'carthage', 'monastir', 'poste'];
export const OPERATIONS: Operation[] = ['import', 'export'];

export function operationOf(r: Pick<TransitRequest, 'originCountry'>): Operation {
  return r.originCountry === 'china' ? 'import' : 'export';
}

/** Zone tunisienne concernée : arrivée pour un import, départ pour un export. */
export function zoneOf(r: Pick<TransitRequest, 'originCountry' | 'originPlace' | 'destination'>): ZoneId | undefined {
  if (r.originCountry === 'china') {
    return DESTINATION_PLACES.china.find((p) => p.id === r.destination)?.zone;
  }
  return ORIGIN_PLACES.tunisia.find((p) => p.id === r.originPlace)?.zone;
}

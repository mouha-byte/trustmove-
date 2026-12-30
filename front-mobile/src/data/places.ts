import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiGet } from '../api/http';
import { useLang } from '../hooks/useLang';
import type { Operation } from '../types';

type Country = 'china' | 'tunisia';
/** Lieu géré dans l'admin (Réglages → Services & zones → Lieux). */
interface ServerPlace { id: number; code: string; country: string; kind_id: number; name_i18n: Record<string, string> }

/** Identifiants des premières versions, gardés dans les demandes existantes → code du serveur. */
const CODE_OF: Record<string, string> = {
  portRades: 'port_rades', portSousse: 'port_sousse', portSfax: 'port_sfax',
  airportCarthage: 'airport_tunis', zoneSousse: 'city_sousse', zoneSfax: 'city_sfax', post: 'poste',
  airportShenzhen: 'airport_shenzhen', airportPudong: 'airport_pudong', airportCanton: 'airport_canton',
};
/** On envoie toujours l'ancien identifiant quand il existe : les anciennes versions savent l'afficher. */
const ID_OF = Object.fromEntries(Object.entries(CODE_OF).map(([id, code]) => [code, id]));
export const placeIdOf = (code: string) => ID_OF[code] ?? code;

/** Listes de secours, tant que celle du serveur n'est pas arrivée. */
const FALLBACK: Record<Country, string[]> = {
  china: ['shenzhen', 'ningbo', 'shanghai', 'guangzhou', 'yiwu', 'qingdao', 'airportShenzhen', 'airportPudong', 'airportCanton'],
  tunisia: ['portRades', 'portSousse', 'portSfax', 'airportCarthage', 'zoneSousse', 'zoneSfax', 'post'],
};

export const ZONES = ['rades', 'sousse', 'sfax', 'carthage', 'monastir', 'poste'];
/** Lieux déjà couverts par une zone ci-dessus : même liste que ZONE_TO_LOCATION_CODES côté serveur. */
const ZONED = ['port_rades', 'port_sousse', 'city_sousse', 'port_sfax', 'city_sfax', 'airport_sfax', 'airport_tunis', 'city_tunis', 'port_monastir', 'poste'];
export const OPERATIONS: Operation[] = ['import', 'export'];

const KEY = 'tm_places';
let places: ServerPlace[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (next: ServerPlace[]) => { places = next; listeners.forEach((f) => f()); };

/** Relit les lieux de l'admin ; hors ligne, garde les derniers connus. */
export function loadPlaces(): Promise<void> {
  loading ??= (async () => {
    try {
      if (!places.length) {
        const saved = await AsyncStorage.getItem(KEY);
        if (saved) set(JSON.parse(saved));
      }
      const list = await apiGet<ServerPlace[]>('/reference/locations', { auth: false });
      if (Array.isArray(list) && list.length) {
        set(list);
        await AsyncStorage.setItem(KEY, JSON.stringify(list));
      }
    } catch { /* la liste connue reste affichée */ } finally { loading = null; }
  })();
  return loading;
}

/** Numéro du lieu côté serveur : c'est lui qui relie la demande aux transitaires. */
export async function locationIdOf(placeId: string): Promise<number | null> {
  if (!places.length) await loadPlaces();
  const code = CODE_OF[placeId] ?? (placeId === 'airportMonastir' ? 'port_monastir' : placeId);
  return places.find((p) => p.code === code)?.id ?? null;
}

export function usePlaces() {
  const list = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => places);
  const { t, lang } = useLang();
  const nameOf = (p: ServerPlace) => p.name_i18n?.[lang] || p.name_i18n?.fr || p.code;
  const label = (id: string) => {
    const p = list.find((x) => x.code === (CODE_OF[id] ?? id));
    // Lieu supprimé ou désactivé depuis : « port_gabes » se lit « Port gabes ».
    const plain = id.replace(/_/g, ' ');
    return p ? nameOf(p) : t(`places.${id}`, { defaultValue: plain.charAt(0).toUpperCase() + plain.slice(1) });
  };
  const inCountry = (c: Country) => list.filter((p) => p.country?.trim() === (c === 'china' ? 'CN' : 'TN'));
  return {
    label,
    options: (c: Country) => {
      const found = inCountry(c).sort((a, b) => a.kind_id - b.kind_id || a.code.localeCompare(b.code)).map((p) => placeIdOf(p.code));
      return (found.length ? found : FALLBACK[c]).map((id) => ({ id, label: label(id) }));
    },
    /** Zones d'un transitaire : les six d'origine, puis les lieux tunisiens ajoutés dans l'admin. */
    zones: [...ZONES, ...inCountry('tunisia').map((p) => p.code).filter((c) => !ZONED.includes(c))],
    zoneLabel: (z: string) => (ZONES.includes(z) ? t(`pro.zone${z.charAt(0).toUpperCase()}${z.slice(1)}`) : label(z)),
  };
}

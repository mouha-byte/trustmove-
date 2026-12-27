import { Linking } from 'react-native';
import type { TFunction } from 'i18next';
import type { PublicUser } from '../types';
import { resolveClientName } from './user';

/** Cahier §7.1.7 : consultation gratuite via WhatsApp (numéro officiel défini dans les réglages). */
export async function openWhatsApp(number: string, message: string): Promise<boolean> {
  const url = `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** « Bonjour TrustMove, je suis Nom Prénom, client. J'ai une question. » */
export function formatWhatsAppMessage(t: TFunction, user: PublicUser | null, refCode?: string): string {
  const name = user ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || resolveClientName(user) : '';
  const text = name
    ? t('whatsapp.hello', { name, role: t(user!.role === 'client' ? 'whatsapp.roleClient' : 'whatsapp.rolePro') })
    : t('whatsapp.helloGuest');
  return refCode ? `${text}\n${t('whatsapp.referenceLabel')}: ${refCode}` : text;
}

export async function openLink(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

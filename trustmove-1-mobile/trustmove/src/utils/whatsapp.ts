import { Linking } from 'react-native';
import type { Lang } from '../types';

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

export function formatWhatsAppMessage(lang: Lang, refCode: string | undefined, subject: string, labels: {
  language: string; reference: string; subject: string; languageNames: Record<Lang, string>;
}): string {
  const lines = [`${labels.language}: ${labels.languageNames[lang]}`];
  if (refCode) lines.push(`${labels.reference}: ${refCode}`);
  lines.push(`${labels.subject}: ${subject}`);
  return lines.join('\n');
}

export async function openLink(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

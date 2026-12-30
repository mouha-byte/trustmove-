// Sends a OneSignal push for each in-app notification row. OneSignal picks the
// phone's language; the app links its device with login(user id).
type Text = [title: string, body: string];
type Row = { user_id?: string; notification_type?: string; title?: string; body?: string; metadata?: any };

const TEXTS: Record<string, { fr: Text; en: Text; ar: Text }> = {
  NEW_REQUEST: {
    fr: ['Nouvelle demande dans votre zone', 'Nouvelle demande {ref}'],
    en: ['New request in your area', 'New request {ref}'],
    ar: ['طلب جديد في منطقتك', 'طلب جديد {ref}'],
  },
  NEW_OFFER: {
    fr: ['Nouvelle offre reçue', '{pro} a envoyé une offre pour {ref}.'],
    en: ['New offer received', '{pro} sent an offer for {ref}.'],
    ar: ['عرض جديد', 'أرسل {pro} عرضاً للطلب {ref}.'],
  },
  OFFER_SELECTED: {
    fr: ['Offre choisie', 'Dossier {ref} : une offre a été choisie.'],
    en: ['Offer chosen', 'File {ref}: an offer was chosen.'],
    ar: ['تم اختيار العرض', 'الملف {ref}: تم اختيار عرض.'],
  },
  OFFER_NOT_SELECTED: {
    fr: ['Offre non retenue', 'Le client a choisi une autre offre pour {ref}.'],
    en: ['Offer not selected', 'The client chose another offer for {ref}.'],
    ar: ['لم يتم اختيار العرض', 'اختار العميل عرضاً آخر للطلب {ref}.'],
  },
  STAGE_UPDATED: {
    fr: ['Dossier {ref} mis à jour', 'Étape {step} mise à jour.'],
    en: ['File {ref} updated', 'Step {step} was updated.'],
    ar: ['تحديث الملف {ref}', 'تم تحديث المرحلة {step}.'],
  },
  FILE_COMPLETED: {
    fr: ['Dossier terminé', 'Le dossier {ref} est terminé.'],
    en: ['File completed', 'File {ref} is completed.'],
    ar: ['الملف منتهٍ', 'الملف {ref} منتهٍ.'],
  },
  PAYMENT_CONFIRMED: {
    fr: ['Paiement confirmé', 'Dossier {ref} : {fee} DT payés.'],
    en: ['Payment confirmed', 'File {ref}: {fee} TND paid.'],
    ar: ['تم تأكيد الدفع', 'الملف {ref}: تم دفع {fee} د.ت.'],
  },
  PROVIDER_APPROVED: {
    fr: ['Compte approuvé', 'Vous pouvez désormais recevoir des demandes.'],
    en: ['Account approved', 'You can now receive requests.'],
    ar: ['تمت الموافقة على الحساب', 'يمكنك الآن استقبال الطلبات.'],
  },
  PROVIDER_REJECTED: {
    fr: ['Compte refusé', "Votre compte professionnel n'a pas été approuvé."],
    en: ['Account rejected', 'Your professional account was not approved.'],
    ar: ['تم رفض الحساب', 'لم تتم الموافقة على حسابك المهني.'],
  },
};

/** Never throws: a push failure must not break the business operation. */
export async function sendPush(rows: Row[]): Promise<void> {
  const appId = process.env.ONESIGNAL_APP_ID;
  const key = process.env.ONESIGNAL_REST_API_KEY;
  if (!appId || !key) return;

  // One API call per distinct message, whatever the number of recipients.
  const messages = new Map<string, { row: Row; users: string[] }>();
  for (const row of rows) {
    const id = JSON.stringify([row.notification_type, row.title, row.body, row.metadata]);
    const message = messages.get(id) ?? { row, users: [] };
    if (row.user_id) message.users.push(row.user_id);
    messages.set(id, message);
  }

  for (const { row, users } of messages.values()) {
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => String(row.metadata?.[k] ?? ''));
    const texts = TEXTS[row.notification_type ?? ''];
    const manual = row.notification_type === 'MANUAL' && { en: [row.title ?? '', row.body ?? ''] as Text };
    const source: Record<string, Text> | false | undefined = texts || manual;
    if (!source || !users.length) continue;
    const pick = (i: 0 | 1) => Object.fromEntries(Object.entries(source).map(([lang, t]) => [lang, fill(t[i])]));
    try {
      const res = await fetch('https://api.onesignal.com/notifications', {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          app_id: appId,
          target_channel: 'push',
          include_aliases: { external_id: users },
          headings: pick(0),
          contents: pick(1),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      // OneSignal answers 200 with « errors » when no phone is registered.
      const result: any = await res.json().catch(() => ({}));
      const problem = result.errors ? ` ${JSON.stringify(result.errors)}` : '';
      console.log(`[push] ${row.notification_type}: OneSignal ${res.status}${problem}`);
    } catch (error: any) {
      console.warn(`[push] ${error?.message}`);
    }
  }
}

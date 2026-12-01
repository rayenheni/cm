import type { Reservation } from '../src/lib/api-types.js';

/**
 * Pure functions producing e-mail content, so templates are testable without SMTP.
 * Kept in one module so the firm notification and the visitor receipt stay consistent.
 */

interface Labels { fr: string; ar: string; en: string }
type Lang = 'fr' | 'ar' | 'en';
const langOf = (value: string): Lang => (value === 'ar' ? 'ar' : value === 'en' ? 'en' : 'fr');

export const STATUS_LABELS: Record<Reservation['status'], Labels> = {
  new: { fr: 'Reçue — en attente de traitement', ar: 'تم استلامها — في انتظار المعالجة', en: 'Received — awaiting review' },
  contacted: { fr: 'Prise en charge — le cabinet vous a contacté', ar: 'قيد المعالجة — تواصل معك المكتب', en: 'In progress — the firm has contacted you' },
  closed: { fr: 'Clôturée', ar: 'مغلقة', en: 'Closed' },
};
export const URGENCY_LABELS: Record<Reservation['urgency'], Labels> = {
  normal: { fr: 'Normale', ar: 'عادية', en: 'Normal' },
  '48h': { fr: 'Sous 48 h', ar: 'خلال 48 ساعة', en: 'Within 48 hours' },
  urgent: { fr: 'Urgente (délai / convocation)', ar: 'مستعجلة (أجل / استدعاء)', en: 'Urgent (deadline / summons)' },
};

const escape = (value: string) =>
  value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
/** Header values and subjects must stay single-line: strip control characters and line breaks. */
const singleLine = (value: string) => value.replace(/[\r\n\0]+/g, ' ').trim();

const FONT = "Georgia,'Times New Roman',serif";

function shell(lang: Lang, title: string, body: string, footer: string): string {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const align = dir === 'rtl' ? 'right' : 'left';
  return `<!doctype html>
<html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head>
<body style="margin:0;padding:0;background:#f6f3ec;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ec;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e4dccd;border-radius:10px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#241a1c;">
<tr><td style="background:#24070e;padding:22px 28px;" align="${align}">
  <div style="font-family:${FONT};font-size:22px;letter-spacing:2px;color:#f6f3ec;font-weight:bold;">CMCB</div>
  <div style="font-size:11px;letter-spacing:1.5px;color:#a0805a;text-transform:uppercase;margin-top:4px;">Avocat &amp; conseils · Msaken, Sousse</div>
</td></tr>
<tr><td style="height:3px;background:#a0805a;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td style="padding:30px 28px 8px;" align="${align}">
  <h1 style="margin:0;font-family:${FONT};font-size:22px;line-height:1.3;color:#5d1626;">${escape(title)}</h1>
</td></tr>
<tr><td style="padding:16px 28px 30px;font-size:14px;line-height:1.6;color:#3d3234;" align="${align}">${body}</td></tr>
<tr><td style="padding:18px 28px;background:#f6f3ec;border-top:1px solid #e4dccd;font-size:11px;line-height:1.6;color:#6f6466;" align="${align}">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

const codeBlock = (code: string, label: string) =>
  `<div style="margin:18px 0;padding:16px;border:1px dashed #c9b291;border-radius:8px;background:#fbf8f1;text-align:center;">
     <div style="font-size:10px;letter-spacing:2px;color:#6f6466;text-transform:uppercase;margin-bottom:6px;">${escape(label)}</div>
     <div style="font-family:Consolas,Menlo,monospace;font-size:24px;letter-spacing:3px;color:#24070e;font-weight:bold;">${escape(code)}</div>
   </div>`;
const row = (label: string, value: string) =>
  `<tr><td style="padding:6px 0;font-size:12px;color:#6f6466;vertical-align:top;width:38%;">${escape(label)}</td><td style="padding:6px 0;font-size:13px;color:#241a1c;">${escape(value)}</td></tr>`;
const table = (rows: string[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #efe8db;border-bottom:1px solid #efe8db;margin:18px 0;">${rows.join('')}</table>`;
const quoted = (text: string, label: string) =>
  `<div style="margin:14px 0 0;"><div style="font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#6f6466;margin-bottom:6px;">${escape(label)}</div>
   <div style="padding:14px 16px;background:#fbf8f1;border-left:3px solid #a0805a;border-radius:4px;font-size:13px;line-height:1.65;white-space:pre-wrap;color:#241a1c;">${escape(text)}</div></div>`;

/** Notification sent to the cabinet for every new request. */
export function firmNotification(r: Reservation): { subject: string; text: string; html: string } {
  const urgency = r.urgency === 'normal' ? '' : r.urgency === '48h' ? ' [48 h]' : ' [URGENT]';
  const subject = singleLine(`CMCB — Nouvelle demande ${r.code} : ${singleLine(r.domain)}${urgency}`);
  const text = [
    `Nouvelle demande de consultation ${r.code}`,
    `Reçue le ${r.createdAt}`,
    '',
    `Nom : ${r.name}`,
    `E-mail : ${r.email || '— (aucune adresse fournie, suivi par code uniquement)'}`,
    `Téléphone : ${r.phone || '—'}`,
    `Domaine : ${r.domain}`,
    `Urgence : ${URGENCY_LABELS[r.urgency].fr}`,
    `Langue : ${r.lang}`,
    `Consentement : ${r.consentAt}`,
    '',
    r.message,
    '',
    `Suivi : le client peut consulter l'avancement avec la référence ${r.code}.`,
    "Connectez-vous à l'espace admin pour traiter cette demande.",
  ].join('\n');
  const html = shell('fr', 'Nouvelle demande de consultation', [
    codeBlock(r.code, 'Référence'),
    table([
      row('Nom', r.name), row('E-mail', r.email || '— (aucune adresse fournie)'), row('Téléphone', r.phone || '—'),
      row('Domaine', r.domain), row('Urgence', URGENCY_LABELS[r.urgency].fr), row('Langue', r.lang.toUpperCase()),
      row('Reçue le', r.createdAt), row('Consentement', r.consentAt),
    ]),
    quoted(r.message, 'Message du client'),
    `<p style="margin:20px 0 0;font-size:12px;color:#6f6466;">Ceci est une <strong>demande</strong>, pas un rendez-vous confirmé. Répondez à cet e-mail pour écrire directement au client.</p>`,
  ].join(''), `Ne transmettez jamais d'information confidentielle à une adresse non vérifiée. Référence ${escape(r.code)}.`);
  return { subject, text, html };
}

const RECEIPT: Record<Lang, {
  subject: (code: string) => string; title: string; intro: string; labelCode: string;
  area: string; urgency: string; status: string; body: string; warning: string; contact: string; footer: string;
}> = {
  fr: {
    subject: code => `CMCB — Votre demande ${code} a bien été reçue`,
    title: 'Nous avons bien reçu votre demande.',
    intro: 'Le cabinet a enregistré votre demande de consultation. Une réponse vous sera adressée sous 24 heures ouvrées.',
    labelCode: 'Référence', area: 'Domaine', urgency: 'Urgence', status: 'Statut',
    body: 'Conservez cette référence : elle vous permet de suivre l’avancement de votre demande à tout moment.',
    warning: 'Ceci est une demande de consultation, pas un rendez-vous confirmé. Le cabinet vous contactera pour convenir d’un créneau.',
    contact: 'Un complément à apporter ? Écrivez au cabinet en précisant la référence.',
    footer: 'Cabinet CMCB — Maître Chaima Bhiri, avocat au Barreau de Tunisie. Message automatique : n’y répondez pas avec des informations confidentielles.',
  },
  ar: {
    subject: code => `CMCB — تم استلام طلبك ${code}`,
    title: 'توصّلنا بطلبك بنجاح.',
    intro: 'سجّل المكتب طلب الاستشارة الخاص بك. سيصلك رد خلال 24 ساعة عمل.',
    labelCode: 'المرجع', area: 'المجال', urgency: 'الاستعجال', status: 'الحالة',
    body: 'احتفظ بهذا المرجع: يمكّنك من متابعة حالة طلبك في أي وقت.',
    warning: 'هذا طلب استشارة وليس موعداً مؤكداً. سيتواصل معك المكتب لتحديد موعد.',
    contact: 'هل لديك معلومات إضافية؟ اكتب إلى المكتب مع ذكر المرجع.',
    footer: 'مكتب CMCB — الأستاذة شيماء البحيري، محامية لدى الهيئة الوطنية للمحامين بتونس. رسالة آلية: لا تُرسل معلومات سرية في الرد.',
  },
  en: {
    subject: code => `CMCB — Your request ${code} has been received`,
    title: 'We have received your request.',
    intro: 'The firm has recorded your consultation request. You will receive a response within 24 business hours.',
    labelCode: 'Reference', area: 'Area', urgency: 'Urgency', status: 'Status',
    body: 'Keep this reference: it lets you check the progress of your request at any time.',
    warning: 'This is a consultation request, not a confirmed appointment. The firm will contact you to agree on a time.',
    contact: 'Anything to add? Write to the firm and quote your reference.',
    footer: 'CMCB Law Firm — Chaima Bhiri, lawyer at the Tunisian Bar. Automated message: do not reply with further confidential information.',
  },
};

/** Confirmation sent to the visitor, in the language the request was written in. */
export function visitorReceipt(r: Reservation): { subject: string; text: string; html: string } {
  const lang = langOf(r.lang);
  const t = RECEIPT[lang];
  const subject = singleLine(t.subject(r.code));
  const status = STATUS_LABELS[r.status][lang];
  const urgency = URGENCY_LABELS[r.urgency][lang];
  const date = r.createdAt.slice(0, 16).replace('T', ' ');
  const text = [t.title, '', t.intro, '', `${t.labelCode} : ${r.code}`, `${t.area} : ${r.domain}`, `${t.urgency} : ${urgency}`, `${t.status} : ${status}`, '', t.body, '', t.warning, '', t.contact, '', t.footer].join('\n');
  const html = shell(lang, t.title, [
    `<p style="margin:0;">${escape(t.intro)}</p>`,
    codeBlock(r.code, t.labelCode),
    table([row(t.area, r.domain), row(t.urgency, urgency), row(t.status, status), row('Date', date)]),
    `<p style="margin:0;font-size:13px;">${escape(t.body)}</p>`,
    `<p style="margin:16px 0 0;padding:12px 14px;background:#fdf7e8;border:1px solid #ecd9a8;border-radius:6px;font-size:12px;color:#5c4a1e;">${escape(t.warning)}</p>`,
    `<p style="margin:16px 0 0;font-size:12px;color:#6f6466;">${escape(t.contact)}</p>`,
  ].join(''), escape(t.footer));
  return { subject, text, html };
}

/** Message the firm writes to the visitor from the admin panel. */
export function replyToVisitor(r: Reservation, message: string): { subject: string; text: string; html: string } {
  const lang = langOf(r.lang);
  const t = RECEIPT[lang];
  const heading = lang === 'ar' ? 'رد المكتب على طلبك' : lang === 'en' ? 'A reply from the firm' : 'Réponse du cabinet';
  const intro = lang === 'ar' ? 'رداً على طلب الاستشارة الخاص بك:' : lang === 'en' ? 'Further to your consultation request:' : 'Suite à votre demande de consultation :';
  const label = lang === 'ar' ? 'الرسالة' : 'Message';
  const text = `${intro}\n\n${message}\n\n${t.labelCode} : ${r.code}\n\n${t.footer}`;
  const html = shell(lang, heading, [
    `<p style="margin:0;">${escape(intro)}</p>`,
    quoted(message, label),
    `<p style="margin:18px 0 0;font-size:12px;color:#6f6466;">${escape(t.labelCode)} : <strong>${escape(r.code)}</strong></p>`,
  ].join(''), escape(t.footer));
  return { subject: singleLine(`CMCB — Réponse à votre demande ${r.code}`), text, html };
}

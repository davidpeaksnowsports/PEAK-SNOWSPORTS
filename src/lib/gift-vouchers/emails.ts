/**
 * Voucher emails, sent through Resend like every other email on the site.
 *
 *   deliver_to = 'buyer'      → the voucher goes to the buyer, to print,
 *                               forward or write in a card.
 *   deliver_to = 'recipient'  → the voucher goes to the recipient, and the
 *                               buyer gets a copy saying it has been sent.
 *   always                    → a notification to the office (GIFT_VOUCHER_TO,
 *                               default hello@peaksnowsports.com).
 *
 * Email clients ignore stylesheets and Tailwind, so the colours below are
 * inlined copies of the Winter Collection tokens in tailwind.config.ts.
 * Change them there first, then here.
 */
import { env } from './env';
import type { GiftVoucher } from './store';
import {
  VOUCHER_EXPIRY_LABEL,
  VOUCHER_TERMS,
  euros,
  officeInbox,
  voucherSender,
} from './config';

const C = {
  paper: '#FAFAFA',
  paper2: '#F2F2F3',
  ink: '#1A1A1A',
  ink70: '#5C5C5E',
  ink45: '#8A8A8D',
  accent: '#67458D',
} as const;

const SANS = "Geist, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const MONO = "'Courier New', Courier, monospace";
const SITE = 'https://www.peaksnowsports.com';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Subjects are a header: no line breaks, whatever a buyer typed. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? s;

export async function sendEmail(payload: Record<string, unknown>): Promise<string | null> {
  const key = env('RESEND_API_KEY');
  if (!key) return 'RESEND_API_KEY is not set';
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) return null;
    return `Resend ${resp.status}: ${(await resp.text()).slice(0, 300)}`;
  } catch (e) {
    return `Resend unreachable: ${(e as Error).message}`;
  }
}

/** The voucher itself, as an email-safe table. Mirrors VoucherCard.astro. */
function voucherBlock(v: GiftVoucher): string {
  const message = v.message
    ? `<tr><td style="padding:0 32px 8px;font-family:${SANS};font-size:17px;line-height:1.5;color:${C.paper};">&ldquo;${esc(v.message).replace(/\n/g, '<br>')}&rdquo;</td></tr>
       <tr><td style="padding:0 32px 24px;font-family:${MONO};font-size:12px;letter-spacing:1px;color:${C.ink45};">FROM ${esc(v.buyer_name.toUpperCase())}</td></tr>`
    : '';
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.ink};border-radius:4px;">
    <tr><td style="padding:28px 32px 0;font-family:${MONO};font-size:12px;letter-spacing:2px;color:${C.ink45};">PEAK SNOWSPORTS &middot; GIFT VOUCHER</td></tr>
    <tr><td style="padding:8px 32px 0;font-family:${SANS};font-size:64px;font-weight:700;line-height:1;letter-spacing:-2px;color:${C.paper};">${euros(v.amount_cents)}</td></tr>
    <tr><td style="padding:12px 32px 24px;font-family:${SANS};font-size:20px;font-weight:700;color:${C.paper};">For ${esc(v.recipient_name)}</td></tr>
    ${message}
    <tr><td style="padding:0 32px 28px;">
      <table role="presentation" cellpadding="0" cellspacing="0" style="background:${C.paper};border-radius:2px;">
        <tr><td style="padding:12px 18px;font-family:${MONO};font-size:22px;font-weight:700;letter-spacing:3px;color:${C.ink};">${esc(v.code)}</td></tr>
      </table>
      <p style="margin:10px 0 0;font-family:${MONO};font-size:12px;letter-spacing:1px;color:${C.ink45};">VALID UNTIL ${VOUCHER_EXPIRY_LABEL.toUpperCase()}</p>
    </td></tr>
  </table>`;
}

function howToUse(): string {
  const steps = [
    'Pick a lesson, group course or ski camp at peaksnowsports.com.',
    'Email hello@peaksnowsports.com or WhatsApp us with your dates and this code.',
    'We book you in and take the voucher off the price. Any balance stays on the code.',
  ];
  return `
  <p style="margin:32px 0 12px;font-family:${MONO};font-size:12px;letter-spacing:2px;color:${C.ink70};">HOW TO USE IT</p>
  ${steps
    .map(
      (s, i) =>
        `<p style="margin:0 0 10px;font-family:${SANS};font-size:16px;line-height:1.5;color:${C.ink};"><span style="color:${C.accent};font-weight:700;">${i + 1}.</span> ${s}</p>`,
    )
    .join('')}`;
}

function terms(): string {
  return `
  <p style="margin:32px 0 8px;font-family:${MONO};font-size:11px;letter-spacing:2px;color:${C.ink70};">TERMS</p>
  <p style="margin:0;font-family:${SANS};font-size:13px;line-height:1.5;color:${C.ink70};">${VOUCHER_TERMS.join(' ')}</p>`;
}

function layout(intro: string, v: GiftVoucher, printUrl: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Peak gift voucher</title></head>
<body style="margin:0;padding:0;background:${C.paper2};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper2};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.paper};border-radius:4px;">
        <tr><td style="padding:32px 32px 8px;">
          <img src="${SITE}/images/logos/peak-menu-logo.png" alt="Peak Snowsports" height="40" style="display:block;height:40px;width:auto;border:0;">
        </td></tr>
        <tr><td style="padding:16px 32px 24px;font-family:${SANS};font-size:17px;line-height:1.55;color:${C.ink};">${intro}</td></tr>
        <tr><td style="padding:0 32px;">${voucherBlock(v)}</td></tr>
        <tr><td style="padding:24px 32px 0;">
          <a href="${esc(printUrl)}" style="display:inline-block;background:${C.accent};color:${C.paper};font-family:${SANS};font-size:15px;font-weight:700;text-decoration:none;padding:14px 26px;border-radius:2px;">Print the voucher</a>
        </td></tr>
        <tr><td style="padding:0 32px 32px;">${howToUse()}${terms()}
          <p style="margin:32px 0 0;font-family:${SANS};font-size:15px;line-height:1.5;color:${C.ink};">See you on the mountain,<br>The Peak team</p>
          <p style="margin:8px 0 0;font-family:${MONO};font-size:12px;color:${C.ink70};">peaksnowsports.com &middot; hello@peaksnowsports.com</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

function voucherText(v: GiftVoucher, printUrl: string): string[] {
  return [
    `Peak Snowsports gift voucher: ${euros(v.amount_cents)}`,
    `For: ${v.recipient_name}`,
    v.message ? `Message: "${v.message}" from ${v.buyer_name}` : null,
    `Code: ${v.code}`,
    `Valid until: ${VOUCHER_EXPIRY_LABEL}`,
    '',
    `Print it: ${printUrl}`,
    '',
    'How to use it',
    '1. Pick a lesson, group course or ski camp at peaksnowsports.com.',
    '2. Email hello@peaksnowsports.com or WhatsApp us with your dates and this code.',
    '3. We book you in and take the voucher off the price. Any balance stays on the code.',
    '',
    `Terms: ${VOUCHER_TERMS.join(' ')}`,
    '',
    'See you on the mountain,',
    'The Peak team',
  ].filter((l): l is string => l !== null);
}

interface Outcome {
  /** Null when every customer email went; otherwise what failed. */
  customerError: string | null;
  officeError: string | null;
}

/** Send the voucher to whoever should have it, plus the office notification. */
export async function sendVoucherEmails(
  v: GiftVoucher,
  printUrl: string,
  { notifyOffice = true }: { notifyOffice?: boolean } = {},
): Promise<Outcome> {
  const from = voucherSender();
  const replyTo = 'hello@peaksnowsports.com';
  const amount = euros(v.amount_cents);
  const errors: string[] = [];

  if (v.deliver_to === 'recipient' && v.recipient_email) {
    const intro = `Hi ${esc(firstName(v.recipient_name))},<br><br>${esc(v.buyer_name)} has sent you a ${amount} Peak Snowsports gift voucher. It is good for any lesson, group course or ski camp with us in Morzine, Avoriaz, Les Gets or Ch&acirc;tel.`;
    const toRecipient = await sendEmail({
      from,
      to: [v.recipient_email],
      reply_to: replyTo,
      subject: oneLine(`${v.buyer_name} has sent you a Peak gift voucher`),
      html: layout(intro, v, printUrl),
      text: [`Hi ${firstName(v.recipient_name)},`, '', `${v.buyer_name} has sent you a ${amount} Peak Snowsports gift voucher.`, '', ...voucherText(v, printUrl)].join('\n'),
    });
    if (toRecipient) errors.push(`recipient: ${toRecipient}`);

    const buyerIntro = `Thanks, ${esc(firstName(v.buyer_name))}. We have emailed ${esc(v.recipient_name)}'s voucher to ${esc(v.recipient_email)}. Here is a copy for you, in case you want to print it for a card too.`;
    const toBuyer = await sendEmail({
      from,
      to: [v.buyer_email],
      reply_to: replyTo,
      subject: oneLine(`Your Peak gift voucher for ${v.recipient_name} has been sent`),
      html: layout(buyerIntro, v, printUrl),
      text: [`Thanks, ${firstName(v.buyer_name)}. We have emailed ${v.recipient_name}'s voucher to ${v.recipient_email}. A copy is below.`, '', ...voucherText(v, printUrl)].join('\n'),
    });
    if (toBuyer) errors.push(`buyer: ${toBuyer}`);
  } else {
    const intro = `Thanks, ${esc(firstName(v.buyer_name))}. Here is ${esc(v.recipient_name)}'s gift voucher. Print it, forward this email, or write the code in a card.`;
    const toBuyer = await sendEmail({
      from,
      to: [v.buyer_email],
      reply_to: replyTo,
      subject: oneLine(`Your Peak gift voucher for ${v.recipient_name}`),
      html: layout(intro, v, printUrl),
      text: [`Thanks, ${firstName(v.buyer_name)}. Here is ${v.recipient_name}'s gift voucher.`, '', ...voucherText(v, printUrl)].join('\n'),
    });
    if (toBuyer) errors.push(`buyer: ${toBuyer}`);
  }

  const customerError = errors.length ? errors.join('; ') : null;
  if (!notifyOffice) return { customerError, officeError: null };

  const officeError = await sendEmail({
    from,
    to: officeInbox(),
    reply_to: v.buyer_email,
    subject: oneLine(`${v.livemode ? '' : '[TEST] '}Gift voucher sold: ${amount} for ${v.recipient_name}, ${v.code}`),
    text: officeText(v, customerError).join('\n'),
  });

  return { customerError, officeError };
}

function officeText(v: GiftVoucher, customerError: string | null): string[] {
  return [
    v.livemode ? 'A gift voucher has been sold.' : 'TEST MODE: a test gift voucher was bought with Stripe test keys. No money moved.',
    '',
    `Code:        ${v.code}`,
    `Value:       ${euros(v.amount_cents)}`,
    `Valid until: ${VOUCHER_EXPIRY_LABEL}`,
    '',
    `Buyer:       ${v.buyer_name} <${v.buyer_email}>`,
    `Recipient:   ${v.recipient_name}${v.recipient_email ? ` <${v.recipient_email}>` : ''}`,
    `Sent to:     ${v.deliver_to === 'recipient' && v.recipient_email ? 'the recipient, copy to the buyer' : 'the buyer'}`,
    v.message ? `Message:     ${v.message}` : null,
    '',
    `Stripe:      ${v.stripe_payment_intent ?? v.stripe_session_id}`,
    '',
    customerError
      ? `PROBLEM: the voucher email did not go out (${customerError}). Resend it from Peak HQ, or forward this code by hand.`
      : 'The voucher email has gone out.',
    '',
    'To use it: look the code up in Peak HQ at /hq/vouchers, record the amount and the SkiOperator booking reference, then add the same amount to the booking in SkiOperator as an offline payment.',
  ].filter((l): l is string => l !== null);
}

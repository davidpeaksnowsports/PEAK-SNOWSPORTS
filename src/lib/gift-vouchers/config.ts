/**
 * Gift vouchers: the one place that says what Peak sells and on what terms.
 * The public page, Stripe Checkout, the emails, the printable voucher and
 * Peak HQ all read from here, so changing an amount or the expiry is one edit.
 *
 * Flow, start to finish:
 *   /gift-vouchers (form) → /api/gift-vouchers/checkout (creates a Stripe
 *   Checkout Session, code minted here and carried in its metadata) → Stripe →
 *   /gift-vouchers/thank-you and /api/gift-vouchers/webhook (both call
 *   fulfil(), which is idempotent on the session id) → Supabase `gift_vouchers`
 *   + emails via Resend → redeemed by staff at /hq/vouchers.
 */
import { env } from './env';
import { randomInt } from 'node:crypto';

/** Amounts on sale, in whole euros. */
export const VOUCHER_AMOUNTS = [50, 100, 150, 300] as const;
export type VoucherAmount = (typeof VOUCHER_AMOUNTS)[number];

export const isVoucherAmount = (n: number): n is VoucherAmount =>
  (VOUCHER_AMOUNTS as readonly number[]).includes(n);

/**
 * Every voucher sold this winter is valid until the end of the 2027/28
 * season, by David's decision (21 Dec 2026). A fixed date, not a rolling
 * period: change it here before selling into a later season.
 */
export const VOUCHER_EXPIRES_ON = '2028-04-30';
export const VOUCHER_EXPIRY_LABEL = '30 April 2028';
export const VOUCHER_EXPIRY_SEASON = 'the end of the 2027/28 season';

/** A personal message prints on the voucher, so keep it to a card's worth. */
export const MESSAGE_MAX = 300;

/** Short terms, shown on the page, at Stripe Checkout and on the voucher. */
export const VOUCHER_TERMS = [
  `Valid until ${VOUCHER_EXPIRY_LABEL} (${VOUCHER_EXPIRY_SEASON}).`,
  'Use it towards any Peak lesson, group course or ski camp, subject to availability.',
  'Book by quoting the code to our team. It cannot be entered in online checkout.',
  'Use it over more than one booking. Any balance stays on the code until it expires.',
  'No cash value. Not refundable or exchangeable for cash, and no change is given.',
  'Lost your code? We can resend it to the buyer or recipient email on file.',
] as const;

/** One line for Stripe Checkout's custom text, which has a 1,200 character cap. */
export const CHECKOUT_TERMS_LINE =
  `Valid until ${VOUCHER_EXPIRY_LABEL} on any Peak lesson, group course or ski camp, subject to availability. ` +
  'No cash value, non-refundable. Your voucher is emailed as soon as payment goes through.';

/**
 * Codes look like PEAK-7K3Q-M9XD. The alphabet drops 0/O, 1/I/L so a code
 * read over the phone cannot be misheard. 8 characters from 31 gives about
 * 850 billion codes, so guessing one is not a practical attack.
 */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_PATTERN = /^PEAK-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;

export function newVoucherCode(): string {
  const pick = () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  const block = () => Array.from({ length: 4 }, pick).join('');
  return `PEAK-${block()}-${block()}`;
}

/** Tidy a code typed by a person: case, spaces, missing dashes. */
export function normaliseCode(input: string): string {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '');
  const body = raw.startsWith('PEAK') ? raw.slice(4) : raw;
  if (body.length !== 8) return input.trim().toUpperCase();
  return `PEAK-${body.slice(0, 4)}-${body.slice(4)}`;
}

export const euros = (cents: number) =>
  new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);

/** Who gets the office notification, and who the emails come from. */
export const officeInbox = () =>
  (env('GIFT_VOUCHER_TO') || 'hello@peaksnowsports.com')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const voucherSender = () =>
  env('GIFT_VOUCHER_FROM') || 'Peak Snowsports <hello@peaksnowsports.com>';

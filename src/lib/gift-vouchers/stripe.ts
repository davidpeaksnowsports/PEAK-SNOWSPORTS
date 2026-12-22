/**
 * The handful of Stripe calls gift vouchers need, over plain fetch, the same
 * way the site already talks to Resend. No SDK: three endpoints do not justify
 * one, and this keeps the serverless bundle small.
 *
 * Env vars (Vercel Preview + Production, and local .env; never PUBLIC_):
 *   STRIPE_SECRET_KEY      sk_test_… on Preview and local, sk_live_… on
 *                          Production once you are ready to sell for real.
 *                          A restricted key (rk_…) works too if it can write
 *                          Checkout Sessions.
 *   STRIPE_WEBHOOK_SECRET  whsec_… from the webhook endpoint pointing at
 *                          /api/gift-vouchers/webhook
 *
 * The repo is public. Neither value is ever committed.
 */
import { env } from './env';
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.stripe.com/v1';

export const stripeKey = () => env('STRIPE_SECRET_KEY');
export const isStripeConfigured = () => Boolean(stripeKey());

/** The subset of a Checkout Session the voucher flow reads. */
export interface CheckoutSession {
  id: string;
  object: 'checkout.session';
  livemode: boolean;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  customer_details?: { email?: string | null; name?: string | null } | null;
  customer_email?: string | null;
  payment_intent?: string | { id: string } | null;
  metadata: Record<string, string>;
  url?: string | null;
}

/** Stripe's form encoding: nested keys in brackets, arrays by index. */
function encode(params: Record<string, unknown>, prefix = '', out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (v !== null && typeof v === 'object') encode(v as Record<string, unknown>, `${name}[${i}]`, out);
        else out.append(`${name}[${i}]`, String(v));
      });
    } else if (typeof value === 'object') {
      encode(value as Record<string, unknown>, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

export class StripeError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, params?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  const key = stripeKey();
  if (!key) throw new StripeError('STRIPE_SECRET_KEY is not set', 503);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    'Stripe-Version': '2024-06-20',
  };
  let url = `${API}${path}`;
  let body: string | undefined;
  if (params && method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = encode(params).toString();
  } else if (params) {
    url += `?${encode(params).toString()}`;
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  const resp = await fetch(url, { method, headers, body });
  const data = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!resp.ok) {
    throw new StripeError(data.error?.message ?? `Stripe ${resp.status}`, resp.status);
  }
  return data as T;
}

export const createCheckoutSession = (params: Record<string, unknown>, idempotencyKey: string) =>
  call<CheckoutSession>('POST', '/checkout/sessions', params, idempotencyKey);

export const retrieveCheckoutSession = (id: string) =>
  call<CheckoutSession>('GET', `/checkout/sessions/${encodeURIComponent(id)}`);

/** Session ids are cs_test_… or cs_live_…; anything else never reaches Stripe. */
export const isSessionId = (v: string) => /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(v);

export const paymentIntentId = (s: CheckoutSession) =>
  typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null);

/**
 * Verify a webhook's Stripe-Signature header, as Stripe's SDKs do:
 * HMAC-SHA256 of "<t>.<raw body>" with the endpoint secret, compared in
 * constant time against each v1 signature, and refused if older than the
 * tolerance so a captured request cannot be replayed later.
 */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  toleranceSeconds = 300,
  now = Math.floor(Date.now() / 1000),
): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('=', 2) as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || signatures.length === 0) return false;
  if (Math.abs(now - t) > toleranceSeconds) return false;

  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`, 'utf8').digest();
  return signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

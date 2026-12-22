/**
 * Stripe webhook for gift vouchers.
 *
 * In the Stripe Dashboard → Developers → Webhooks, add an endpoint at
 *   https://www.peaksnowsports.com/api/gift-vouchers/webhook
 * listening to:
 *   checkout.session.completed
 *   checkout.session.async_payment_succeeded
 * and put its signing secret in STRIPE_WEBHOOK_SECRET (Vercel, server-only).
 * Make one endpoint in test mode and one in live mode: each has its own secret.
 *
 * The event body is used only for its session id. fulfilSession() re-reads
 * the session from Stripe, so a forged or replayed body could at most make us
 * re-check a real session, and the signature check stops even that.
 *
 * Stripe posts application/json, which src/middleware.ts lets through: the
 * same-site check there applies to form content types only.
 */
import { env } from '../../../lib/gift-vouchers/env';
import type { APIRoute } from 'astro';
import { fulfilSession } from '../../../lib/gift-vouchers/fulfil';
import { StripeError, isSessionId, verifyStripeSignature } from '../../../lib/gift-vouchers/stripe';
import { publicUrl } from '../../../lib/public-origin';

export const prerender = false;

const HANDLED = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);

const reply = (status: number, text: string) =>
  new Response(text, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request, url }) => {
  const secret = env('STRIPE_WEBHOOK_SECRET');
  if (!secret) {
    console.error('[gift-vouchers] STRIPE_WEBHOOK_SECRET is not set');
    return reply(503, 'Webhook not configured');
  }

  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get('stripe-signature'), secret)) {
    return reply(400, 'Bad signature');
  }

  let event: { type?: string; data?: { object?: { id?: string; metadata?: Record<string, string> } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return reply(400, 'Bad JSON');
  }

  const session = event.data?.object;
  // Acknowledge everything else, including checkouts that are not vouchers,
  // so Stripe does not keep retrying events we never meant to handle.
  if (!event.type || !HANDLED.has(event.type)) return reply(200, 'Ignored');
  if (session?.metadata?.type !== 'gift_voucher' || !isSessionId(session.id ?? '')) {
    return reply(200, 'Not a gift voucher');
  }

  try {
    const result = await fulfilSession(session.id!, (id) =>
      `${publicUrl('/gift-vouchers/print', request, url)}?session_id=${id}`,
    );
    if (result.state === 'ready' && !result.recorded) {
      // Paid but not recorded: fail so Stripe retries once config is fixed.
      return reply(500, 'Ledger unavailable');
    }
    return reply(200, result.state);
  } catch (e) {
    // A session Stripe does not know will never become known: acknowledge it
    // so Stripe stops retrying. Anything else is worth a retry.
    if (e instanceof StripeError && e.status === 404) return reply(200, 'Unknown session');
    console.error('[gift-vouchers] webhook fulfilment failed:', (e as Error).message);
    return reply(500, 'Fulfilment failed');
  }
};

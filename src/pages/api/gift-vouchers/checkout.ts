/**
 * Start a gift voucher purchase: validate the form on /gift-vouchers, mint a
 * code, and hand the buyer to Stripe Checkout.
 *
 * Works with or without JavaScript. The page's script posts JSON and follows
 * the returned URL; with no script, the form posts urlencoded and gets a 303
 * straight to Stripe (or back to the form with ?error=… on a problem). The
 * urlencoded path passes the same-site check in src/middleware.ts.
 *
 * The code is minted here and travels in the session metadata, so the
 * thank-you page can show it as soon as Stripe says the session is paid. It
 * means nothing until then: a voucher exists only once fulfil() has recorded
 * it against a paid session.
 *
 * Env: STRIPE_SECRET_KEY (see src/lib/gift-vouchers/stripe.ts).
 */
import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import {
  CHECKOUT_TERMS_LINE,
  MESSAGE_MAX,
  VOUCHER_EXPIRES_ON,
  VOUCHER_EXPIRY_LABEL,
  isVoucherAmount,
  newVoucherCode,
} from '../../../lib/gift-vouchers/config';
import { StripeError, createCheckoutSession, isStripeConfigured } from '../../../lib/gift-vouchers/stripe';
import { publicUrl } from '../../../lib/public-origin';

export const prerender = false;

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
// The message keeps its line breaks; it is a note in a card.
const cleanMessage = (v: unknown) =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MESSAGE_MAX) : '';

const ERRORS = {
  amount: 'Pick a voucher amount.',
  buyer: 'Add your name and a valid email, so we can send you the voucher.',
  recipient: "Add the name of the person you're buying for.",
  recipient_email: "Add the recipient's email, or choose to have the voucher sent to you.",
  terms: 'Please accept the voucher terms.',
  unavailable: 'Online voucher sales are not switched on yet. Email hello@peaksnowsports.com and we will sort one for you today.',
  stripe: 'We could not reach our payment provider. Please try again, or email hello@peaksnowsports.com.',
} as const;
type ErrorKey = keyof typeof ERRORS;

export const POST: APIRoute = async ({ request, url }) => {
  const wantsJson = (request.headers.get('content-type') ?? '').includes('application/json');

  const fail = (key: ErrorKey, status: number) =>
    wantsJson
      ? new Response(JSON.stringify({ error: ERRORS[key], field: key }), {
          status,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      : Response.redirect(publicUrl(`/gift-vouchers?error=${key}#buy`, request, url), 303);

  let body: Record<string, unknown> = {};
  try {
    body = wantsJson
      ? ((await request.json()) as Record<string, unknown>)
      : Object.fromEntries((await request.formData()).entries());
  } catch {
    return fail('amount', 400);
  }

  // Honeypot: a filled "company" field is a bot. Send it back to the page.
  if (clean(body.company, 200)) return fail('amount', 422);

  const amount = Number(body.amount);
  const buyerName = clean(body.buyer_name, 120);
  const buyerEmail = clean(body.buyer_email, 200).toLowerCase();
  const recipientName = clean(body.recipient_name, 120);
  const deliverTo = body.deliver_to === 'recipient' ? 'recipient' : 'buyer';
  const recipientEmail = deliverTo === 'recipient' ? clean(body.recipient_email, 200).toLowerCase() : '';
  const message = cleanMessage(body.message);
  const acceptedTerms = body.terms === 'on' || body.terms === true || body.terms === 'true';

  if (!isVoucherAmount(amount)) return fail('amount', 422);
  if (!buyerName || !isEmail(buyerEmail)) return fail('buyer', 422);
  if (!recipientName) return fail('recipient', 422);
  if (deliverTo === 'recipient' && !isEmail(recipientEmail)) return fail('recipient_email', 422);
  if (!acceptedTerms) return fail('terms', 422);

  if (!isStripeConfigured()) return fail('unavailable', 503);

  const code = newVoucherCode();
  const amountCents = amount * 100;
  const metadata = {
    type: 'gift_voucher',
    code,
    amount_cents: String(amountCents),
    expires_on: VOUCHER_EXPIRES_ON,
    buyer_name: buyerName,
    buyer_email: buyerEmail,
    recipient_name: recipientName,
    recipient_email: recipientEmail,
    deliver_to: deliverTo,
    message,
  };

  try {
    const session = await createCheckoutSession(
      {
        mode: 'payment',
        // Card only (Apple Pay and Google Pay ride on it). Slower methods such
        // as bank debits confirm days later, and a Christmas voucher has to
        // arrive now.
        payment_method_types: ['card'],
        customer_email: buyerEmail,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: amountCents,
              product_data: {
                name: `Peak Snowsports gift voucher, €${amount}`,
                description: `For ${recipientName}. Emailed straight away as a printable voucher with a unique code. Valid until ${VOUCHER_EXPIRY_LABEL} on any Peak lesson, group course or ski camp, subject to availability.`,
              },
            },
          },
        ],
        metadata,
        payment_intent_data: {
          description: `Gift voucher ${code} (€${amount}) for ${recipientName}`,
          metadata: { type: 'gift_voucher', code, amount_cents: String(amountCents) },
        },
        custom_text: { submit: { message: CHECKOUT_TERMS_LINE } },
        success_url: `${publicUrl('/gift-vouchers/thank-you', request, url)}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: publicUrl(`/gift-vouchers?amount=${amount}#buy`, request, url),
      },
      randomUUID(),
    );

    if (!session.url) throw new StripeError('Checkout Session has no url', 502);

    return wantsJson
      ? new Response(JSON.stringify({ url: session.url }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        })
      : Response.redirect(session.url, 303);
  } catch (e) {
    console.error('[gift-vouchers] checkout failed:', (e as Error).message);
    return fail('stripe', 502);
  }
};

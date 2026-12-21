/**
 * Turn a paid Stripe Checkout Session into a voucher: record it, then email it.
 *
 * Called from two places, on purpose:
 *   - the webhook (/api/gift-vouchers/webhook), which is the guarantee: Stripe
 *     retries it for days if we fail;
 *   - the thank-you page, so the buyer sees the code the moment they land,
 *     even if the webhook is a few seconds behind or misconfigured.
 *
 * Both are safe to run any number of times. The session is always re-read
 * from Stripe rather than trusted from a request body, the ledger insert is
 * unique on the session id, and only the call whose insert wins sends email.
 */
import {
  CODE_PATTERN,
  MESSAGE_MAX,
  VOUCHER_EXPIRES_ON,
  isVoucherAmount,
} from './config';
import { sendVoucherEmails } from './emails';
import { isLedgerConfigured, markEmailed, recordVoucher, type GiftVoucher, type NewGiftVoucher } from './store';
import { paymentIntentId, retrieveCheckoutSession, type CheckoutSession } from './stripe';

export type FulfilResult =
  | { state: 'invalid' }
  | { state: 'pending' }
  | { state: 'ready'; voucher: GiftVoucher; recorded: boolean };

/** Read the voucher Stripe is holding for us in the session metadata. */
export function voucherFromSession(s: CheckoutSession): NewGiftVoucher | null {
  const m = s.metadata ?? {};
  if (m.type !== 'gift_voucher' || !CODE_PATTERN.test(m.code ?? '')) return null;

  const amountCents = Number(m.amount_cents);
  if (!isVoucherAmount(amountCents / 100)) return null;
  // What was paid must be what the voucher is worth.
  if (s.amount_total !== amountCents || (s.currency ?? '').toLowerCase() !== 'eur') return null;

  const recipientEmail = (m.recipient_email ?? '').trim() || null;
  const buyerEmail = (m.buyer_email || s.customer_details?.email || s.customer_email || '').trim();
  if (!buyerEmail) return null;

  return {
    code: m.code,
    amount_cents: amountCents,
    balance_cents: amountCents,
    currency: 'eur',
    expires_on: m.expires_on || VOUCHER_EXPIRES_ON,
    buyer_name: (m.buyer_name || s.customer_details?.name || 'A friend').trim(),
    buyer_email: buyerEmail,
    recipient_name: (m.recipient_name || 'you').trim(),
    recipient_email: recipientEmail,
    deliver_to: m.deliver_to === 'recipient' && recipientEmail ? 'recipient' : 'buyer',
    message: (m.message ?? '').trim().slice(0, MESSAGE_MAX) || null,
    stripe_session_id: s.id,
    stripe_payment_intent: paymentIntentId(s),
    livemode: s.livemode,
  };
}

/** For display only, when the ledger cannot be reached. */
function unrecorded(v: NewGiftVoucher): GiftVoucher {
  return {
    ...v,
    id: '',
    status: 'active',
    emailed_at: null,
    email_error: null,
    notes: null,
    created_at: new Date().toISOString(),
  };
}

export async function fulfilSession(
  sessionId: string,
  printUrlFor: (sessionId: string) => string,
): Promise<FulfilResult> {
  const session = await retrieveCheckoutSession(sessionId);
  const draft = voucherFromSession(session);
  if (!draft) return { state: 'invalid' };
  if (session.payment_status !== 'paid') return { state: 'pending' };

  if (!isLedgerConfigured()) {
    // Paid, but nowhere to record it. The buyer still sees their code on the
    // thank-you page, and the webhook returns 500 so Stripe keeps retrying
    // until the env vars are fixed. No email: without the ledger there is no
    // way to know whether one already went.
    console.error(`[gift-vouchers] ledger not configured; ${draft.code} (${session.id}) is paid but unrecorded`);
    return { state: 'ready', voucher: unrecorded(draft), recorded: false };
  }

  const { voucher, created } = await recordVoucher(draft);
  if (created) {
    const { customerError, officeError } = await sendVoucherEmails(voucher, printUrlFor(session.id));
    if (customerError) console.error(`[gift-vouchers] ${voucher.code}: ${customerError}`);
    if (officeError) console.error(`[gift-vouchers] ${voucher.code} office notification: ${officeError}`);
    await markEmailed(voucher.id, customerError);
    voucher.emailed_at = customerError ? null : new Date().toISOString();
    voucher.email_error = customerError;
  }
  return { state: 'ready', voucher, recorded: true };
}

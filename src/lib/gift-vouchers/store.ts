/**
 * The gift voucher ledger in Supabase (migration 0020).
 *
 * Two kinds of access, deliberately kept apart:
 *
 *  - The server, fulfilling a paid Stripe session, has no signed-in user, so
 *    it writes with the SERVICE-ROLE key. This is the only place on the site
 *    that uses it, and it is used only from the checkout fulfilment path and
 *    the printable voucher page, both keyed on a Stripe session id that the
 *    server has just confirmed with Stripe. Never import this module from a
 *    portal page.
 *  - Staff in Peak HQ read and redeem with their own session, through
 *    row-level security and the redeem_gift_voucher() function. Those calls
 *    live in src/pages/hq/vouchers.astro and take the HQ client.
 *
 * Env vars (server-only, Vercel Preview + Production):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { env } from './env';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface GiftVoucher {
  id: string;
  code: string;
  amount_cents: number;
  balance_cents: number;
  currency: string;
  status: 'active' | 'cancelled';
  expires_on: string;
  buyer_name: string;
  buyer_email: string;
  recipient_name: string;
  recipient_email: string | null;
  deliver_to: 'buyer' | 'recipient';
  message: string | null;
  stripe_session_id: string;
  stripe_payment_intent: string | null;
  livemode: boolean;
  emailed_at: string | null;
  email_error: string | null;
  notes: string | null;
  created_at: string;
}

export type NewGiftVoucher = Omit<
  GiftVoucher,
  'id' | 'status' | 'emailed_at' | 'email_error' | 'notes' | 'created_at'
>;

let admin: SupabaseClient | null = null;

export function isLedgerConfigured(): boolean {
  return Boolean(env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY'));
}

function ledger(): SupabaseClient {
  if (!admin) {
    admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}

/**
 * Insert the voucher for a paid session, or return the one already there.
 * `created` is true only for the call whose insert won, which is the call
 * that sends the emails, so a webhook retry racing the thank-you page cannot
 * send them twice.
 */
export async function recordVoucher(
  v: NewGiftVoucher,
): Promise<{ voucher: GiftVoucher; created: boolean }> {
  const db = ledger();
  const { data, error } = await db
    .from('gift_vouchers')
    .upsert(v, { onConflict: 'stripe_session_id', ignoreDuplicates: true })
    .select('*');
  if (error) throw new Error(`gift_vouchers insert failed: ${error.message}`);

  if (data && data.length > 0) return { voucher: data[0] as GiftVoucher, created: true };

  const existing = await voucherForSession(v.stripe_session_id);
  if (!existing) throw new Error('gift_vouchers: conflict on insert but no row found');
  return { voucher: existing, created: false };
}

export async function voucherForSession(sessionId: string): Promise<GiftVoucher | null> {
  const { data, error } = await ledger()
    .from('gift_vouchers')
    .select('*')
    .eq('stripe_session_id', sessionId)
    .maybeSingle();
  if (error) throw new Error(`gift_vouchers read failed: ${error.message}`);
  return (data as GiftVoucher) ?? null;
}

export async function markEmailed(id: string, error: string | null): Promise<void> {
  await ledger()
    .from('gift_vouchers')
    .update(
      error
        ? { email_error: error, updated_at: new Date().toISOString() }
        : { emailed_at: new Date().toISOString(), email_error: null, updated_at: new Date().toISOString() },
    )
    .eq('id', id);
}

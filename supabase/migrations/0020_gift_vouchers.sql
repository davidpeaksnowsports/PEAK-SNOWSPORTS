-- Gift vouchers: the ledger behind /gift-vouchers.
--
-- A voucher is bought on the public site through Stripe Checkout. When Stripe
-- confirms payment, the site (src/lib/gift-vouchers/fulfil.ts) writes one row
-- here with the service-role key, keyed on the Checkout Session id so a
-- webhook retry and the thank-you page can both try without creating two.
--
-- SkiOperator has no gift card product, so redemption happens in Peak HQ:
-- staff look a code up at /hq/vouchers, record the amount used against a
-- SkiOperator booking reference, and record the same amount on that booking
-- as an offline payment. Partial use is allowed; the balance carries over.
--
-- Staff can read both tables. Nobody can write them directly: inserts come
-- from the server with the service role, and redemption goes through
-- redeem_gift_voucher(), which checks the balance under a row lock.

create table public.gift_vouchers (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique check (code ~ '^PEAK-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$'),
  amount_cents       integer not null check (amount_cents > 0),
  balance_cents      integer not null check (balance_cents >= 0),
  currency           text not null default 'eur',
  status             text not null default 'active' check (status in ('active', 'cancelled')),
  expires_on         date not null,

  buyer_name         text not null,
  buyer_email        text not null,
  recipient_name     text not null,
  recipient_email    text,
  -- 'buyer': the voucher is emailed to the buyer to print or forward.
  -- 'recipient': it goes straight to recipient_email, with a copy to the buyer.
  deliver_to         text not null default 'buyer' check (deliver_to in ('buyer', 'recipient')),
  message            text,

  stripe_session_id  text not null unique,
  stripe_payment_intent text,
  -- False for vouchers bought with Stripe test keys. HQ labels them TEST and
  -- refuses to redeem them, so a test purchase can never be spent on a lesson.
  livemode           boolean not null,

  emailed_at         timestamptz,
  email_error        text,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint balance_within_amount check (balance_cents <= amount_cents)
);

comment on table public.gift_vouchers is
  'Gift vouchers sold through Stripe Checkout on /gift-vouchers. Written by the server (service role) on payment; read and redeemed by staff in Peak HQ.';

create index gift_vouchers_created_at_idx on public.gift_vouchers (created_at desc);
create index gift_vouchers_buyer_email_idx on public.gift_vouchers (lower(buyer_email));
create index gift_vouchers_recipient_email_idx on public.gift_vouchers (lower(recipient_email));

create table public.gift_voucher_redemptions (
  id            uuid primary key default gen_random_uuid(),
  voucher_id    uuid not null references public.gift_vouchers (id) on delete cascade,
  amount_cents  integer not null check (amount_cents > 0),
  booking_ref   text not null check (length(trim(booking_ref)) > 0),
  note          text,
  redeemed_by   uuid references public.staff_members (id) on delete set null,
  redeemed_at   timestamptz not null default now()
);

comment on table public.gift_voucher_redemptions is
  'Each use of a gift voucher against a SkiOperator booking. Written only by redeem_gift_voucher().';

create index gift_voucher_redemptions_voucher_idx
  on public.gift_voucher_redemptions (voucher_id, redeemed_at);

-- RLS: staff read, nobody writes through the API.
alter table public.gift_vouchers enable row level security;
alter table public.gift_voucher_redemptions enable row level security;

create policy "staff read gift vouchers"
  on public.gift_vouchers for select to authenticated
  using (public.staff_is_active());

create policy "staff read gift voucher redemptions"
  on public.gift_voucher_redemptions for select to authenticated
  using (public.staff_is_active());

-- Redeem part or all of a voucher. Returns the voucher's new balance.
-- Raises a readable error for HQ to show when the voucher cannot be used.
create function public.redeem_gift_voucher(
  p_code text,
  p_amount_cents integer,
  p_booking_ref text,
  p_note text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.gift_vouchers%rowtype;
begin
  if not public.staff_is_active() then
    raise exception 'Only Peak staff can redeem vouchers.' using errcode = '42501';
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'Enter an amount above zero.' using errcode = '22023';
  end if;

  if p_booking_ref is null or length(trim(p_booking_ref)) = 0 then
    raise exception 'Enter the SkiOperator booking reference.' using errcode = '22023';
  end if;

  select * into v
    from public.gift_vouchers
   where code = upper(trim(p_code))
     for update;

  if not found then
    raise exception 'No voucher has that code.' using errcode = 'P0002';
  end if;
  if v.status <> 'active' then
    raise exception 'This voucher has been cancelled.' using errcode = '22023';
  end if;
  if not v.livemode then
    raise exception 'This is a test voucher and cannot be used on a booking.' using errcode = '22023';
  end if;
  if v.expires_on < (now() at time zone 'Europe/Paris')::date then
    raise exception 'This voucher expired on %.', to_char(v.expires_on, 'DD Mon YYYY') using errcode = '22023';
  end if;
  if p_amount_cents > v.balance_cents then
    raise exception 'That is more than the balance of EUR %.', to_char(v.balance_cents / 100.0, 'FM999990.00') using errcode = '22023';
  end if;

  insert into public.gift_voucher_redemptions (voucher_id, amount_cents, booking_ref, note, redeemed_by)
  values (v.id, p_amount_cents, trim(p_booking_ref), nullif(trim(coalesce(p_note, '')), ''), auth.uid());

  update public.gift_vouchers
     set balance_cents = balance_cents - p_amount_cents,
         updated_at = now()
   where id = v.id;

  return v.balance_cents - p_amount_cents;
end;
$$;

revoke all on function public.redeem_gift_voucher(text, integer, text, text) from public, anon;
grant execute on function public.redeem_gift_voucher(text, integer, text, text) to authenticated;

-- Cancel a voucher, e.g. after a refund in Stripe. Managers only.
create function public.cancel_gift_voucher(p_code text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.staff_is_manager() then
    raise exception 'Only managers can cancel vouchers.' using errcode = '42501';
  end if;

  update public.gift_vouchers
     set status = 'cancelled',
         notes = concat_ws(E'\n', notes,
           to_char(now() at time zone 'Europe/Paris', 'DD Mon YYYY HH24:MI') || ' cancelled'
           || coalesce(': ' || nullif(trim(p_note), ''), '')),
         updated_at = now()
   where code = upper(trim(p_code)) and status = 'active';

  if not found then
    raise exception 'No active voucher has that code.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.cancel_gift_voucher(text, text) from public, anon;
grant execute on function public.cancel_gift_voucher(text, text) to authenticated;

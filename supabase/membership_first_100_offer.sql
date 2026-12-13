-- Reserve up to 100 unique accounts for the introductory membership offer.
-- Expired unpaid checkouts release their slot after two hours.
create table if not exists public.membership_offer_reservations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  slot_number integer not null unique check (slot_number between 1 and 100),
  plan_code text not null check (plan_code in ('member_monthly', 'member_yearly')),
  status text not null default 'reserved' check (status in ('reserved', 'paid')),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

alter table public.membership_offer_reservations enable row level security;

create or replace function public.reserve_membership_offer_slot(p_user_id uuid, p_plan_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.membership_offer_reservations%rowtype;
  available_slot integer;
begin
  if p_plan_code not in ('member_monthly', 'member_yearly') then
    raise exception 'Invalid membership plan';
  end if;

  perform pg_advisory_xact_lock(hashtext('wsh_membership_first_100_offer'));
  delete from public.membership_offer_reservations
    where status = 'reserved' and expires_at <= now();

  select * into existing from public.membership_offer_reservations where user_id = p_user_id;
  if found then
    if existing.status = 'paid' then return true; end if;
    update public.membership_offer_reservations
      set plan_code = p_plan_code, expires_at = now() + interval '2 hours'
      where user_id = p_user_id;
    return true;
  end if;

  select slots.slot_number into available_slot
    from generate_series(1, 100) as slots(slot_number)
    where not exists (
      select 1 from public.membership_offer_reservations reservation
      where reservation.slot_number = slots.slot_number
    )
    order by slots.slot_number
    limit 1;

  if available_slot is null then return false; end if;
  insert into public.membership_offer_reservations(user_id, slot_number, plan_code, expires_at)
    values (p_user_id, available_slot, p_plan_code, now() + interval '2 hours');
  return true;
end;
$$;

create or replace function public.complete_membership_offer_reservation(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('wsh_membership_first_100_offer'));
  update public.membership_offer_reservations
    set status = 'paid', expires_at = null
    where user_id = p_user_id and status = 'reserved';
end;
$$;

create or replace function public.release_membership_offer_reservation(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('wsh_membership_first_100_offer'));
  delete from public.membership_offer_reservations
    where user_id = p_user_id and status = 'reserved';
end;
$$;

revoke all on function public.reserve_membership_offer_slot(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_membership_offer_reservation(uuid) from public, anon, authenticated;
revoke all on function public.release_membership_offer_reservation(uuid) from public, anon, authenticated;
grant execute on function public.reserve_membership_offer_slot(uuid, text) to service_role;
grant execute on function public.complete_membership_offer_reservation(uuid) to service_role;
grant execute on function public.release_membership_offer_reservation(uuid) to service_role;

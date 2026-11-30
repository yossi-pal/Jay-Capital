-- ============================================================
-- 029  Default interest on/off per loan
--
-- Default interest (lib/ledger.ts, DEFAULT INTEREST) is charged when interest
-- is still unpaid after the 15th. This adds a switch on each loan so it can be
-- turned off for a loan. Existing loans and new loans start with it ON, which
-- is how every loan has behaved since default interest went live.
--
-- loan_summary and lender_loans() expose the switch so the borrower, staff and
-- lender pages all calculate the same figures. Nothing else changes: the view
-- keeps security_invoker = on, and the function keeps its lender-only filter
-- and grants.
-- ============================================================

alter table public.loans
  add column if not exists default_interest boolean not null default true;

-- ---------- loan_summary: same columns, new one at the end ----------
create or replace view public.loan_summary
with (security_invoker = on) as
select
  l.id as loan_id, l.loan_number, l.property, l.loan_amount, l.acquisition,
  l.construction, l.annual_rate, l.closing_date, l.status, l.access_token,
  b.id as borrower_id, b.name as borrower_name, b.email as borrower_email,
  b.phone as borrower_phone, ld.name as lender_name,
  l.acquisition + coalesce(dr.total_draws, 0)                    as total_disbursed,
  l.loan_amount - (l.acquisition + coalesce(dr.total_draws, 0))  as remaining_draw,
  coalesce(dr.total_interest, 0)                                 as accrued_interest,
  coalesce(pm.total_paid, 0)                                     as total_paid,
  l.is_entity, l.entity_name, l.lender_id, ld.short_name as lender_short_name,
  l.paid_off_date,
  l.interest_reserve_months, l.interest_reserve_monthly,
  l.interest_reserve_total,
  l.default_interest
from public.loans l
join public.borrowers b on b.id = l.borrower_id
left join public.lenders ld on ld.id = l.lender_id
left join (
  select dd.loan_id,
    sum(dd.amount) filter (where dd.description = 'Construction Draw') as total_draws,
    sum(coalesce(dd.interest_accrued, 0))                              as total_interest
  from public.draw_details dd group by dd.loan_id
) dr on dr.loan_id = l.id
left join (
  select payments.loan_id, sum(payments.amount) as total_paid
  from public.payments group by payments.loan_id
) pm on pm.loan_id = l.id;

alter view public.loan_summary set (security_invoker = on);

-- ---------- lender_loans(): add the switch ----------
-- The returned columns change, so the function is dropped and recreated with
-- the same body and filter as migration 027.
drop function if exists public.lender_loans();

create function public.lender_loans()
returns table (
  loan_id uuid, loan_number text, property text,
  loan_amount numeric, acquisition numeric, construction numeric, annual_rate numeric,
  closing_date date, status text, paid_off_date date,
  lender_id uuid, lender_name text,
  borrower_name text, borrower_email text, borrower_phone text,
  is_entity boolean, entity_name text,
  total_disbursed numeric, remaining_draw numeric, accrued_interest numeric, total_paid numeric,
  interest_reserve_months integer, interest_reserve_monthly numeric, interest_reserve_total numeric,
  default_interest boolean
)
language sql stable security definer
set search_path = public
as $$
  select s.loan_id, s.loan_number, s.property,
         s.loan_amount, s.acquisition, s.construction, s.annual_rate,
         s.closing_date, s.status, s.paid_off_date,
         s.lender_id, s.lender_name,
         s.borrower_name, s.borrower_email, s.borrower_phone,
         s.is_entity, s.entity_name,
         s.total_disbursed, s.remaining_draw, s.accrued_interest, s.total_paid,
         s.interest_reserve_months, s.interest_reserve_monthly, s.interest_reserve_total,
         s.default_interest
  from public.loan_summary s
  where s.lender_id in (select public.my_lender_ids())
    and s.status <> 'pending'
  order by s.loan_number
$$;

revoke execute on function public.lender_loans() from public, anon;
grant execute on function public.lender_loans() to authenticated;

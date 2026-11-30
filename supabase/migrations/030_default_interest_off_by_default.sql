-- ============================================================
-- 030  Default interest: off unless turned on
--
-- Migration 029 started every loan with default interest ON. It is now OFF
-- by default: new loans start off, and every existing loan is switched off,
-- so default interest applies only to loans an admin turns it on for.
--
-- Lenders must not learn whether a loan has it switched off, so
-- lender_loans() now returns default_interest only when it is on (true) and
-- null otherwise. Same columns, body, filter and grants as migration 029.
-- ============================================================

alter table public.loans alter column default_interest set default false;

update public.loans set default_interest = false where default_interest;

create or replace function public.lender_loans()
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
         case when s.default_interest then true end
  from public.loan_summary s
  where s.lender_id in (select public.my_lender_ids())
    and s.status <> 'pending'
  order by s.loan_number
$$;

revoke execute on function public.lender_loans() from public, anon;
grant execute on function public.lender_loans() to authenticated;

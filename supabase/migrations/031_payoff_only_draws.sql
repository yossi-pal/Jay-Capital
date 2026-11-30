-- ============================================================
-- 031  Payoff-only draws
--
-- A draw saved with description 'Payoff Only Draw' (lib/draw-kinds.ts) is
-- added to the principal on the payoff letter only: no interest, no draw fee,
-- never on statements, the borrower portal or anything a lender sees.
--
-- 1. loan_summary: such a draw reduces remaining_draw, so it comes out of
--    what the borrower can still request. total_disbursed is unchanged (it
--    stays in step with the statements, which leave the draw out). Same
--    columns, in the same order, as migration 029; security_invoker stays on.
-- 2. lender_draws(): no longer returns payoff-only draws. Same columns,
--    lender-only filter and grants as migration 026.
-- No table changes and no row level security policy is touched.
-- ============================================================

create or replace view public.loan_summary
with (security_invoker = on) as
select
  l.id as loan_id, l.loan_number, l.property, l.loan_amount, l.acquisition,
  l.construction, l.annual_rate, l.closing_date, l.status, l.access_token,
  b.id as borrower_id, b.name as borrower_name, b.email as borrower_email,
  b.phone as borrower_phone, ld.name as lender_name,
  l.acquisition + coalesce(dr.total_draws, 0)                    as total_disbursed,
  l.loan_amount - (l.acquisition + coalesce(dr.total_draws, 0) + coalesce(dr.payoff_only_draws, 0))
                                                                 as remaining_draw,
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
    sum(dd.amount) filter (where dd.description = 'Payoff Only Draw')  as payoff_only_draws,
    sum(coalesce(dd.interest_accrued, 0))                              as total_interest
  from public.draw_details dd group by dd.loan_id
) dr on dr.loan_id = l.id
left join (
  select payments.loan_id, sum(payments.amount) as total_paid
  from public.payments group by payments.loan_id
) pm on pm.loan_id = l.id;

alter view public.loan_summary set (security_invoker = on);

create or replace function public.lender_draws()
returns table (id uuid, loan_id uuid, draw_date date, description text, amount numeric, method text)
language sql stable security definer
set search_path = public
as $$
  select d.id, d.loan_id, d.draw_date, d.description, d.amount, d.method
  from public.draws d
  join public.loans l on l.id = d.loan_id
  where l.lender_id in (select public.my_lender_ids())
    and d.description <> 'Payoff Only Draw'
  order by d.draw_date
$$;

revoke execute on function public.lender_draws() from public, anon;
grant execute on function public.lender_draws() to authenticated;

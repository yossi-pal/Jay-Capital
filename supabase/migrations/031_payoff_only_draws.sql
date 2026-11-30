-- ============================================================
-- 031  Payoff-only draws: never sent to lenders
--
-- A draw saved with description 'Payoff Only Draw' (lib/draw-kinds.ts) is
-- added to the principal on the borrower's payoff letter only. Lenders must
-- never see it, so lender_draws() no longer returns it.
--
-- Same columns, lender-only and not-pending filters and grants as the live
-- function (migrations 026 and 027). No table,
-- view or row level security policy is changed; loan_summary already leaves
-- these draws out of total_disbursed and remaining_draw.
-- ============================================================

create or replace function public.lender_draws()
returns table (id uuid, loan_id uuid, draw_date date, description text, amount numeric, method text)
language sql stable security definer
set search_path = public
as $$
  select d.id, d.loan_id, d.draw_date, d.description, d.amount, d.method
  from public.draws d
  join public.loans l on l.id = d.loan_id
  where l.lender_id in (select public.my_lender_ids())
    and l.status <> 'pending'
    and d.description <> 'Payoff Only Draw'
  order by d.draw_date
$$;

revoke execute on function public.lender_draws() from public, anon;
grant execute on function public.lender_draws() to authenticated;

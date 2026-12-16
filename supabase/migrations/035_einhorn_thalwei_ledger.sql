-- ============================================================
-- 035  The Einhorn - Thalwei ledger as it stands (10/27/2026 - 12/11/2026)
--
-- Creates the ledger (lender Einhorn Realty, short name ER; title company
-- Thalwei Abstract) and its 17 lines, in the owner's order:
--   * 7 net wires, 2 payoffs and 4 construction draws are LINKED to their
--     loans, so their amounts come from the closing statement, the lender
--     payoff statement and the draw. They were checked against the owner's
--     ledger to the cent before this was written.
--   * 4 deposit wires from the lender are typed-in lines.
-- Ending balance: -$4,409.70.
--
-- Runs once: does nothing if a ledger with this name already exists. Fails,
-- changing nothing, if any loan or draw it links to cannot be found.
-- ============================================================

do $$
declare
  v_ledger uuid;
  v_lender uuid;
  v_loan   uuid;
  v_draw   uuid;
  r        record;
begin
  if exists (select 1 from public.title_ledgers where name = 'Einhorn - Thalwei') then
    return;
  end if;

  select id into v_lender from public.lenders where short_name = 'ER';
  if v_lender is null then raise exception 'Lender Einhorn Realty (ER) not found'; end if;

  insert into public.title_ledgers (name, lender_id, title_company)
  values ('Einhorn - Thalwei', v_lender, 'Thalwei Abstract')
  returning id into v_ledger;

  -- kind, property (for linked lines), draw date and amount (draws),
  -- date and amount (typed-in lines). In the owner's order.
  for r in
    select * from (values
      (1,  'net_wire', '109 Hollywood Ave%',    null::date,         null::numeric),
      (2,  'payoff',   '207 North 5th St%',     null,               null),
      (3,  'net_wire', '890 Shadowbrook Rd%',   null,               null),
      (4,  'wire_in',  null,                    date '2026-11-12',  250000.00),
      (5,  'net_wire', '60-62 Homestead Park%', null,               null),
      (6,  'net_wire', '143-145 Hammond St%',   null,               null),
      (7,  'wire_in',  null,                    date '2026-11-19',  229896.67),
      (8,  'net_wire', '880-882 S 19th St%',    null,               null),
      (9,  'draw',     '143-145 Hammond St%',   date '2026-11-24',  16000.00),
      (10, 'wire_in',  null,                    date '2026-11-25',  339590.00),
      (11, 'payoff',   '288 Pomona Ave%',       null,               null),
      (12, 'draw',     '880-882 S 19th St%',    date '2026-12-01',  50000.00),
      (13, 'draw',     '143-145 Hammond St%',   date '2026-12-03',  19000.00),
      (14, 'wire_in',  null,                    date '2026-12-03',  85000.00),
      (15, 'net_wire', '46 Rose Ter%',          null,               null),
      (16, 'draw',     '161 S 7th St%',         date '2026-12-08',  50000.00),
      (17, 'net_wire', '149 Wisner Ave%',       null,               null)
    ) as t(pos, kind, prop, d, amt)
    order by pos
  loop
    v_loan := null; v_draw := null;
    if r.prop is not null then
      select id into v_loan from public.loans where lender_id = v_lender and property ilike r.prop;
      if v_loan is null then raise exception 'Line %: loan % not found', r.pos, r.prop; end if;
    end if;

    if r.kind = 'wire_in' then
      insert into public.title_ledger_entries (ledger_id, kind, entry_date, amount)
      values (v_ledger, 'wire_in', r.d, r.amt);
    elsif r.kind = 'net_wire' then
      if not exists (select 1 from public.closing_statements where loan_id = v_loan) then
        raise exception 'Line %: % has no closing statement', r.pos, r.prop;
      end if;
      insert into public.title_ledger_entries (ledger_id, kind, closing_loan_id)
      values (v_ledger, 'net_wire', v_loan);
    elsif r.kind = 'payoff' then
      if not exists (select 1 from public.loan_payoffs where loan_id = v_loan) then
        raise exception 'Line %: % has no recorded payoff', r.pos, r.prop;
      end if;
      insert into public.title_ledger_entries (ledger_id, kind, payoff_loan_id)
      values (v_ledger, 'payoff', v_loan);
    elsif r.kind = 'draw' then
      select id into v_draw from public.draws
        where loan_id = v_loan and draw_date = r.d and amount = r.amt;
      if v_draw is null then raise exception 'Line %: draw % on % not found', r.pos, r.amt, r.prop; end if;
      insert into public.title_ledger_entries (ledger_id, kind, draw_id)
      values (v_ledger, 'draw', v_draw);
    end if;
  end loop;
end $$;

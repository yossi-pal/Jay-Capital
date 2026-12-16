-- ============================================================
-- 033  Load the "Einhorn Ledger - Thalwei" sheet into the new Ledger
-- Applied 2026-12-09, then replaced: 034 drops what this loaded, and 035
-- loads the Einhorn - Thalwei ledger as it actually stands.
--
-- Creates the ledger "Einhorn - Thalwei" (lender: Einhorn Realty, short name
-- ER) and copies the lines of the sheet's working sections in sheet order:
-- rows 37-62, 70-84, 90-122, 135-146 and 153-161. Rows 11-32 are an earlier
-- draft of rows 37-62 and are left out, as are notes outside any total
-- (Deal Sheerer / Deal Renner, 6 Forest, 46 Rose Terrace).
--
-- The sheet restarted its count at $0 twice (before the 207 N 5th payoff and
-- before 880 S 19th). Those spots are "balance check" lines setting the
-- balance to $0, so every running balance matches the sheet.
--
-- Closings, draws and payoffs that are already in the portal are linked to
-- their portal record (matched by address, amount and date) so the page never
-- offers them again. Portal items from 11/13/2026 on are offered as new lines.
--
-- Runs once: does nothing if a ledger with this name already exists.
-- ============================================================

do $$
declare
  v_ledger uuid;
  v_lender uuid;
begin
  if exists (select 1 from public.title_ledgers where name = 'Einhorn - Thalwei') then
    return;
  end if;

  select id into v_lender from public.lenders where short_name = 'ER' limit 1;

  insert into public.title_ledgers (name, lender_id, suggest_from)
  values ('Einhorn - Thalwei', v_lender, date '2026-11-13')
  returning id into v_ledger;

  create temp table _sheet (pos int, d date, descr text, dir text, amt numeric, prop text, kind text) on commit drop;
  insert into _sheet values
  (1, null::date, 'Rest of Scotland', 'in', 445420, null, null),
  (2, '2026-05-05'::date, '39 Warwick', 'in', 636052.90, null, null),
  (3, '2026-05-08'::date, '369 S 19th', 'in', 684241.93, null, null),
  (4, '2026-06-03'::date, 'Payoff 192 Mapes', 'in', 678120, null, null),
  (5, null::date, '95 High - net wire', 'out', 581400, '95 High St%', 'closing'),
  (6, null::date, 'Payoff Warwick - JB', 'out', 500, null, null),
  (7, null::date, 'Payoff 369 S 19th - JB', 'out', 500, null, null),
  (8, null::date, 'Points 95 High - JB', 'out', 6700, '95 High St%', null),
  (9, '2026-05-27'::date, '95 High construction', 'out', 30000, '95 High St%', 'draw'),
  (10, null::date, 'Payoff Mapes - JB', 'out', 500, null, null),
  (11, null::date, 'Points S 15th - JB', 'out', 5000, '734 S 15th St%', null),
  (12, null::date, 'Points Camden St - JB', 'out', 14850, '101 Camden St%', null),
  (13, null::date, 'Camden St - net wire', 'out', 1305945, '101 Camden St%', 'closing'),
  (14, null::date, 'S 15th - net wire', 'out', 465166.67, '734 S 15th St%', 'closing'),
  (15, null::date, 'Points N 5th - JB', 'out', 7000, '207 North 5th St%', null),
  (16, null::date, 'Camden St construction', 'out', 26000, '101 Camden St%', 'draw'),
  (17, '2026-07-14'::date, 'Payoff 417 Walnut', 'in', 329960.48, null, null),
  (18, '2026-07-14'::date, 'Payoff - JB', 'out', 500, null, null),
  (19, '2026-07-17'::date, 'Points 166 Scheerer - JB', 'out', 6200, '166 Scheerer Ave%', null),
  (20, '2026-07-17'::date, 'Wire to Rise - 166 Scheerer', 'out', 14773.33, '166 Scheerer Ave%', null),
  (21, '2026-07-20'::date, 'Points 222 Renner - JB', 'out', 6200, '222 Renner Ave%', null),
  (22, null::date, '222 Renner - net wire', 'out', 518900, '222 Renner Ave%', 'closing'),
  (23, '2026-07-20'::date, 'Sent to Rise to cover 222 Renner', 'in', 216339.69, '222 Renner Ave%', null),
  (24, '2026-08-25'::date, 'Payoff Noe - 95 High', 'in', 665572.58, '95 High St%', 'payoff'),
  (25, null::date, 'Payoff Thalwei', 'in', 1491666.53, null, null),
  (26, '2026-09-22'::date, 'Payoff Teitelbaum - 734 S 15th', 'in', 488570, '734 S 15th St%', 'payoff'),
  (27, null::date, '519 S 16th', 'in', 500000, '519 S 16th St%', null),
  (28, '2026-10-21'::date, 'Roosevelt', 'in', 400000, '18 Roosevelt Ter%', null),
  (29, '2026-09-23'::date, '288 Pomona - net wire', 'out', 661113.33, '288 Pomona Ave%', 'closing'),
  (30, '2026-08-26'::date, '488 S 12th - net wire', 'out', 566658.33, '488 S 12th St%', 'closing'),
  (31, '2026-09-16'::date, '24 Huntington - net wire', 'out', 564925, '24 Huntington Ter%', 'closing'),
  (32, '2026-10-05'::date, '161 S 7th - net wire', 'out', 528096.78, '161 S 7th St%', 'closing'),
  (33, '2026-10-07'::date, '519 S 16th - net wire', 'out', 528445.16, '519 S 16th St%', 'closing'),
  (34, '2026-10-14'::date, '786 S 12th - net wire', 'out', 65791.40, '786 S 12th St%', 'closing'),
  (35, '2026-10-21'::date, '18 Roosevelt - net wire', 'out', 533159, '18 Roosevelt Ter%', 'closing'),
  (36, '2026-08-20'::date, '222 Renner construction', 'out', 35000, '222 Renner Ave%', 'draw'),
  (37, '2026-09-09'::date, '207 N 5th construction', 'out', 18000, '207 North 5th St%', 'draw'),
  (38, '2026-09-09'::date, '222 Renner construction', 'out', 25000, '222 Renner Ave%', 'draw'),
  (39, '2026-09-10'::date, '166 Scheerer construction', 'out', 25000, '166 Scheerer Ave%', 'draw'),
  (40, '2026-09-17'::date, '24 Huntington construction', 'out', 50000, '24 Huntington Ter%', 'draw'),
  (41, '2026-09-24'::date, '166 Scheerer construction', 'out', 6000, '166 Scheerer Ave%', 'draw'),
  (42, '2026-09-23'::date, '488 S 12th construction', 'out', 35000, '488 S 12th St%', 'draw'),
  (43, '2026-10-05'::date, '24 Huntington construction', 'out', 50000, '24 Huntington Ter%', 'draw'),
  (44, '2026-10-06'::date, '161 S 7th construction', 'out', 40000, '161 S 7th St%', 'draw'),
  (45, '2026-10-06'::date, '288 Pomona construction', 'out', 20000, '288 Pomona Ave%', 'draw'),
  (46, '2026-10-14'::date, '519 S 16th construction', 'out', 50000, '519 S 16th St%', 'draw'),
  (47, '2026-10-20'::date, '488 S 12th construction', 'out', 30000, '488 S 12th St%', 'draw'),
  (48, '2026-10-20'::date, '786 S 12th construction', 'out', 20000, '786 S 12th St%', 'draw'),
  (49, '2026-10-22'::date, '519 S 16th construction', 'out', 35000, '519 S 16th St%', 'draw'),
  (50, null::date, 'Balance check - the sheet started a new count at $0 here (it showed ($341,379.89) above)', 'set', 0, null, null),
  (51, null::date, 'Payoff 207 N 5th', 'in', 707024.19, '207 North 5th St%', 'payoff'),
  (52, '2026-10-27'::date, '109 Hollywood - net wire', 'out', 94784.95, '109 Hollywood Ave%', 'closing'),
  (53, '2026-11-06'::date, '890 Shadowbrook - net wire', 'out', 97888.89, '890 Shadowbrook Rd%', 'closing'),
  (54, '2026-11-12'::date, '60-62 Homestead Park - net wire', 'out', 454905, '60-62 Homestead Park%', 'closing'),
  (55, null::date, 'Balance check - the sheet started a new count at $0 here (it showed $59,445.35 above)', 'set', 0, null, null),
  (56, '2026-11-12'::date, '880 S 19th - net wire', 'out', 479896.67, '880-882 S 19th St%', 'closing'),
  (57, '2026-11-17'::date, '143-145 Hammond St - net wire', 'out', 339590, '143-145 Hammond St%', 'closing'),
  (58, '2026-11-13'::date, 'Funds sent', 'in', 250000, null, null),
  (59, '2026-11-19'::date, 'Funds sent', 'in', 229896.67, null, null),
  (60, '2026-11-25'::date, 'Funds sent', 'in', 339590, null, null);

  with matched as (
    select s.*,
      lo.id as loan_id,
      case s.kind
        when 'closing' then lo.id
        when 'payoff'  then lo.id
        when 'draw' then (
          select dd.id from public.draw_details dd
          where dd.loan_id = lo.id and dd.amount = s.amt
            and (s.d is null or abs(dd.draw_date - s.d) <= 7)
          order by case when s.d is null then 0 else abs(dd.draw_date - s.d) end, dd.draw_date
          limit 1)
      end as src_id
    from _sheet s
    left join lateral (
      select l.id from public.loans l
      where s.prop is not null and l.property ilike s.prop
        and (v_lender is null or l.lender_id = v_lender)
      order by l.closing_date limit 1
    ) lo on true
  ),
  deduped as (
    -- A portal record is linked to at most one line.
    select m.*, row_number() over (partition by m.kind, m.src_id order by m.pos) as rn from matched m
  )
  insert into public.title_ledger_entries
    (ledger_id, position, entry_date, description, direction, amount, loan_id, source, source_id)
  select v_ledger, pos, d, descr, dir, amt, loan_id,
    case when src_id is not null and rn = 1 then kind end,
    case when src_id is not null and rn = 1 then src_id end
  from deduped
  order by pos;
end $$;

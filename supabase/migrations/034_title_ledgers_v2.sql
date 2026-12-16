-- ============================================================
-- 034  Ledgers, rebuilt: money a lender holds at a title company
--
-- Replaces the first try (032/033), which was never published: drops its two
-- tables and everything in them, then builds the ledger again.
--
-- A ledger is one lender's money held at one title company (for now only
-- Einhorn - Thalwei; more can be added). Each line is one of:
--   Withdrawal: Net Wire           a closing's net wire paid from the ledger
--   Withdrawal: Construction Draw  a draw paid from the ledger
--   Deposit:    Payoff             a payoff sent to the ledger instead of the lender
--   Deposit:    Wire from Lender   money the lender wires in (typed in by hand)
--   Deposit or withdrawal: Other   anything else (typed in by hand)
--
-- Net wire, draw and payoff lines are LINKED to their loan record
-- (closing_loan_id / draw_id / payoff_loan_id), and their date and amount are
-- read from that record each time, so the ledger always matches the loan. If
-- the draw is deleted or the loan is moved back off paid off, the ledger line
-- goes with it (on delete cascade). One record can be on one ledger only.
-- Lines typed in by hand keep their own date and amount.
--
-- This is a record only: nothing here changes loans, draws, payments,
-- statements, interest or the borrower portal.
--
-- Internal only: staff and admins can read, only admins can write, and there
-- is deliberately no borrower or lender read policy. No views.
-- ============================================================

drop table if exists public.title_ledger_entries;
drop table if exists public.title_ledgers;

create table public.title_ledgers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) > 0),
  lender_id      uuid references public.lenders(id) on delete set null,
  title_company  text,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.title_ledger_entries (
  id               uuid primary key default gen_random_uuid(),
  -- Order of lines on the same date: the order they were added.
  seq              bigint generated always as identity,
  ledger_id        uuid not null references public.title_ledgers(id) on delete cascade,
  kind             text not null check (kind in ('net_wire', 'draw', 'payoff', 'wire_in', 'other_in', 'other_out')),
  closing_loan_id  uuid unique references public.loans(id) on delete cascade,
  draw_id          uuid unique references public.draws(id) on delete cascade,
  payoff_loan_id   uuid unique references public.loan_payoffs(loan_id) on delete cascade,
  -- Only for lines typed in by hand; linked lines read these from the loan.
  entry_date       date,
  amount           numeric(14,2),
  address          text,
  note             text,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (num_nonnulls(closing_loan_id, draw_id, payoff_loan_id) <= 1),
  check (closing_loan_id is null or kind = 'net_wire'),
  check (draw_id is null or kind = 'draw'),
  check (payoff_loan_id is null or kind = 'payoff'),
  -- A line typed in by hand needs its own date and a positive amount.
  check (num_nonnulls(closing_loan_id, draw_id, payoff_loan_id) = 1
         or (entry_date is not null and amount > 0))
);

create index title_ledger_entries_ledger_idx on public.title_ledger_entries (ledger_id);

alter table public.title_ledgers enable row level security;
alter table public.title_ledger_entries enable row level security;
revoke all on public.title_ledgers from anon;
revoke all on public.title_ledger_entries from anon;

create policy title_ledgers_read on public.title_ledgers
  for select using (public.is_staff_or_admin());
create policy title_ledgers_write on public.title_ledgers
  for all using (public.is_admin()) with check (public.is_admin());

create policy title_ledger_entries_read on public.title_ledger_entries
  for select using (public.is_staff_or_admin());
create policy title_ledger_entries_write on public.title_ledger_entries
  for all using (public.is_admin()) with check (public.is_admin());

create trigger title_ledgers_touch before update on public.title_ledgers
  for each row execute function public.touch_updated_at();
create trigger title_ledger_entries_touch before update on public.title_ledger_entries
  for each row execute function public.touch_updated_at();

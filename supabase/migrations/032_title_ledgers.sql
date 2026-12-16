-- ============================================================
-- 032  Ledgers (money held at title for a lender)
-- Applied 2026-12-09, then replaced: 034 drops these tables and builds the
-- ledger again, linked to draws, payoffs and closing net wires.
--
-- A running register like the "Einhorn Ledger - Thalwei" sheet: money that
-- comes in to the title company (payoffs, funds the lender sends) and money
-- that goes out (net wires at closing, construction draws, points), with a
-- running balance of what title is holding.
--
-- There can be several ledgers, each optionally tied to one lender. The page
-- offers that lender's closings, draws and payoffs as lines to add; a line
-- added from the portal remembers what it came from (source + source_id) so
-- it is never offered twice. "Skip" stores the same marker with ignored = on.
--
-- This is a record only. Nothing here touches loans, draws, payments,
-- statements, interest or the borrower portal.
--
-- Internal only: staff and admins can read, only admins can write, and there
-- is deliberately no borrower or lender read policy. No views.
-- ============================================================

create table if not exists public.title_ledgers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) > 0),
  lender_id     uuid references public.lenders(id) on delete set null,
  -- Portal closings, draws and payoffs dated on or after this are offered as
  -- lines to add. Empty = offer nothing from the portal.
  suggest_from  date,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.title_ledger_entries (
  id           uuid primary key default gen_random_uuid(),
  ledger_id    uuid not null references public.title_ledgers(id) on delete cascade,
  -- Lines are shown, and the balance is run, in this order.
  position     integer not null,
  entry_date   date,
  description  text not null check (length(trim(description)) > 0),
  -- in = money arrives at title, out = money leaves title,
  -- set = a balance check: the balance after this line is `amount`.
  direction    text not null check (direction in ('in', 'out', 'set')),
  amount       numeric(14,2) not null default 0,
  note         text,
  loan_id      uuid references public.loans(id) on delete set null,
  -- Where a line offered from the portal came from.
  source       text check (source in ('closing', 'draw', 'payoff')),
  source_id    uuid,
  -- A portal item the user chose to skip: kept only so it is not offered again.
  ignored      boolean not null default false,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ignored or direction = 'set' or amount > 0),
  check ((source is null) = (source_id is null))
);

create index if not exists title_ledger_entries_ledger_idx
  on public.title_ledger_entries (ledger_id, position);
create unique index if not exists title_ledger_entries_source_uniq
  on public.title_ledger_entries (ledger_id, source, source_id) where source is not null;

alter table public.title_ledgers enable row level security;
alter table public.title_ledger_entries enable row level security;
revoke all on public.title_ledgers from anon;
revoke all on public.title_ledger_entries from anon;

drop policy if exists title_ledgers_read on public.title_ledgers;
create policy title_ledgers_read on public.title_ledgers
  for select using (public.is_staff_or_admin());
drop policy if exists title_ledgers_write on public.title_ledgers;
create policy title_ledgers_write on public.title_ledgers
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists title_ledger_entries_read on public.title_ledger_entries;
create policy title_ledger_entries_read on public.title_ledger_entries
  for select using (public.is_staff_or_admin());
drop policy if exists title_ledger_entries_write on public.title_ledger_entries;
create policy title_ledger_entries_write on public.title_ledger_entries
  for all using (public.is_admin()) with check (public.is_admin());

drop trigger if exists title_ledgers_touch on public.title_ledgers;
create trigger title_ledgers_touch before update on public.title_ledgers
  for each row execute function public.touch_updated_at();
drop trigger if exists title_ledger_entries_touch on public.title_ledger_entries;
create trigger title_ledger_entries_touch before update on public.title_ledger_entries
  for each row execute function public.touch_updated_at();

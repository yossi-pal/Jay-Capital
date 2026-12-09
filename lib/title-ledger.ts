/**
 * Ledger: money held at title for a lender (the "Einhorn Ledger - Thalwei"
 * sheet, on the site). Pure helpers shared by the page and the actions.
 *
 * This is a record only. It is separate from lib/ledger.ts (loan balances and
 * interest) and never feeds statements, payoffs or the borrower portal.
 *
 * Money math is done in whole cents so a long ledger never drifts.
 */
import { shortAddress } from '@/lib/format';
import { isPayoffOnly } from '@/lib/draw-kinds';

export type Direction = 'in' | 'out' | 'set';
export type Source = 'closing' | 'draw' | 'payoff';

export interface LedgerRow {
  id: string;
  position: number;
  entry_date: string | null;
  description: string;
  direction: Direction;
  amount: number | string;
  note: string | null;
  loan_id: string | null;
  source: Source | null;
  source_id: string | null;
  ignored: boolean;
}

export interface BalancedRow extends LedgerRow {
  /** What title holds after this line, in dollars. */
  balance: number;
  /** For a balance check: how far the balance moved to match it. */
  adjustment: number;
}

const toCents = (v: number | string | null | undefined) => Math.round(Number(v || 0) * 100);

/** Runs the balance down the ledger in its own order (position). */
export function runBalances(rows: LedgerRow[]) {
  let bal = 0, totIn = 0, totOut = 0;
  const out: BalancedRow[] = [];
  for (const r of [...rows].filter(r => !r.ignored).sort((a, b) => a.position - b.position)) {
    const c = toCents(r.amount);
    let adj = 0;
    if (r.direction === 'in') { bal += c; totIn += c; }
    else if (r.direction === 'out') { bal -= c; totOut += c; }
    else { adj = c - bal; bal = c; }
    out.push({ ...r, balance: bal / 100, adjustment: adj / 100 });
  }
  return { rows: out, totalIn: totIn / 100, totalOut: totOut / 100, balance: bal / 100 };
}

export interface PortalLoan {
  id: string; property: string; status: string; closing_date: string | null;
  acquisition: number | string | null; paid_off_date: string | null;
}
export interface PortalDraw {
  id: string; loan_id: string; draw_date: string; description: string | null;
  amount: number | string; method: string | null;
}
export interface PortalPayoff { loan_id: string; payoff_date: string; amount_received: number | string | null }

export interface Suggestion {
  key: string;
  source: Source;
  sourceId: string;
  loanId: string;
  date: string;
  direction: 'in' | 'out';
  /** Blank when the portal does not know the amount. */
  amount: number | null;
  description: string;
  property: string;
  kind: string;
  hint: string;
}

/**
 * Closings, draws and payoffs on the ledger's lender's loans, dated from
 * `from` through `today`, that the ledger has neither added nor skipped.
 */
export function portalSuggestions(opts: {
  loans: PortalLoan[]; draws: PortalDraw[]; payoffs: PortalPayoff[];
  taken: Set<string>; from: string | null; today: string;
}): Suggestion[] {
  const { loans, draws, payoffs, taken, from, today } = opts;
  if (!from) return [];
  const inRange = (d: string | null | undefined): d is string => !!d && d >= from && d <= today;
  const byId = new Map(loans.map(l => [l.id, l]));
  const out: Suggestion[] = [];
  const add = (s: Omit<Suggestion, 'key'>) => {
    const key = `${s.source}:${s.sourceId}`;
    if (!taken.has(key)) out.push({ ...s, key });
  };

  for (const l of loans) {
    if (l.status === 'pending' || !inRange(l.closing_date)) continue;
    const short = shortAddress(l.property);
    add({
      source: 'closing', sourceId: l.id, loanId: l.id, date: l.closing_date, direction: 'out',
      amount: l.acquisition != null ? Number(l.acquisition) : null,
      description: `${short} - net wire`, property: short, kind: 'Closing',
      hint: 'The portal knows the gross advance at closing. Change it to the net wire title sent.',
    });
  }
  for (const d of draws) {
    const l = byId.get(d.loan_id);
    if (!l || !inRange(d.draw_date)) continue;
    const short = shortAddress(l.property);
    const payoffOnly = isPayoffOnly(d);
    add({
      source: 'draw', sourceId: d.id, loanId: l.id, date: d.draw_date, direction: 'out',
      amount: Number(d.amount),
      description: `${short} ${payoffOnly ? 'payoff-only draw' : 'construction'}`, property: short,
      kind: payoffOnly ? 'Payoff-only draw' : 'Construction draw',
      hint: d.method ? `Sent by: ${d.method}` : '',
    });
  }
  const payoffByLoan = new Map(payoffs.map(p => [p.loan_id, p]));
  for (const l of loans) {
    if (l.status !== 'paid_off') continue;
    const p = payoffByLoan.get(l.id);
    const date = p?.payoff_date || l.paid_off_date;
    if (!inRange(date)) continue;
    const short = shortAddress(l.property);
    const amt = p?.amount_received != null ? Number(p.amount_received) : null;
    add({
      source: 'payoff', sourceId: l.id, loanId: l.id, date, direction: 'in', amount: amt,
      description: `Payoff ${short}`, property: short, kind: 'Payoff',
      hint: amt == null ? 'No amount received is recorded on the loan yet. Enter what title received.' : 'Amount received, from the loan’s payoff.',
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description));
}

/** Today in New York as YYYY-MM-DD. */
export function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

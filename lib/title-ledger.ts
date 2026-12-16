/**
 * Ledgers: a lender's money held at a title company (e.g. Einhorn - Thalwei).
 * Pure helpers shared by the Ledger page and the loan page.
 *
 * A record only, separate from lib/ledger.ts (loan balances and interest);
 * it never feeds statements, payoffs or the borrower portal.
 *
 * Net wire, draw and payoff lines are linked to their loan record and take
 * their date and amount from it, so the ledger always matches the loan.
 * Money math is done in whole cents.
 */
import { shortAddress } from '@/lib/format';
import { closingFigures, type ClosingInput } from '@/lib/closing-statement';

export type LedgerKind = 'net_wire' | 'draw' | 'payoff' | 'wire_in' | 'other_in' | 'other_out';

/** What the line is; whether it is a deposit or a withdrawal shows by its column. */
export const KIND_LABEL: Record<LedgerKind, string> = {
  net_wire: 'Net Wire',
  draw: 'Construction Draw',
  payoff: 'Payoff',
  wire_in: 'Wire from Lender',
  other_in: 'Other',
  other_out: 'Other',
};

/** The choices when typing a line in by hand. */
export const MANUAL_LABEL: Record<string, string> = {
  wire_in: 'Wire from lender (deposit)',
  other_in: 'Other deposit',
  other_out: 'Other withdrawal',
};

/** Kinds that take money out of the ledger. */
export const isWithdrawal = (k: LedgerKind) => k === 'net_wire' || k === 'draw' || k === 'other_out';

/** Kinds a person types in on the Ledger page (the others come from loans). */
export const MANUAL_KINDS: LedgerKind[] = ['wire_in', 'other_in', 'other_out'];

export interface LedgerOption { id: string; name: string }

export interface EntryRow {
  id: string;
  seq: number;
  kind: LedgerKind;
  closing_loan_id: string | null;
  draw_id: string | null;
  payoff_loan_id: string | null;
  entry_date: string | null;
  amount: number | string | null;
  address: string | null;
  note: string | null;
}

/** What linked lines are read from. */
export interface LinkSources {
  /** By loan id: the loan's fields plus its closing statement's. */
  closings: Map<string, ClosingInput & { property: string }>;
  /** By draw id. */
  draws: Map<string, { loan_id: string; draw_date: string; amount: number | string }>;
  /** By loan id. */
  payoffs: Map<string, { payoff_date: string; total: number | null }>;
  /** Loan id -> property, for draw lines. */
  properties: Map<string, string>;
}

export interface LedgerLine {
  id: string;
  kind: LedgerKind;
  date: string | null;
  address: string;
  /** Signed: deposits positive, withdrawals negative. Null if the loan has no figure yet. */
  amount: number | null;
  balance: number;
  note: string | null;
  /** The loan a linked line comes from. */
  loanId: string | null;
  linked: boolean;
  problem: string | null;
}

const toCents = (v: number | string | null | undefined) => Math.round(Number(v || 0) * 100);

/** Each line with its date, address and amount, in date order, with the running balance. */
export function buildLedger(rows: EntryRow[], src: LinkSources) {
  const lines = rows.map(r => {
    let date = r.entry_date, address = r.address ?? '', cents: number | null = r.amount == null ? null : toCents(r.amount);
    let loanId: string | null = null, problem: string | null = null;
    if (r.closing_loan_id) {
      loanId = r.closing_loan_id;
      const c = src.closings.get(loanId);
      if (c) {
        date = c.closing_date; address = shortAddress(c.property);
        cents = toCents(closingFigures(c).netWire);
      } else { cents = null; problem = 'This loan has no closing statement yet, so there is no net wire.'; }
    } else if (r.draw_id) {
      const d = src.draws.get(r.draw_id);
      if (d) {
        loanId = d.loan_id; date = d.draw_date; cents = toCents(d.amount);
        address = shortAddress(src.properties.get(d.loan_id));
      } else { cents = null; problem = 'The draw could not be found.'; }
    } else if (r.payoff_loan_id) {
      loanId = r.payoff_loan_id;
      const p = src.payoffs.get(loanId);
      address = shortAddress(src.properties.get(loanId));
      if (p && p.total != null) { date = p.payoff_date; cents = toCents(p.total); }
      else { date = p?.payoff_date ?? null; cents = null; problem = 'No lender payoff total is recorded for this loan.'; }
    }
    if (cents != null && isWithdrawal(r.kind)) cents = -cents;
    return { r, date, address, cents, loanId, problem };
  });

  lines.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.r.seq - b.r.seq);

  let bal = 0, dep = 0, wd = 0;
  const out: LedgerLine[] = lines.map(l => {
    if (l.cents != null) { bal += l.cents; if (l.cents >= 0) dep += l.cents; else wd -= l.cents; }
    return {
      id: l.r.id, kind: l.r.kind, date: l.date, address: l.address,
      amount: l.cents == null ? null : l.cents / 100, balance: bal / 100, note: l.r.note,
      loanId: l.loanId, linked: !!(l.r.closing_loan_id || l.r.draw_id || l.r.payoff_loan_id), problem: l.problem,
    };
  });
  return { lines: out, balance: bal / 100, deposits: dep / 100, withdrawals: wd / 100 };
}

/** -$94,784.95 / $707,024.19, the way the owner's ledger shows amounts. */
export function signedDollars(n: number): string {
  const c = Math.round(n * 100) / 100;
  const s = Math.abs(c).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (c < 0 ? '-$' : '$') + s;
}

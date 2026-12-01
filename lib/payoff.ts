/**
 * Payoff letter math. Pure, so the screen, the PDF and the server agree.
 *
 * Total payoff = outstanding principal (everything disbursed through the
 *                through date: acquisition + construction draws)
 *              + payoff-only draws through the through date (lib/draw-kinds.ts):
 *                principal on the letter, no draw fee, and interest from each
 *                draw's own date (statements never bill it), included in the
 *                letter's interest line
 *              + interest from the day after interest was last paid up to
 *                the through date
 *              + the fees the admin sets (a fee of 0 is left off the letter)
 *
 * Interest follows the monthly statements exactly (lib/interest.ts): each
 * month accrues at rate / 12, spread over that month's days. A draw accrues
 * from its own date, and the acquisition's closing-month interest was
 * prepaid at closing, so it is never charged again. A full month therefore
 * comes to exactly what the statement for that month charged, and a part
 * month is prorated by days.
 *
 * An interest reserve collected at closing counts like a payment applied to
 * the months it covers (see lib/ledger.ts): a reserve month whose leftover
 * draw interest is paid counts as paid, interest starts after the reserve,
 * and any reserve for months inside or after the interest window comes off
 * the payoff as its own line -- reserve money the lender is still holding.
 */

import {
  billedForPeriod, chargeForPeriod, defaultForPeriod, periodEndOf, reservePeriods, reserveSchedule,
  type PaymentRow, type AllocationRow, type LedgerLoan,
} from '@/lib/ledger';
import { DRAW_DESCRIPTION, cents, type Draw } from '@/lib/interest';
import { firstOfMonth, fmtDate, money, monthName } from '@/lib/format';
import { isPayoffOnly } from '@/lib/draw-kinds';

/** Where payoff funds go unless a letter says otherwise. */
export const STANDARD_WIRE = [
  'Thalwei Abstract',
  '24 Parker St, Suite 202',
  'Spring Valley, NY 10977',
  'Account # 823195398',
  'Chase, ABA # 021000021',
].join('\n');

export interface PayoffLoan {
  loan_amount: number | string;
  acquisition: number | string;
  annual_rate: number | string;   // 0.12 = 12%
  closing_date: string;           // YYYY-MM-DD
  interest_reserve_months?: number | string | null;
  interest_reserve_total?: number | string | null;
  default_interest?: boolean | null;
}

export interface PayoffInput {
  through_date: string;           // YYYY-MM-DD
  interest_from?: string | null;  // null = follow the last payment
  demand_prep_fee?: number | string;
  wiring_fee?: number | string;
  discharge_fee?: number | string;
  draw_fee?: number | string;     // per draw
  late_fee?: number | string;
  prepayment_pct?: number | string;
}

export interface PayoffLine { label: string; amount: number }

const parse = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const dim = (s: string) => { const d = parse(s); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };

function engineLoan(loan: PayoffLoan): LedgerLoan {
  return {
    loan_amount: Number(loan.loan_amount) || 0, acquisition: Number(loan.acquisition) || 0,
    annual_rate: Number(loan.annual_rate) || 0, closing_date: loan.closing_date,
    interest_reserve_months: Number(loan.interest_reserve_months) || 0,
    interest_reserve_total: Number(loan.interest_reserve_total) || 0,
    default_interest: loan.default_interest === true,
  };
}

/** Per month: interest paid by the borrower's applied payments plus the interest reserve. */
function coveredByMonth(loan: PayoffLoan, draws: Draw[], allocations: AllocationRow[]): Map<string, number> {
  const eng = engineLoan(loan);
  const covered = new Map<string, number>();
  for (const a of allocations) {
    const k = firstOfMonth(a.period_month);
    covered.set(k, (covered.get(k) ?? 0) + Number(a.amount));
  }
  for (const [p, used] of Array.from(reserveSchedule(eng, draws))) {
    covered.set(p, (covered.get(p) ?? 0) + used);
  }
  return covered;
}

/**
 * The day interest starts by default: the day after the LATEST month whose
 * interest has been paid in full. An earlier month can still be open -- the
 * closing-month stub is billed a month late, so a borrower who has paid June
 * may still owe May's few days -- and that is collected separately as unpaid
 * interest rather than holding the start date back. A month with nothing
 * charged counts as settled.
 */
export function autoInterestFrom(
  loan: PayoffLoan, draws: Draw[], allocations: AllocationRow[], throughDate: string,
): { from: string; paidThrough: string | null } {
  const eng = engineLoan(loan);
  const paid = coveredByMonth(loan, draws, allocations);
  const lastMonth = firstOfMonth(throughDate);
  // A reserve month counts as settled here too, even when draw interest above
  // the reserve is still owed: that leftover is listed as unpaid interest, so
  // the letter doesn't read as if nothing had been paid since closing.
  const reserved = new Set(reservePeriods(eng));
  let paidThrough: string | null = null;
  for (let p = firstOfMonth(loan.closing_date), i = 0; p <= lastMonth && i < 600; p = firstOfMonth(p, 1), i++) {
    const charge = chargeForPeriod(eng, draws, p);
    const reserveDone = reserved.has(p) && periodEndOf(p) <= throughDate.slice(0, 10);
    if (reserveDone || (paid.get(p) ?? 0) + 0.005 >= charge) paidThrough = periodEndOf(p);
  }
  return { from: paidThrough ? addDays(paidThrough, 1) : loan.closing_date, paidThrough };
}

/** Interest on everything disbursed, from `from` through `through`, both days included. */
export function interestBetween(loan: PayoffLoan, draws: Draw[], from: string, through: string): number {
  if (from > through) return 0;
  const rate = Number(loan.annual_rate) || 0;
  const closingMonth = firstOfMonth(loan.closing_date);
  const money = [
    { date: loan.closing_date.slice(0, 10), amount: Number(loan.acquisition) || 0, acquisition: true },
    ...draws.filter(d => d.description === DRAW_DESCRIPTION)
      .map(d => ({ date: d.draw_date.slice(0, 10), amount: Number(d.amount) || 0, acquisition: false })),
  ];
  // Rounded to the cent the same way the statements are: money outstanding
  // for the whole month is one base-balance line, and each part-month amount
  // is its own line. A full month therefore matches its statement exactly.
  let total = 0;
  for (let m = firstOfMonth(from), i = 0; m <= firstOfMonth(through) && i < 600; m = firstOfMonth(m, 1), i++) {
    const winStart = from > m ? from : m;
    const end = periodEndOf(m);
    const winEnd = through < end ? through : end;
    const days = dim(m);
    let fullMonthBase = 0;
    for (const x of money) {
      if (x.date > winEnd) continue;
      if (x.acquisition && m === closingMonth) continue;   // prepaid at closing
      const start = x.date > winStart ? x.date : winStart;
      if (x.date < m && winStart === m && winEnd === end) { fullMonthBase += x.amount; continue; }
      const n = (parse(winEnd).getTime() - parse(start).getTime()) / 86_400_000 + 1;
      total = cents(total + cents(x.amount * (rate / 12) / days * Math.round(n)));
    }
    if (fullMonthBase) total = cents(total + cents(fullMonthBase * (rate / 12)));
  }
  return total;
}

/**
 * Interest on payoff-only draws, from each draw's own date through `through`,
 * both days included. Statements never bill these draws, so the payoff letter
 * charges all of it, whatever date the regular interest starts from. Same
 * month-by-month method and cent rounding as interestBetween(): a full month
 * is rate / 12, a part month is prorated by that month's days.
 */
export function payoffOnlyInterest(loan: PayoffLoan, draws: Draw[], through: string): number {
  const rate = Number(loan.annual_rate) || 0;
  let total = 0;
  for (const d of draws) {
    if (!isPayoffOnly(d)) continue;
    const from = d.draw_date.slice(0, 10);
    const amount = Number(d.amount) || 0;
    if (from > through || !amount) continue;
    for (let m = firstOfMonth(from), i = 0; m <= firstOfMonth(through) && i < 600; m = firstOfMonth(m, 1), i++) {
      const winStart = from > m ? from : m;
      const end = periodEndOf(m);
      const winEnd = through < end ? through : end;
      if (winStart === m && winEnd === end) { total = cents(total + cents(amount * (rate / 12))); continue; }
      const n = Math.round((parse(winEnd).getTime() - parse(winStart).getTime()) / 86_400_000) + 1;
      total = cents(total + cents(amount * (rate / 12) / dim(m) * n));
    }
  }
  return total;
}

export function payoffFigures(
  loan: PayoffLoan, draws: Draw[], payments: PaymentRow[], allocations: AllocationRow[], p: PayoffInput,
) {
  const through = p.through_date.slice(0, 10);
  const rate = Number(loan.annual_rate) || 0;
  const construction = draws.filter(d => d.description === DRAW_DESCRIPTION && d.draw_date.slice(0, 10) <= through);
  const interestBearing = cents(construction.reduce((s, d) => s + Number(d.amount), Number(loan.acquisition) || 0));
  // Payoff-only draws are owed back as principal but never accrue interest.
  const payoffOnly = cents(draws.filter(d => isPayoffOnly(d) && d.draw_date.slice(0, 10) <= through)
    .reduce((s, d) => s + Number(d.amount), 0));
  const principal = cents(interestBearing + payoffOnly);

  const auto = autoInterestFrom(loan, draws, allocations, through);
  const from = (p.interest_from || auto.from).slice(0, 10);
  // Payoff-only draws' interest (from each draw's own date) is folded into
  // the one interest line, so it can reach back before `from`.
  const payoffOnlyInt = payoffOnlyInterest(loan, draws, through);
  const grossInterest = cents((from > through ? 0 : interestBetween(loan, draws, from, through)) + payoffOnlyInt);
  // Payments already applied to months inside the interest window (a part
  // payment on a month) come off, so nothing is charged twice.
  const fromMonth = firstOfMonth(from), throughMonth = firstOfMonth(through);
  // Capped at each month's interest: anything applied beyond it paid that
  // month's default interest, not the interest in this window.
  const appliedByMonth = new Map<string, number>();
  for (const a of allocations) {
    const k = firstOfMonth(a.period_month);
    appliedByMonth.set(k, (appliedByMonth.get(k) ?? 0) + Number(a.amount));
  }
  const alreadyPaid = from > through ? 0 : cents(Array.from(appliedByMonth.entries())
    .filter(([k]) => k >= fromMonth && k <= throughMonth)
    .reduce((s, [k, v]) => s + Math.min(v, chargeForPeriod(engineLoan(loan), draws, k)), 0));
  // Interest reserve the lender still holds: everything collected less what
  // months before the interest window used. Unused reserve rolls forward
  // (lib/ledger.ts), so all of it is credited here.
  const eng = engineLoan(loan);
  const reserveTotal = reservePeriods(eng).length ? cents(Number(eng.interest_reserve_total) || 0) : 0;
  const reserveUsedBefore = Array.from(reserveSchedule(eng, draws))
    .filter(([p]) => p < fromMonth)
    .reduce((s, [, used]) => s + used, 0);
  const reserveCredit = cents(Math.max(0, reserveTotal - reserveUsedBefore));
  // Months before the interest window that are still not paid in full.
  const paidByMonth = coveredByMonth(loan, draws, allocations);
  const openEarlier: { month: string; balance: number }[] = [];
  for (let m = firstOfMonth(loan.closing_date), i = 0; m < fromMonth && i < 600; m = firstOfMonth(m, 1), i++) {
    const balance = cents(chargeForPeriod(engineLoan(loan), draws, m) - (paidByMonth.get(m) ?? 0));
    if (balance > 0.005) openEarlier.push({ month: m, balance });
  }
  const unpaidEarlier = cents(openEarlier.reduce((s, x) => s + x.balance, 0));
  // Default interest (lib/ledger.ts) not yet paid, through the through date.
  // A payment applied to a month pays its interest first, then its default.
  const openDefault: { month: string; balance: number }[] = [];
  for (let m = firstOfMonth(loan.closing_date), i = 0; m <= throughMonth && i < 600; m = firstOfMonth(m, 1), i++) {
    const dflt = defaultForPeriod(eng, draws, payments, allocations, m, through);
    if (dflt <= 0.005) continue;
    const towardDefault = Math.max(0, (appliedByMonth.get(m) ?? 0) - billedForPeriod(eng, draws, m));
    const balance = cents(dflt - towardDefault);
    if (balance > 0.005) openDefault.push({ month: m, balance });
  }
  const unpaidDefault = cents(openDefault.reduce((s, x) => s + x.balance, 0));
  const paidTotal = payments.reduce((s, x) => s + Number(x.amount), 0);
  const appliedTotal = allocations.reduce((s, a) => s + Number(a.amount), 0);
  const unapplied = cents(Math.max(0, paidTotal - appliedTotal));

  const drawFee = cents(Number(p.draw_fee) || 0);
  const prepaymentPct = Number(p.prepayment_pct) || 0;
  const fees = {
    demandPrep: cents(Number(p.demand_prep_fee) || 0),
    wiring: cents(Number(p.wiring_fee) || 0),
    discharge: cents(Number(p.discharge_fee) || 0),
    drawFeeTotal: cents(drawFee * construction.length),
    late: cents(Number(p.late_fee) || 0),
    prepayment: cents(principal * prepaymentPct / 100),
  };

  const lines: PayoffLine[] = [{ label: 'Outstanding Principal Balance', amount: principal }];
  if (from <= through) lines.push({ label: `Interest from ${fmtDate(from)} through ${fmtDate(through)}`, amount: grossInterest });
  else if (grossInterest > 0) lines.push({ label: `Interest through ${fmtDate(through)}`, amount: grossInterest });
  if (alreadyPaid > 0) lines.push({ label: 'Less: Interest Already Paid', amount: -alreadyPaid });
  if (reserveCredit > 0) lines.push({ label: 'Less: Interest Reserve (prepaid at closing)', amount: -reserveCredit });
  if (unpaidEarlier > 0) {
    lines.push({ label: `Unpaid Interest (${openEarlier.map(x => monthName(x.month)).join(', ')})`, amount: unpaidEarlier });
  }
  if (unpaidDefault > 0) {
    lines.push({ label: `Unpaid Default Interest (${openDefault.map(x => monthName(x.month)).join(', ')})`, amount: unpaidDefault });
  }
  if (fees.demandPrep) lines.push({ label: 'Demand Prep Fee', amount: fees.demandPrep });
  if (fees.wiring) lines.push({ label: 'Wiring & Processing Fee', amount: fees.wiring });
  if (fees.discharge) lines.push({ label: 'Discharge Fee', amount: fees.discharge });
  if (fees.drawFeeTotal) {
    lines.push({ label: `Draw Fee (${construction.length} draw${construction.length === 1 ? '' : 's'} × ${money(drawFee)})`, amount: fees.drawFeeTotal });
  }
  if (fees.late) lines.push({ label: 'Late Fee', amount: fees.late });
  if (fees.prepayment) lines.push({ label: `Prepayment Penalty (${prepaymentPct}% of principal)`, amount: fees.prepayment });
  const total = cents(lines.reduce((s, l) => s + l.amount, 0));

  // After the through date interest keeps running on the whole principal
  // (payoff-only draws included), at the next month's daily rate.
  const dayAfter = addDays(through, 1);
  const perDiem = cents(principal * (rate / 12) / dim(dayAfter));

  return {
    through, from, autoFrom: auto.from, paidThrough: addDays(from, -1),
    principal, payoffOnly, payoffOnlyInterest: payoffOnlyInt, drawCount: construction.length, grossInterest, alreadyPaid, reserveCredit, unpaidEarlier, unpaidDefault, unapplied,
    fees, drawFee, prepaymentPct, lines, total, perDiem, validUntil: dayAfter,
  };
}

export type PayoffFigures = ReturnType<typeof payoffFigures>;

/** "December 1, 2026", for the letter's own wording. */
export function longDate(s: string): string {
  return parse(s).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

/** Last day of the month a date falls in, the usual payoff through date. */
export function monthEnd(s: string): string {
  return periodEndOf(firstOfMonth(s));
}

/** What the borrower was quoted: the saved payoff letter's locked total, through date and per diem. */
export interface PayoffQuote { total: number; through: string; perDiem: number }

export interface LenderPayoffInput {
  payoff_date: string;            // YYYY-MM-DD, the day the funds arrived
  amount_received: number | string;
  late_fee?: number | string;
  discharge_fee?: number | string;
}

/** The lender's discharge fee, unless changed. */
export const STANDARD_DISCHARGE_FEE = 250;

/**
 * The Lender Payoff Statement once a loan is paid off: principal, interest
 * up to the actual payoff date, and the late and discharge fees -- nothing
 * else the borrower was charged, and no payoff-only draws. Alongside it, for our side only, the amount
 * received against what the borrower owed that day: the payoff letter's
 * total plus its per diem for every day past the letter's through date.
 */
export function lenderPayoffFigures(
  loan: PayoffLoan, draws: Draw[], payments: PaymentRow[], allocations: AllocationRow[],
  p: LenderPayoffInput, quote: PayoffQuote | null,
) {
  const payoffDate = p.payoff_date.slice(0, 10);
  // Payoff-only draws are left off the lender's statement: they were never
  // the lender's money. (They still count in what the borrower owed, below.)
  const base = payoffFigures(loan, draws.filter(d => !isPayoffOnly(d)), payments, allocations, { through_date: payoffDate });
  const lateFee = cents(Number(p.late_fee) || 0);
  const dischargeFee = cents(Number(p.discharge_fee) || 0);
  const lines: PayoffLine[] = [...base.lines];
  if (lateFee) lines.push({ label: 'Late Fee', amount: lateFee });
  if (dischargeFee) lines.push({ label: 'Discharge Fee', amount: dischargeFee });
  const total = cents(lines.reduce((s, l) => s + l.amount, 0));

  const received = cents(Number(p.amount_received) || 0);
  const extraDays = quote ? Math.max(0, Math.round((parse(payoffDate).getTime() - parse(quote.through).getTime()) / 86_400_000)) : 0;
  const expected = quote ? cents(quote.total + quote.perDiem * extraDays) : null;

  return {
    payoffDate, principal: base.principal, paidThrough: base.paidThrough,
    lines, total, lateFee, dischargeFee,
    received, expected, extraDays, quoteThrough: quote?.through ?? null, quotePerDiem: quote?.perDiem ?? null,
    difference: expected === null ? null : cents(received - expected),
  };
}

export type LenderPayoffFigures = ReturnType<typeof lenderPayoffFigures>;

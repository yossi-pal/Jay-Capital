/**
 * The kinds of draw a loan can have, told apart by the draw's description.
 *
 * - Construction Draw: the normal draw. On statements, billed interest
 *   monthly, and part of the payoff (DRAW_DESCRIPTION in lib/interest.ts).
 * - Payoff Only Draw: added to the principal on the payoff letter only, with
 *   no interest and no per-draw fee. It never appears on monthly statements,
 *   on the borrower portal or anywhere a lender sees, but it does reduce the
 *   loan's remaining draw (migration 031).
 */
export const PAYOFF_ONLY_DESCRIPTION = 'Payoff Only Draw';

export const isPayoffOnly = (d: { description?: string | null }) => d.description === PAYOFF_ONLY_DESCRIPTION;

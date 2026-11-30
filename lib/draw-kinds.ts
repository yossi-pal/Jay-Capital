/**
 * The kinds of draw a loan can have, told apart by the draw's description.
 *
 * - Construction Draw: the normal draw. On statements, billed interest
 *   monthly, and part of the payoff (DRAW_DESCRIPTION in lib/interest.ts).
 * - Payoff Only Draw: added to the principal on the payoff letter only, with
 *   no interest and no per-draw fee (the prepayment penalty does include it).
 *   It never appears on monthly statements, the borrower portal, the Lender
 *   Payoff Statement or anywhere a lender sees, and it does not reduce the
 *   loan's remaining draw.
 */
export const PAYOFF_ONLY_DESCRIPTION = 'Payoff Only Draw';

export const isPayoffOnly = (d: { description?: string | null }) => d.description === PAYOFF_ONLY_DESCRIPTION;

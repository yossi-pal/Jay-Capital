/**
 * Put a loan's draw, payoff or net wire on a ledger, or take it off.
 * Called from the loan actions (lib/actions.ts, lib/draw-request-actions.ts)
 * after the draw, payoff or closing statement itself is saved.
 *
 * The ledger line holds only the link; its date and amount are read from the
 * loan record (lib/title-ledger.ts), so editing the draw or payoff later
 * updates the ledger by itself.
 */

type Link =
  | { kind: 'draw'; drawId: string }
  | { kind: 'payoff' }
  | { kind: 'net_wire' };

const COLUMN = { draw: 'draw_id', payoff: 'payoff_loan_id', net_wire: 'closing_loan_id' } as const;

/** The ledgers a loan's money can go through: those of the loan's lender. */
export async function ledgersForLoan(supabase: any, loanId: string): Promise<{ id: string; name: string }[]> {
  const { data: loan } = await supabase.from('loans').select('lender_id').eq('id', loanId).maybeSingle();
  if (!loan?.lender_id) return [];
  const { data } = await supabase.from('title_ledgers').select('id, name').eq('lender_id', loan.lender_id).order('created_at');
  return data ?? [];
}

/**
 * ledgerId: the ledger to put it on, or '' / null for "not through a ledger".
 * undefined leaves the ledger as it is (a caller that did not offer the choice).
 */
export async function setLedgerLink(supabase: any, loanId: string, link: Link, ledgerId: string | null | undefined) {
  if (ledgerId === undefined) return;
  const col = COLUMN[link.kind];
  const key = link.kind === 'draw' ? link.drawId : loanId;

  if (!ledgerId) {
    const { error } = await supabase.from('title_ledger_entries').delete().eq(col, key);
    if (error) throw new Error(`Saved, but it could not be taken off the ledger: ${error.message}`);
    return;
  }

  const allowed = await ledgersForLoan(supabase, loanId);
  if (!allowed.some(l => l.id === ledgerId)) {
    throw new Error('Saved, but that ledger is not one of this loan\u2019s lender\u2019s ledgers, so it was not added to it.');
  }
  // Already there: just move it to the chosen ledger (keeps its place in line).
  const { data: existing, error: findErr } = await supabase.from('title_ledger_entries').select('id').eq(col, key).maybeSingle();
  if (findErr) throw new Error(`Saved, but the ledger could not be checked: ${findErr.message}`);
  const { error } = existing
    ? await supabase.from('title_ledger_entries').update({ ledger_id: ledgerId }).eq('id', existing.id)
    : await supabase.from('title_ledger_entries').insert({ ledger_id: ledgerId, kind: link.kind, [col]: key });
  if (error) throw new Error(`Saved, but it could not be added to the ledger: ${error.message}`);
}

/** Read the form's ledger choice: undefined when the form did not offer one. */
export function ledgerChoice(form: FormData): string | null | undefined {
  if (!form.has('ledger_id')) return undefined;
  return String(form.get('ledger_id') || '') || null;
}

/**
 * For the loan screens (admins): the lender's ledgers, and which ledger this
 * loan's net wire, payoff and each draw are on. Ledgers exist only once the
 * database has them; any read error just means no ledger choice is shown.
 */
export async function ledgerInfoForLoan(supabase: any, loanId: string) {
  const ledgers = await ledgersForLoan(supabase, loanId).catch(() => []);
  const info = {
    ledgers,
    closingLedgerId: null as string | null,
    payoffLedgerId: null as string | null,
    drawLedgers: {} as Record<string, string>,
  };
  if (!ledgers.length) return info;
  const { data: draws } = await supabase.from('draws').select('id').eq('loan_id', loanId);
  const drawIds = (draws ?? []).map((d: any) => d.id);
  const ors = [`closing_loan_id.eq.${loanId}`, `payoff_loan_id.eq.${loanId}`];
  if (drawIds.length) ors.push(`draw_id.in.(${drawIds.join(',')})`);
  const { data: rows } = await supabase.from('title_ledger_entries')
    .select('ledger_id, closing_loan_id, payoff_loan_id, draw_id').or(ors.join(','));
  for (const r of rows ?? []) {
    if (r.closing_loan_id) info.closingLedgerId = r.ledger_id;
    if (r.payoff_loan_id) info.payoffLedgerId = r.ledger_id;
    if (r.draw_id) info.drawLedgers[r.draw_id] = r.ledger_id;
  }
  return info;
}

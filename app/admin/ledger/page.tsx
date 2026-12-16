import { serverClient } from '@/lib/supabase-server';
import { getMe } from '@/lib/session';
import { buildLedger, type EntryRow, type LinkSources } from '@/lib/title-ledger';
import LedgerManager, { type LedgerInfo } from '@/components/LedgerManager';

export const dynamic = 'force-dynamic';

const LOAN_COLS = 'id, property, loan_amount, acquisition, construction, annual_rate, closing_date, interest_reserve_months, interest_reserve_total';
const CS_COLS = 'loan_id, lender_points_pct, broker_fee_pct, processing_fee, legal_fee, other_fees';

export default async function LedgerPage({ searchParams }: { searchParams: { l?: string } }) {
  const { profile: me } = await getMe();
  if (me?.role !== 'admin' && me?.role !== 'staff') {
    return <div className="wrap"><div className="card"><div className="alert error">Admin or staff only.</div></div></div>;
  }
  const supabase = serverClient();

  const [{ data: ledgerData, error: ledgerErr }, { data: lenderData }] = await Promise.all([
    supabase.from('title_ledgers').select('id, name, lender_id, title_company').order('created_at'),
    supabase.from('lenders').select('id, name').order('name'),
  ]);
  if (ledgerErr) {
    return <div className="wrap"><div className="card"><div className="alert error">Could not load the ledger: {ledgerErr.message}</div></div></div>;
  }

  const ledgers = (ledgerData ?? []) as LedgerInfo[];
  const current = ledgers.find(l => l.id === searchParams.l) ?? ledgers[0] ?? null;
  const errors: string[] = [];

  let rows: EntryRow[] = [];
  const src: LinkSources = { closings: new Map(), draws: new Map(), payoffs: new Map(), properties: new Map() };

  if (current) {
    const { data, error } = await supabase.from('title_ledger_entries')
      .select('id, seq, kind, closing_loan_id, draw_id, payoff_loan_id, entry_date, amount, address, note')
      .eq('ledger_id', current.id);
    if (error) errors.push(`Could not load the ledger lines: ${error.message}`);
    rows = (data ?? []) as EntryRow[];

    const closingIds = rows.map(r => r.closing_loan_id).filter(Boolean) as string[];
    const drawIds = rows.map(r => r.draw_id).filter(Boolean) as string[];
    const payoffIds = rows.map(r => r.payoff_loan_id).filter(Boolean) as string[];

    const [draws, payoffs, statements] = await Promise.all([
      drawIds.length ? supabase.from('draws').select('id, loan_id, draw_date, amount').in('id', drawIds) : { data: [], error: null },
      payoffIds.length ? supabase.from('loan_payoffs').select('loan_id, payoff_date, figures').in('loan_id', payoffIds) : { data: [], error: null },
      closingIds.length ? supabase.from('closing_statements').select(CS_COLS).in('loan_id', closingIds) : { data: [], error: null },
    ]);
    for (const r of [draws, payoffs, statements]) if (r.error) errors.push(`Could not load part of the ledger: ${r.error.message}`);

    for (const d of (draws.data ?? []) as any[]) src.draws.set(d.id, d);
    for (const p of (payoffs.data ?? []) as any[]) {
      const total = p.figures?.total;
      src.payoffs.set(p.loan_id, { payoff_date: p.payoff_date, total: total == null ? null : Number(total) });
    }

    const loanIds = Array.from(new Set([...closingIds, ...payoffIds, ...(draws.data ?? []).map((d: any) => d.loan_id)]));
    const { data: loans, error: lErr } = loanIds.length
      ? await supabase.from('loans').select(LOAN_COLS).in('id', loanIds)
      : { data: [], error: null };
    if (lErr) errors.push(`Could not load loans: ${lErr.message}`);
    const loanById = new Map(((loans ?? []) as any[]).map(l => [l.id, l]));
    for (const l of loanById.values()) src.properties.set(l.id, l.property);
    for (const cs of (statements.data ?? []) as any[]) {
      const loan = loanById.get(cs.loan_id);
      if (loan) src.closings.set(cs.loan_id, { ...loan, ...cs });
    }
  }

  const built = buildLedger(rows, src);

  return (
    <div className="wrap" style={{ maxWidth: 1100 }}>
      {errors.map(m => <div key={m} className="alert error" style={{ marginBottom: 12 }}>{m}</div>)}
      <LedgerManager
        ledgers={ledgers}
        current={current}
        lenders={(lenderData ?? []) as { id: string; name: string }[]}
        lines={built.lines}
        totals={{ balance: built.balance, deposits: built.deposits, withdrawals: built.withdrawals }}
        canEdit={me?.role === 'admin'}
      />
    </div>
  );
}

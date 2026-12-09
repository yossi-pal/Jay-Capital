import { serverClient } from '@/lib/supabase-server';
import { getMe } from '@/lib/session';
import { todayInAppTz, shortAddress } from '@/lib/format';
import {
  runBalances, portalSuggestions, isoDay,
  type LedgerRow, type PortalLoan, type PortalDraw, type PortalPayoff,
} from '@/lib/title-ledger';
import LedgerManager, { type LedgerInfo } from '@/components/LedgerManager';

export const dynamic = 'force-dynamic';

export default async function LedgerPage({ searchParams }: { searchParams: { l?: string } }) {
  const { profile: me } = await getMe();
  if (me?.role !== 'admin' && me?.role !== 'staff') {
    return <div className="wrap"><div className="card"><div className="alert error">Admin or staff only.</div></div></div>;
  }
  const canEdit = me?.role === 'admin';
  const supabase = serverClient();

  const [{ data: ledgerData, error: ledgerErr }, { data: lenderData }] = await Promise.all([
    supabase.from('title_ledgers').select('id, name, lender_id, suggest_from').order('created_at'),
    supabase.from('lenders').select('id, name').order('name'),
  ]);

  if (ledgerErr) {
    const notOn = /does not exist|schema cache/i.test(ledgerErr.message);
    return (
      <div className="wrap" style={{ maxWidth: 1200 }}>
        <div className="page-head"><div className="grow"><h1>Ledger</h1></div></div>
        <div className="card">
          <div className={`alert ${notOn ? 'info' : 'error'}`} style={{ margin: 0 }}>
            {notOn
              ? 'The Ledger has not been switched on in the database yet. Once the database update is approved and applied, this page will fill in.'
              : `Could not load the ledger: ${ledgerErr.message}`}
          </div>
        </div>
      </div>
    );
  }

  const ledgers = (ledgerData ?? []) as LedgerInfo[];
  const lenders = (lenderData ?? []) as { id: string; name: string }[];
  const current = ledgers.find(l => l.id === searchParams.l) ?? ledgers[0] ?? null;

  let rows: LedgerRow[] = [];
  let loans: PortalLoan[] = [];
  let draws: PortalDraw[] = [];
  let payoffs: PortalPayoff[] = [];
  const errors: string[] = [];

  if (current) {
    let loanQ = supabase.from('loans')
      .select('id, property, status, closing_date, acquisition, paid_off_date')
      .order('closing_date', { ascending: false });
    if (current.lender_id) loanQ = loanQ.eq('lender_id', current.lender_id);
    const [e, l] = await Promise.all([
      supabase.from('title_ledger_entries')
        .select('id, position, entry_date, description, direction, amount, note, loan_id, source, source_id, ignored')
        .eq('ledger_id', current.id).order('position'),
      loanQ,
    ]);
    if (e.error) errors.push(`Could not load the ledger lines: ${e.error.message}`);
    if (l.error) errors.push(`Could not load loans: ${l.error.message}`);
    rows = (e.data ?? []) as LedgerRow[];
    loans = (l.data ?? []) as PortalLoan[];

    // Only a ledger tied to a lender is offered that lender's portal items.
    if (current.lender_id && current.suggest_from && loans.length) {
      const ids = loans.map(x => x.id);
      const [d, p] = await Promise.all([
        supabase.from('draw_details').select('id, loan_id, draw_date, description, amount, method')
          .in('loan_id', ids).gte('draw_date', current.suggest_from),
        supabase.from('loan_payoffs').select('loan_id, payoff_date, amount_received').in('loan_id', ids),
      ]);
      if (d.error) errors.push(`Could not load draws: ${d.error.message}`);
      if (p.error) errors.push(`Could not load payoffs: ${p.error.message}`);
      draws = (d.data ?? []) as PortalDraw[];
      payoffs = (p.data ?? []) as PortalPayoff[];
    }
  }

  const balanced = runBalances(rows);
  const taken = new Set(rows.filter(r => r.source && r.source_id).map(r => `${r.source}:${r.source_id}`));
  const suggestions = current?.lender_id
    ? portalSuggestions({ loans, draws, payoffs, taken, from: current.suggest_from, today: isoDay(todayInAppTz()) })
    : [];
  const skipped = rows.filter(r => r.ignored);
  const loanOptions = loans
    .map(l => ({ id: l.id, label: shortAddress(l.property) || l.property }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  return (
    <div className="wrap" style={{ maxWidth: 1200 }}>
      {errors.map(m => <div key={m} className="alert error" style={{ marginBottom: 12 }}>{m}</div>)}
      <LedgerManager
        ledgers={ledgers}
        current={current}
        lenders={lenders}
        rows={balanced.rows}
        totals={{ in: balanced.totalIn, out: balanced.totalOut, balance: balanced.balance }}
        suggestions={suggestions}
        skipped={skipped}
        loanOptions={loanOptions}
        canEdit={canEdit}
      />
    </div>
  );
}

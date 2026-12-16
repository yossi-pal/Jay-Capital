'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { fmtDate } from '@/lib/format';
import { KIND_LABEL, MANUAL_KINDS, MANUAL_LABEL, signedDollars, type LedgerLine } from '@/lib/title-ledger';
import {
  createLedger, updateLedger, deleteLedger, addLine, updateLine, removeLine, type LineInput,
} from '@/lib/title-ledger-actions';

export interface LedgerInfo { id: string; name: string; lender_id: string | null; title_company: string | null }

const GREEN = '#17803D';
const RED = '#C0392B';
const BLANK: LineInput = { date: '', kind: 'wire_in', address: '', amount: '', note: '' };

export default function LedgerManager({
  ledgers, current, lenders, lines, totals, canEdit,
}: {
  ledgers: LedgerInfo[];
  current: LedgerInfo | null;
  lenders: { id: string; name: string }[];
  lines: LedgerLine[];
  totals: { balance: number; deposits: number; withdrawals: number };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [modalErr, setModalErr] = useState('');

  const [line, setLine] = useState<'new' | LedgerLine | null>(null);
  const [form, setForm] = useState<LineInput>({ ...BLANK });
  const [confirmRemove, setConfirmRemove] = useState<LedgerLine | null>(null);

  const [settings, setSettings] = useState<'new' | 'edit' | null>(null);
  const [lform, setLform] = useState({ name: '', lenderId: '', titleCompany: '' });
  const [confirmDelLedger, setConfirmDelLedger] = useState(false);

  const lenderName = current?.lender_id ? lenders.find(l => l.id === current.lender_id)?.name : null;

  function done(res: { ok: boolean; error?: string; message?: string }, fallback: string) {
    if (!res.ok) { setNote(''); setErr(res.error || fallback); return; }
    setErr(''); setNote(res.message || '');
    router.refresh();
  }

  function openNew() { setModalErr(''); setForm({ ...BLANK }); setLine('new'); }
  function openEdit(l: LedgerLine) {
    setModalErr('');
    setForm({ date: l.date ?? '', kind: l.kind, address: l.address, amount: String(Math.abs(l.amount ?? 0)), note: l.note ?? '' });
    setLine(l);
  }
  async function saveLine() {
    if (!current || !line) return;
    setBusy(true); setModalErr('');
    const res = line === 'new' ? await addLine(current.id, form) : await updateLine(line.id, form);
    setBusy(false);
    if (!res.ok) { setModalErr(res.error || 'Could not save the line.'); return; }
    setLine(null); done(res, '');
  }
  async function remove() {
    if (!confirmRemove) return;
    setBusy(true);
    const res = await removeLine(confirmRemove.id);
    setBusy(false); setConfirmRemove(null);
    done(res, 'Could not remove the line.');
  }

  function openSettings(mode: 'new' | 'edit') {
    setModalErr('');
    setLform(mode === 'edit' && current
      ? { name: current.name, lenderId: current.lender_id ?? '', titleCompany: current.title_company ?? '' }
      : { name: '', lenderId: '', titleCompany: '' });
    setSettings(mode);
  }
  async function saveLedger() {
    setBusy(true); setModalErr('');
    const res = settings === 'edit' && current ? await updateLedger(current.id, lform) : await createLedger(lform);
    setBusy(false);
    if (!res.ok) { setModalErr(res.error || 'Could not save the ledger.'); return; }
    const created = settings === 'new' && typeof res.data === 'string' ? res.data : null;
    setSettings(null); setErr(''); setNote(res.message || '');
    if (created) router.push(`/admin/ledger?l=${created}`); else router.refresh();
  }
  async function removeLedger() {
    if (!current) return;
    setBusy(true);
    const res = await deleteLedger(current.id);
    setBusy(false); setConfirmDelLedger(false); setSettings(null);
    if (!res.ok) { done(res, 'Could not delete the ledger.'); return; }
    setErr(''); setNote(res.message || '');
    router.push('/admin/ledger'); router.refresh();
  }

  // Deposits in their own column (green), withdrawals in theirs (red), like a checkbook.
  const depositCell = (l: LedgerLine) => l.amount == null
    ? (l.kind === 'payoff' || l.kind === 'wire_in' || l.kind === 'other_in' ? <span className="muted">—</span> : '')
    : l.amount >= 0 ? <span style={{ color: GREEN }}>{signedDollars(l.amount)}</span> : '';
  const withdrawalCell = (l: LedgerLine) => l.amount == null
    ? (l.kind === 'net_wire' || l.kind === 'draw' || l.kind === 'other_out' ? <span className="muted">—</span> : '')
    : l.amount < 0 ? <span style={{ color: RED }}>{signedDollars(-l.amount)}</span> : '';

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>Ledger</h1>
          <div className="sub">
            {current
              ? <>{lenderName ? <><b>{lenderName}</b>’s money</> : 'Money'} held at {current.title_company || 'title'}.</>
              : 'A lender’s money held at a title company.'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          {ledgers.length > 1 && (
            <select className="field" style={{ width: 'auto', minWidth: 200 }} aria-label="Choose a ledger"
              value={current?.id ?? ''} onChange={e => router.push(`/admin/ledger?l=${e.target.value}`)}>
              {ledgers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          {canEdit && current && <button className="btn secondary" onClick={() => openSettings('edit')}>Ledger settings</button>}
          {canEdit && <button className="btn secondary" onClick={() => openSettings('new')}>+ New ledger</button>}
          {canEdit && current && <button className="btn" onClick={openNew}>+ Add line</button>}
        </div>
      </div>

      {note && <div className="alert info" style={{ marginBottom: 16 }}>{note}</div>}
      {err && <div className="alert error" style={{ marginBottom: 16 }}>{err}</div>}

      {!current ? (
        <div className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
          <div style={{ fontWeight: 600, color: 'var(--navy)', fontSize: 16 }}>No ledgers yet</div>
          <div className="muted" style={{ marginTop: 4 }}>{canEdit ? 'Click “New ledger” to start one.' : 'An admin can start one here.'}</div>
        </div>
      ) : (<>
        <section className="kpis" aria-label="Ledger totals">
          <div className="kpi dark">
            <span className="label">{current.name} · balance</span>
            <span className="value" style={totals.balance < 0 ? { color: '#FFB4AD' } : undefined}>{signedDollars(totals.balance)}</span>
            <span className="foot">{totals.balance < 0 ? 'More has gone out than came in' : 'Held at title now'}</span>
          </div>
          <div className="kpi">
            <span className="label">Deposits</span>
            <span className="value" style={{ color: GREEN }}>{signedDollars(totals.deposits)}</span>
            <span className="foot">Payoffs and wires received</span>
          </div>
          <div className="kpi">
            <span className="label">Withdrawals</span>
            <span className="value" style={{ color: RED }}>{signedDollars(totals.withdrawals)}</span>
            <span className="foot">Net wires and construction draws</span>
          </div>
        </section>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="tablescroll">
            <table className="ledger-table" style={{ minWidth: 800 }}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Address</th>
                  <th>Type</th>
                  <th className="num">Deposit</th>
                  <th className="num">Withdrawal</th>
                  <th className="num">Balance</th>
                  {canEdit && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {lines.map(l => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{l.date ? fmtDate(l.date) : <span className="muted">—</span>}</td>
                    <td>
                      {l.loanId
                        ? <Link href={`/admin/loans/${l.loanId}`} style={{ color: 'inherit' }}>{l.address}</Link>
                        : l.address}
                      {l.note && <div className="muted" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{l.note}</div>}
                      {l.problem && <div style={{ fontSize: 12.5, color: RED }}>{l.problem}</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{KIND_LABEL[l.kind]}</td>
                    <td className="num">{depositCell(l)}</td>
                    <td className="num">{withdrawalCell(l)}</td>
                    <td className="num" style={{ color: l.balance < 0 ? RED : undefined }}>{signedDollars(l.balance)}</td>
                    {canEdit && (
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        {l.linked
                          ? <span className="muted" style={{ fontSize: 12.5, marginRight: 8 }}>from the loan</span>
                          : <><button className="btn secondary sm" disabled={busy} onClick={() => openEdit(l)}>Edit</button>{' '}</>}
                        <button className="btn secondary sm" disabled={busy} onClick={() => { setErr(''); setConfirmRemove(l); }}>
                          {l.linked ? 'Take off' : 'Delete'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {lines.length === 0 && (
                  <tr><td colSpan={canEdit ? 7 : 6} style={{ textAlign: 'center', padding: '32px 12px' }} className="muted">
                    No lines yet. Net wires, draws and payoffs appear here when you choose this ledger on the loan; wires from the lender are added with “Add line”.
                  </td></tr>
                )}
              </tbody>
              {lines.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={3}>Total</td>
                    <td className="num" style={{ color: GREEN }}>{signedDollars(totals.deposits)}</td>
                    <td className="num" style={{ color: RED }}>{signedDollars(totals.withdrawals)}</td>
                    <td className="num" style={{ color: totals.balance < 0 ? RED : undefined }}>{signedDollars(totals.balance)}</td>
                    {canEdit && <td />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
          Net wires, construction draws and payoffs come from the loans: choose this ledger when saving a closing statement,
          adding a draw or marking a loan paid off. Their dates and amounts always match the loan.
        </p>
      </>)}

      <Modal open={!!line} onClose={() => !busy && setLine(null)} maxWidth={520}
        title={line === 'new' ? 'Add Line' : 'Edit Line'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div className="field-wrap">
              <label>Date *</label>
              <input className="field" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
            </div>
            <div className="field-wrap">
              <label>Type *</label>
              <select className="field" value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value }))}>
                {MANUAL_KINDS.map(k => <option key={k} value={k}>{MANUAL_LABEL[k]}</option>)}
              </select>
            </div>
          </div>
          <div className="field-wrap">
            <label>Amount *</label>
            <input className="field" type="number" step="0.01" min="0" inputMode="decimal" value={form.amount}
              onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" />
          </div>
          <div className="field-wrap">
            <label>Address</label>
            <input className="field" value={form.address} placeholder="Optional"
              onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
          </div>
          <div className="field-wrap">
            <label>Note</label>
            <input className="field" value={form.note} placeholder="Optional"
              onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
          </div>
          {modalErr && <div className="alert error" style={{ margin: 0 }}>{modalErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn secondary" disabled={busy} onClick={() => setLine(null)}>Cancel</button>
            <button className="btn" disabled={busy} onClick={saveLine}>{busy ? 'Saving…' : line === 'new' ? 'Add line' : 'Save changes'}</button>
          </div>
        </div>
      </Modal>

      <Modal open={!!settings} onClose={() => !busy && setSettings(null)} maxWidth={500}
        title={settings === 'new' ? 'New Ledger' : 'Ledger Settings'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field-wrap">
            <label>Name *</label>
            <input className="field" value={lform.name} placeholder="e.g. Einhorn - Thalwei"
              onChange={e => setLform(f => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="field-wrap">
            <label>Lender *</label>
            <select className="field" value={lform.lenderId} onChange={e => setLform(f => ({ ...f, lenderId: e.target.value }))}>
              <option value="">Choose…</option>
              {lenders.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
          <div className="field-wrap">
            <label>Title company</label>
            <input className="field" value={lform.titleCompany} placeholder="e.g. Thalwei Abstract"
              onChange={e => setLform(f => ({ ...f, titleCompany: e.target.value }))} />
          </div>
          {modalErr && <div className="alert error" style={{ margin: 0 }}>{modalErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>{settings === 'edit' && <button className="btn secondary" disabled={busy} onClick={() => setConfirmDelLedger(true)}>Delete ledger</button>}</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn secondary" disabled={busy} onClick={() => setSettings(null)}>Cancel</button>
              <button className="btn" disabled={busy} onClick={saveLedger}>{busy ? 'Saving…' : settings === 'new' ? 'Create ledger' : 'Save'}</button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirmRemove}
        title={confirmRemove?.linked ? 'Take off the ledger' : 'Delete line'}
        message={!confirmRemove ? '' : confirmRemove.linked
          ? `Take “${KIND_LABEL[confirmRemove.kind]}” for ${confirmRemove.address} off this ledger? The ${confirmRemove.kind === 'draw' ? 'draw' : confirmRemove.kind === 'payoff' ? 'payoff' : 'closing statement'} on the loan is not changed.`
          : `Delete this ${MANUAL_LABEL[confirmRemove.kind] ?? KIND_LABEL[confirmRemove.kind]} line${confirmRemove.amount != null ? ` of ${signedDollars(Math.abs(confirmRemove.amount))}` : ''}? This can't be undone.`}
        confirmLabel={confirmRemove?.linked ? 'Take off' : 'Delete'} danger
        onConfirm={remove}
        onCancel={() => setConfirmRemove(null)}
      />
      <ConfirmDialog
        open={confirmDelLedger}
        title="Delete ledger"
        message={current ? `Delete the ledger “${current.name}”? Only an empty ledger can be deleted.` : ''}
        confirmLabel="Delete" danger
        onConfirm={removeLedger}
        onCancel={() => setConfirmDelLedger(false)}
      />
    </>
  );
}

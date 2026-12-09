'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, ConfirmDialog } from '@/components/Modal';
import { money, fmtDate } from '@/lib/format';
import type { BalancedRow, LedgerRow, Suggestion } from '@/lib/title-ledger';
import {
  createLedger, updateLedger, deleteLedger, addEntry, updateEntry, deleteEntry, moveEntry,
  skipPortalItem, restorePortalItem, type EntryInput,
} from '@/lib/title-ledger-actions';

export interface LedgerInfo { id: string; name: string; lender_id: string | null; suggest_from: string | null }

const BLANK: EntryInput = { date: '', description: '', direction: 'out', amount: '', note: '', loanId: '' };

const DIRECTIONS = [
  { value: 'in', label: 'Money in (title receives it)' },
  { value: 'out', label: 'Money out (title sends it)' },
  { value: 'set', label: 'Balance check (set the balance to this)' },
];

export default function LedgerManager({
  ledgers, current, lenders, rows, totals, suggestions, skipped, loanOptions, canEdit,
}: {
  ledgers: LedgerInfo[];
  current: LedgerInfo | null;
  lenders: { id: string; name: string }[];
  rows: BalancedRow[];
  totals: { in: number; out: number; balance: number };
  suggestions: Suggestion[];
  skipped: LedgerRow[];
  loanOptions: { id: string; label: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  // Line modal: null = closed; otherwise what is being edited.
  const [entry, setEntry] = useState<{ mode: 'new' } | { mode: 'edit'; id: string } | { mode: 'portal'; s: Suggestion } | null>(null);
  const [form, setForm] = useState<EntryInput>({ ...BLANK });
  const [modalErr, setModalErr] = useState('');
  const [confirmDel, setConfirmDel] = useState<BalancedRow | null>(null);

  // Ledger settings modal.
  const [settings, setSettings] = useState<'new' | 'edit' | null>(null);
  const [lform, setLform] = useState({ name: '', lenderId: '', suggestFrom: '' });
  const [confirmDelLedger, setConfirmDelLedger] = useState(false);

  const [q, setQ] = useState('');
  const [newestFirst, setNewestFirst] = useState(true);
  const [showSkipped, setShowSkipped] = useState(false);

  const loanLabel = useMemo(() => new Map(loanOptions.map(o => [o.id, o.label])), [loanOptions]);
  const lenderName = current?.lender_id ? lenders.find(l => l.id === current.lender_id)?.name : null;

  const view = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = rows.filter(r => !s || `${r.description} ${r.note ?? ''} ${r.loan_id ? loanLabel.get(r.loan_id) ?? '' : ''} ${r.amount}`
      .toLowerCase().includes(s));
    return newestFirst ? [...list].reverse() : list;
  }, [rows, q, newestFirst, loanLabel]);

  function flash(res: { ok: boolean; error?: string; message?: string }, fallback: string) {
    if (!res.ok) { setNote(''); setErr(res.error || fallback); return false; }
    setErr(''); if (res.message) setNote(res.message);
    router.refresh();
    return true;
  }

  /* ----- lines ----- */
  function openNew() { setModalErr(''); setForm({ ...BLANK }); setEntry({ mode: 'new' }); }
  function openEdit(r: BalancedRow) {
    setModalErr('');
    setForm({
      date: r.entry_date ?? '', description: r.description, direction: r.direction,
      amount: String(Number(r.amount)), note: r.note ?? '', loanId: r.loan_id ?? '',
    });
    setEntry({ mode: 'edit', id: r.id });
  }
  function openPortal(s: Suggestion) {
    setModalErr('');
    setForm({
      date: s.date, description: s.description, direction: s.direction,
      amount: s.amount != null ? String(s.amount) : '', note: '', loanId: s.loanId,
      source: s.source, sourceId: s.sourceId,
    });
    setEntry({ mode: 'portal', s });
  }

  async function saveEntry() {
    if (!current || !entry) return;
    setBusy(true); setModalErr('');
    const res = entry.mode === 'edit' ? await updateEntry(entry.id, form) : await addEntry(current.id, form);
    setBusy(false);
    if (!res.ok) { setModalErr(res.error || 'Could not save the line.'); return; }
    setEntry(null); setErr(''); setNote(res.message || 'Saved.');
    router.refresh();
  }

  async function removeEntry() {
    if (!confirmDel) return;
    setBusy(true);
    const res = await deleteEntry(confirmDel.id);
    setBusy(false); setConfirmDel(null);
    flash(res, 'Could not delete the line.');
  }

  async function move(id: string, dir: 'up' | 'down') {
    setBusy(true);
    const res = await moveEntry(id, dir);
    setBusy(false);
    flash(res, 'Could not move the line.');
  }

  async function skip(s: Suggestion) {
    if (!current) return;
    setBusy(true);
    const res = await skipPortalItem(current.id, {
      source: s.source, sourceId: s.sourceId, description: s.description, date: s.date, direction: s.direction, loanId: s.loanId,
    });
    setBusy(false);
    flash(res, 'Could not skip that item.');
  }

  async function restore(id: string) {
    setBusy(true);
    const res = await restorePortalItem(id);
    setBusy(false);
    flash(res, 'Could not bring that item back.');
  }

  /* ----- ledgers ----- */
  function openSettings(mode: 'new' | 'edit') {
    setModalErr('');
    setLform(mode === 'edit' && current
      ? { name: current.name, lenderId: current.lender_id ?? '', suggestFrom: current.suggest_from ?? '' }
      : { name: '', lenderId: '', suggestFrom: '' });
    setSettings(mode);
  }

  async function saveLedger() {
    setBusy(true); setModalErr('');
    const res = settings === 'edit' && current ? await updateLedger(current.id, lform) : await createLedger(lform);
    setBusy(false);
    if (!res.ok) { setModalErr(res.error || 'Could not save the ledger.'); return; }
    setSettings(null); setErr(''); setNote(res.message || 'Saved.');
    if (settings === 'new' && typeof res.data === 'string') router.push(`/admin/ledger?l=${res.data}`);
    else router.refresh();
  }

  async function removeLedger() {
    if (!current) return;
    setBusy(true);
    const res = await deleteLedger(current.id);
    setBusy(false); setConfirmDelLedger(false);
    if (!res.ok) { setSettings(null); flash(res, 'Could not delete the ledger.'); return; }
    setSettings(null); setErr(''); setNote(res.message || 'Deleted.');
    router.push('/admin/ledger');
    router.refresh();
  }

  const portalHint = entry?.mode === 'portal' ? entry.s.hint : '';
  const balanceTone = totals.balance < 0 ? '#C8372D' : undefined;

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>Ledger</h1>
          <div className="sub">
            Money held at title: what comes in, what goes out, and what title is holding now.
            {lenderName && <> Lender: <b>{lenderName}</b>.</>}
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

      {!current && (
        <div className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
          <div style={{ fontWeight: 600, color: 'var(--navy)', fontSize: 16 }}>No ledgers yet</div>
          <div className="muted" style={{ marginTop: 4 }}>
            {canEdit ? 'Click “New ledger” to start one.' : 'An admin can start one here.'}
          </div>
        </div>
      )}

      {current && (<>
        {ledgers.length === 1 && (
          <div className="muted" style={{ margin: '-12px 0 16px', fontWeight: 600, color: 'var(--navy)' }}>{current.name}</div>
        )}

        <section className="kpis" aria-label="Ledger totals">
          <div className="kpi dark">
            <span className="label">Held at title now</span>
            <span className="value" style={balanceTone ? { color: '#FFB4AD' } : undefined}>{money(totals.balance)}</span>
            <span className="foot">{totals.balance < 0 ? 'More has gone out than came in' : 'After the last line below'}</span>
          </div>
          <div className="kpi">
            <span className="label">Money in</span>
            <span className="value">{money(totals.in)}</span>
            <span className="foot">All lines, payoffs and funds received</span>
          </div>
          <div className="kpi">
            <span className="label">Money out</span>
            <span className="value">{money(totals.out)}</span>
            <span className="foot">Net wires, draws, points and fees</span>
          </div>
        </section>

        {suggestions.length > 0 && (
          <section className="card" style={{ marginBottom: 20 }}>
            <div className="panel-head">
              <h2>From the portal: waiting to be added</h2>
              <span className="count">{suggestions.length}</span>
            </div>
            <p className="muted" style={{ margin: '0 0 12px', fontSize: 14 }}>
              Closings, draws and payoffs on {lenderName ?? 'this lender'}’s loans since {fmtDate(current.suggest_from)}.
              {canEdit ? ' Add each one (you can change the amount first), or skip it if it did not go through title.' : ''}
            </p>
            <div className="tablescroll">
              <table style={{ minWidth: 680 }}>
                <thead>
                  <tr>
                    <th>Date</th><th>What</th><th>Property</th><th className="num">Amount</th><th>In / out</th>
                    {canEdit && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {suggestions.map(s => (
                    <tr key={s.key}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(s.date)}</td>
                      <td>
                        {s.kind}
                        {s.hint && s.source === 'draw' && <div className="muted" style={{ fontSize: 12.5 }}>{s.hint}</div>}
                      </td>
                      <td>{s.property}</td>
                      <td className="num">{s.amount != null ? money(s.amount) : <span className="muted">not recorded</span>}</td>
                      <td><span className={`chip ${s.direction === 'in' ? 'ok' : 'navy'}`}>{s.direction === 'in' ? 'In' : 'Out'}</span></td>
                      {canEdit && (
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                          <button className="btn sm" disabled={busy} onClick={() => openPortal(s)}>Add</button>{' '}
                          <button className="btn secondary sm" disabled={busy} onClick={() => skip(s)}>Skip</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div className="card" style={{ padding: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: 16 }}>
            <input className="field" style={{ flex: '1 1 240px', maxWidth: 360 }} placeholder="Search description, property or amount"
              value={q} onChange={e => setQ(e.target.value)} aria-label="Search ledger lines" />
            <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={newestFirst} onChange={e => setNewestFirst(e.target.checked)} />
              Newest first
            </label>
            <span className="muted" style={{ fontSize: 14 }}>
              <b style={{ color: 'var(--ink)' }}>{view.length}</b> {view.length === 1 ? 'line' : 'lines'}
            </span>
          </div>

          {view.length > 0 && (
            <div className="tablescroll">
              <table style={{ minWidth: 860 }}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Property</th>
                    <th className="num">In</th>
                    <th className="num">Out</th>
                    <th className="num">Held at title</th>
                    {canEdit && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {view.map(r => {
                    const isSet = r.direction === 'set';
                    return (
                      <tr key={r.id} style={isSet ? { background: '#FFF8EA' } : undefined}>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.entry_date ? fmtDate(r.entry_date) : <span className="muted">—</span>}</td>
                        <td>
                          <span style={isSet ? { fontStyle: 'italic' } : undefined}>{r.description}</span>
                          {isSet && (
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              Balance set to {money(r.amount)} ({r.adjustment >= 0 ? 'up' : 'down'} {money(Math.abs(r.adjustment))})
                            </div>
                          )}
                          {r.note && <div className="muted" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{r.note}</div>}
                        </td>
                        <td>{r.loan_id ? loanLabel.get(r.loan_id) ?? <span className="muted">—</span> : <span className="muted">—</span>}</td>
                        <td className="num" style={{ color: '#17643F' }}>{r.direction === 'in' ? money(r.amount) : ''}</td>
                        <td className="num">{r.direction === 'out' ? money(r.amount) : ''}</td>
                        <td className="num" style={{ fontWeight: 600, color: r.balance < 0 ? '#A12A22' : 'var(--navy)' }}>{money(r.balance)}</td>
                        {canEdit && (
                          <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                            {!q.trim() && (<>
                              <button className="btn secondary sm" disabled={busy} title="Move earlier" aria-label="Move earlier"
                                onClick={() => move(r.id, 'up')}>↑</button>{' '}
                              <button className="btn secondary sm" disabled={busy} title="Move later" aria-label="Move later"
                                onClick={() => move(r.id, 'down')}>↓</button>{' '}
                            </>)}
                            <button className="btn secondary sm" disabled={busy} onClick={() => openEdit(r)}>Edit</button>{' '}
                            <button className="btn secondary sm" disabled={busy} onClick={() => { setErr(''); setConfirmDel(r); }}>Delete</button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {view.length === 0 && (
            <div style={{ textAlign: 'center', padding: '40px 20px' }}>
              <div style={{ fontWeight: 600, color: 'var(--navy)', fontSize: 16 }}>
                {rows.length ? 'No lines match' : 'No lines yet'}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                {rows.length ? 'Try another search.' : canEdit ? 'Click “Add line” to record the first one.' : 'An admin can add lines here.'}
              </div>
            </div>
          )}
        </div>

        {skipped.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <button className="btn secondary sm" onClick={() => setShowSkipped(v => !v)}>
              {showSkipped ? 'Hide' : 'Show'} skipped portal items ({skipped.length})
            </button>
            {showSkipped && (
              <div className="card" style={{ marginTop: 10 }}>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {skipped.map(s => (
                    <li key={s.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ flex: '1 1 240px' }}>
                        {s.entry_date && <span className="muted">{fmtDate(s.entry_date)} · </span>}{s.description}
                      </span>
                      {canEdit && <button className="btn secondary sm" disabled={busy} onClick={() => restore(s.id)}>Offer again</button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </>)}

      {/* Add / edit a line */}
      <Modal open={!!entry} onClose={() => !busy && setEntry(null)} maxWidth={560}
        title={entry?.mode === 'edit' ? 'Edit Line' : entry?.mode === 'portal' ? 'Add From the Portal' : 'Add Line'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {portalHint && <div className="alert info" style={{ margin: 0 }}>{portalHint}</div>}
          <div className="field-wrap">
            <label>Description *</label>
            <input className="field" value={form.description} placeholder="e.g. 24 Huntington - net wire"
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div className="field-wrap">
              <label>Type *</label>
              <select className="field" value={form.direction} onChange={e => setForm(f => ({ ...f, direction: e.target.value }))}>
                {DIRECTIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </div>
            <div className="field-wrap">
              <label>{form.direction === 'set' ? 'Balance should be *' : 'Amount *'}</label>
              <input className="field" type="number" step="0.01" inputMode="decimal"
                min={form.direction === 'set' ? undefined : '0'} value={form.amount}
                onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} />
            </div>
            <div className="field-wrap">
              <label>Date</label>
              <input className="field" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
            </div>
          </div>
          {form.direction === 'set' && (
            <div className="muted" style={{ fontSize: 13 }}>
              Use this when title confirms what it is holding: the balance after this line becomes this figure, and the
              difference is shown on the line.
            </div>
          )}
          <div className="field-wrap">
            <label>Property</label>
            <select className="field" value={form.loanId} onChange={e => setForm(f => ({ ...f, loanId: e.target.value }))}>
              <option value="">None</option>
              {loanOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div className="field-wrap">
            <label>Note</label>
            <textarea className="field" rows={2} value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
          </div>
          {entry?.mode !== 'edit' && (
            <div className="muted" style={{ fontSize: 13 }}>New lines go at the end of the ledger. Use the arrows to move a line.</div>
          )}
          {modalErr && <div className="alert error" style={{ margin: 0 }}>{modalErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn secondary" disabled={busy} onClick={() => setEntry(null)}>Cancel</button>
            <button className="btn" disabled={busy} onClick={saveEntry}>
              {busy ? 'Saving…' : entry?.mode === 'edit' ? 'Save changes' : 'Add line'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Ledger settings */}
      <Modal open={!!settings} onClose={() => !busy && setSettings(null)} maxWidth={520}
        title={settings === 'new' ? 'New Ledger' : 'Ledger Settings'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field-wrap">
            <label>Name *</label>
            <input className="field" value={lform.name} placeholder="e.g. Einhorn - Thalwei"
              onChange={e => setLform(f => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="field-wrap">
            <label>Lender</label>
            <select className="field" value={lform.lenderId} onChange={e => setLform(f => ({ ...f, lenderId: e.target.value }))}>
              <option value="">None</option>
              {lenders.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
          <div className="field-wrap">
            <label>Offer portal items from</label>
            <input className="field" type="date" value={lform.suggestFrom}
              onChange={e => setLform(f => ({ ...f, suggestFrom: e.target.value }))} />
            <span className="muted" style={{ fontSize: 13 }}>
              The lender’s closings, draws and payoffs from this date on are listed for you to add. Leave empty to list none.
            </span>
          </div>
          {modalErr && <div className="alert error" style={{ margin: 0 }}>{modalErr}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              {settings === 'edit' && (
                <button className="btn secondary" disabled={busy} onClick={() => setConfirmDelLedger(true)}>Delete ledger</button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn secondary" disabled={busy} onClick={() => setSettings(null)}>Cancel</button>
              <button className="btn" disabled={busy} onClick={saveLedger}>
                {busy ? 'Saving…' : settings === 'new' ? 'Create ledger' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirmDel}
        title="Delete line"
        message={confirmDel ? `Delete “${confirmDel.description}”${confirmDel.direction === 'set' ? '' : ` (${money(confirmDel.amount)})`}? The balances below it will change. This can't be undone.` : ''}
        confirmLabel="Delete" danger
        onConfirm={removeEntry}
        onCancel={() => setConfirmDel(null)}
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

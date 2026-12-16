'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, AlertDialog } from '@/components/Modal';
import SendToLenderButton from '@/components/SendToLenderButton';
import { approveDrawRequest, declineDrawRequest, sendDrawRequestUpdate, confirmDrawRequestWire, recordDrawFromRequest } from '@/lib/draw-request-actions';
import { drawRequestStatusLabel, drawRequestChip, type DrawRequestRow, type RequestWire } from '@/lib/draw-requests';
import { money, fmtDateTime, todayInAppTz } from '@/lib/format';

/** The wiring Send to lender will include, and whether it is still unconfirmed. */
function lenderWireProps(id: string, requestWires: Record<string, RequestWire>): { wire: string; wireBlocked: boolean } {
  const w = requestWires[id];
  if (!w) return { wire: '', wireBlocked: false };
  if (w.is_new && !w.confirmed_at) return { wire: '', wireBlocked: true };
  return { wire: w.instructions, wireBlocked: false };
}

/**
 * The "new wiring" chip and, until it is confirmed, the "Confirmed by phone"
 * button with its check-it-first dialog. Shown on waiting requests and on
 * approved ones in the history, so wiring can be confirmed after approving.
 */
function WireConfirm({ requestId, wire, canEdit }: { requestId: string; wire: RequestWire; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    const res = await confirmDrawRequestWire(requestId);
    setBusy(false);
    setOpen(false);
    if (!res.ok) { setErr(res.error || 'Could not confirm the wiring.'); return; }
    setDone(res.message || 'Confirmed.');
    router.refresh();
  }

  if (!wire.is_new) return null;
  if (wire.confirmed_at) return <span className="chip ok">New wiring confirmed by phone</span>;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span className="chip late">New wiring, confirm by phone</span>
      {canEdit && (
        <button className="btn secondary sm" type="button" disabled={busy}
          onClick={() => setOpen(true)}>Confirmed by phone</button>
      )}
      <Modal open={open} onClose={() => !busy && setOpen(false)} title="Confirm new wiring by phone">
        <p style={{ margin: '0 0 12px', lineHeight: 1.5, textAlign: 'left' }}>
          Call the borrower on a number you already had (never one from an email) and have them read back
          the bank, routing and account numbers. Only confirm if they match:
        </p>
        <div style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', padding: '10px 12px', background: 'var(--pale)', borderRadius: 8, fontSize: 14, lineHeight: 1.5, textAlign: 'left' }}>
          {wire.instructions}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
          <button className="btn secondary" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn" type="button" disabled={busy} onClick={confirm}>{busy ? 'Saving…' : 'Yes, confirmed by phone'}</button>
        </div>
      </Modal>
      <AlertDialog open={!!err} title="That didn't work" message={err || ''} tone="error" onClose={() => setErr(null)} />
      <AlertDialog open={!!done} title="Done" message={done || ''} tone="success" onClose={() => setDone(null)} />
    </span>
  );
}

/** Starting text for "Send update"; the admin can change it before sending. */
const REVIEWING_MESSAGE =
  'Thank you, we have received your draw request and are reviewing it now. We will be in touch shortly.';

function todayIso(): string {
  const d = todayInAppTz();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Approved, but the money has not gone out yet (no draw on the loan). */
function awaitingDraw(r: DrawRequestRow): boolean {
  return r.status === 'approved' && !r.draw_id;
}

/**
 * Draw requests needing attention, shown at the top of the admin loan page:
 * waiting ones (approve, decline, reply) and approved ones whose draw has not
 * been recorded yet. Approving adds nothing to the loan; "Record draw" does,
 * once the money goes out.
 */
export function PendingDrawRequests({
  requests, canEdit, available, hasEmail, lenderName = null, lenderEmails = [], requestWires = {}, ledgers = [],
}: {
  requests: DrawRequestRow[]; canEdit: boolean; available: number; hasEmail: boolean;
  /** The lender's ledgers at title: "Record draw" asks whether it was paid from one. */
  ledgers?: { id: string; name: string }[];
  /** The loan's lender and its portal login addresses, for "Send to lender". */
  lenderName?: string | null; lenderEmails?: string[];
  /** The wiring stored with each request, by request id (admin only). */
  requestWires?: Record<string, RequestWire>;
}) {
  const router = useRouter();
  const pending = requests.filter(r => r.status === 'pending' || awaitingDraw(r));
  const [mode, setMode] = useState<'approve' | 'decline' | 'update' | 'record' | null>(null);
  const [req, setReq] = useState<DrawRequestRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [note, setNote] = useState('');
  const [ledger, setLedger] = useState('');
  const [message, setMessage] = useState('');
  const [notify, setNotify] = useState(true);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<string | null>(null);

  // Folded to one line by default so the loan itself stays near the top.
  // The choice is remembered in this browser.
  const FOLD_KEY = 'jcf:admin:drawRequestsOpen';
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    try { if (window.localStorage.getItem(FOLD_KEY) === '1') setExpanded(true); } catch { /* ignore */ }
  }, []);
  function toggle() {
    setExpanded(v => {
      try { window.localStorage.setItem(FOLD_KEY, v ? '0' : '1'); } catch { /* ignore */ }
      return !v;
    });
  }

  if (pending.length === 0) return null;

  function openFor(r: DrawRequestRow, m: 'approve' | 'decline' | 'update' | 'record') {
    setReq(r); setMode(m); setErr('');
    setDate(todayIso()); setAmount(String(m === 'record' && r.approved_amount != null ? r.approved_amount : r.amount));
    setMethod(m === 'record' ? 'Wire' : '');
    setNote(r.note ? r.note.slice(0, 200) : '');
    setLedger('');
    setMessage(m === 'update' ? REVIEWING_MESSAGE : ''); setNotify(hasEmail);
  }

  async function submit() {
    if (!req || !mode) return;
    setErr('');
    if (mode === 'update' && !message.trim()) { setErr('Please write the message to send.'); return; }
    if (mode === 'record' && !date) { setErr('Please enter the draw date.'); return; }
    if ((mode === 'approve' || mode === 'record') && !(Number(amount) > 0)) { setErr('Amount must be greater than zero.'); return; }
    setBusy(true);
    const fd = new FormData();
    fd.set('draw_date', date); fd.set('amount', amount); fd.set('method', method);
    fd.set('note', note); fd.set('message', message); fd.set('notify', notify ? '1' : '');
    if (mode === 'record' && ledgers.length) fd.set('ledger_id', ledger);
    const res = mode === 'approve' ? await approveDrawRequest(req.id, fd)
      : mode === 'record' ? await recordDrawFromRequest(req.id, fd)
      : mode === 'decline' ? await declineDrawRequest(req.id, fd)
      : await sendDrawRequestUpdate(req.id, fd);
    setBusy(false);
    if (!res.ok) { setErr(res.error || 'That did not work.'); return; }
    setMode(null); setReq(null);
    setDone(res.message || 'Done.');
    router.refresh();
  }

  const over = (mode === 'approve' || mode === 'record') && Number(amount) > available + 0.005;

  return (
    <section className="card" style={{ borderColor: '#E9D6AE', marginBottom: 16, padding: expanded ? undefined : '12px 20px' }}
      aria-label="Draw requests waiting">
      <button type="button" onClick={toggle} aria-expanded={expanded}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', width: '100%',
          background: 'none', border: 0, padding: 0, margin: 0, cursor: 'pointer', textAlign: 'left',
          font: 'inherit', color: 'inherit',
        }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"
          style={{ flex: 'none', transition: 'transform .15s', transform: expanded ? 'rotate(90deg)' : 'none' }}>
          <path d="M9 6l6 6-6 6" />
        </svg>
        <b style={{ fontSize: 16, color: 'var(--navy)' }}>Draw {pending.length === 1 ? 'request' : 'requests'} waiting</b>
        <span className="count">{pending.length}</span>
        {!expanded && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 14 }}>
            <b style={{ fontVariantNumeric: 'tabular-nums' }}>
              {money(pending.reduce((t, r) => t + Number(r.status === 'approved' && r.approved_amount != null ? r.approved_amount : r.amount), 0))}
            </b>
            {pending.length === 1 && <span className={drawRequestChip(pending[0].status)}>{drawRequestStatusLabel(pending[0])}</span>}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{expanded ? 'Hide' : 'Show'}</span>
      </button>
      {expanded && <div style={{ marginTop: 12 }} />}
      {expanded && pending.map(r => (
        <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 0', borderTop: '1px solid var(--hair)' }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <b style={{ fontSize: 16, fontVariantNumeric: 'tabular-nums' }}>
              {money(awaitingDraw(r) && r.approved_amount != null ? r.approved_amount : r.amount)}
            </b>
            <span className="muted" style={{ fontSize: 13 }}>
              {' '}· requested {fmtDateTime(r.requested_at)}
              {awaitingDraw(r) && r.approved_amount != null && Math.abs(Number(r.approved_amount) - Number(r.amount)) > 0.005
                ? ` (asked for ${money(r.amount)})` : ''}
            </span>
            {' '}<span className={drawRequestChip(r.status)} style={{ marginLeft: 6 }}>{drawRequestStatusLabel(r)}</span>
            {awaitingDraw(r) && <span className="chip" style={{ marginLeft: 6 }}>Draw not recorded yet</span>}
            {r.note && <div style={{ fontSize: 14, marginTop: 4, overflowWrap: 'anywhere' }}>{r.note}</div>}
            {r.decision_note && (
              <div className="alert info" style={{ margin: '8px 0 0', overflowWrap: 'anywhere' }}>
                <b>{r.status === 'approved' ? 'Message sent with the approval:' : 'Update sent to the borrower:'}</b> {r.decision_note}
              </div>
            )}
            {requestWires[r.id]?.is_new && (
              <div style={{ marginTop: 8 }}>
                <WireConfirm requestId={r.id} wire={requestWires[r.id]} canEdit={canEdit} />
              </div>
            )}
          </div>
          {canEdit && awaitingDraw(r) ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <SendToLenderButton requestId={r.id} amount={Number(r.approved_amount ?? r.amount)} lenderName={lenderName} lenderEmails={lenderEmails}
                {...lenderWireProps(r.id, requestWires)} />
              <button className="btn" type="button" onClick={() => openFor(r, 'record')}>Record draw</button>
            </div>
          ) : canEdit ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <SendToLenderButton requestId={r.id} amount={Number(r.amount)} lenderName={lenderName} lenderEmails={lenderEmails}
                {...lenderWireProps(r.id, requestWires)} />
              <button className="btn secondary" type="button" onClick={() => openFor(r, 'update')}>Send update</button>
              <button className="btn secondary" type="button" onClick={() => openFor(r, 'decline')}>Decline</button>
              <button className="btn" type="button" onClick={() => openFor(r, 'approve')}>Approve</button>
            </div>
          ) : (
            <span className="muted" style={{ fontSize: 13 }}>An admin can reply, approve or decline</span>
          )}
        </div>
      ))}

      <Modal open={!!mode} onClose={() => !busy && setMode(null)}
        title={mode === 'approve' ? 'Approve draw request' : mode === 'record' ? 'Record the draw' : mode === 'decline' ? 'Decline draw request' : 'Send an update to the borrower'}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {req && mode === 'record' ? (
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              Do this once the money has gone out. It adds the draw to the loan, so the balance and interest
              start from the draw date. Approved for <b>{money(req.approved_amount ?? req.amount)}</b>;
              {' '}{money(available)} is left to draw on this loan.
            </p>
          ) : req && (
            <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
              Borrower asked for <b>{money(req.amount)}</b>. {money(available)} is left to draw on this loan.
              {mode === 'approve' && ' Approving does not add a draw to the loan yet; you record it once the money goes out.'}
            </p>
          )}
          {mode === 'approve' && (
            <>
              <div className="field-wrap">
                <label>Approved amount</label>
                <input className="field" type="number" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
              </div>
              {over && <div className="alert error" style={{ margin: 0 }}>This is more than is left to draw ({money(available)}). You can still approve it.</div>}
            </>
          )}
          {mode === 'record' && (
            <>
              <div className="field-wrap">
                <label>Draw date</label>
                <input className="field" type="date" value={date} onChange={e => setDate(e.target.value)} />
              </div>
              <div className="field-wrap">
                <label>Amount</label>
                <input className="field" type="number" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
              </div>
              {over && <div className="alert error" style={{ margin: 0 }}>This is more than is left to draw ({money(available)}). You can still record it.</div>}
              <div className="field-wrap">
                <label>Method</label>
                <input className="field" value={method} onChange={e => setMethod(e.target.value)} placeholder="Wire, check…" />
              </div>
              {ledgers.length > 0 && (
                <div className="field-wrap">
                  <label>Sent from</label>
                  <select className="field" value={ledger} onChange={e => setLedger(e.target.value)}>
                    <option value="">Not from a ledger</option>
                    {ledgers.map(l => <option key={l.id} value={l.id}>{l.name} ledger (deduct it there)</option>)}
                  </select>
                </div>
              )}
              <div className="field-wrap">
                <label>Note on the draw</label>
                <input className="field" value={note} onChange={e => setNote(e.target.value)} placeholder="Optional" />
              </div>
            </>
          )}
          {mode !== 'record' && (<>
          <div className="field-wrap">
            <label>{mode === 'approve' ? 'Message to the borrower (optional)'
              : mode === 'decline' ? 'Reason (shown to the borrower, optional)'
              : 'Message (shown on the borrower\u2019s portal)'}</label>
            <textarea className="field" rows={mode === 'update' ? 4 : 3} maxLength={1000} value={message} onChange={e => setMessage(e.target.value)} />
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, opacity: hasEmail ? 1 : 0.6 }}>
            <input type="checkbox" checked={notify && hasEmail} disabled={!hasEmail} onChange={e => setNotify(e.target.checked)} />
            {hasEmail ? 'Email the borrower' : 'No borrower email on file, so no email will be sent'}
          </label>
          </>)}
          {err && <div className="alert error" style={{ margin: 0 }}>{err}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
            <button className="btn secondary" type="button" disabled={busy} onClick={() => setMode(null)}>Cancel</button>
            <button className={`btn${mode === 'decline' ? ' danger' : ''}`} type="button" disabled={busy} onClick={submit}>
              {busy ? 'Saving…' : mode === 'approve' ? 'Approve' : mode === 'record' ? 'Add draw to the loan' : mode === 'decline' ? 'Decline request' : 'Send update'}
            </button>
          </div>
        </div>
      </Modal>
      <AlertDialog open={!!done} title="Done" message={done || ''} tone="success" onClose={() => setDone(null)} />
    </section>
  );
}

/** Every request on the loan, oldest first, for the Draws tab. */
export function DrawRequestHistory({
  requests, canEdit = false, lenderName = null, lenderEmails = [], requestWires = {},
}: {
  requests: DrawRequestRow[]; canEdit?: boolean; lenderName?: string | null; lenderEmails?: string[];
  requestWires?: Record<string, RequestWire>;
}) {
  // Folded by default, like the waiting box; the choice is remembered here.
  const FOLD_KEY = 'jcf:admin:drawRequestHistoryOpen';
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    try { if (window.localStorage.getItem(FOLD_KEY) === '1') setExpanded(true); } catch { /* ignore */ }
  }, []);
  function toggle() {
    setExpanded(v => {
      try { window.localStorage.setItem(FOLD_KEY, v ? '0' : '1'); } catch { /* ignore */ }
      return !v;
    });
  }

  if (requests.length === 0) return null;
  const list = [...requests].sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  const approvedTotal = list.reduce((t, r) => t + (r.status === 'approved' ? Number(r.approved_amount ?? 0) : 0), 0);
  return (
    <>
      <button type="button" onClick={toggle} aria-expanded={expanded}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', width: '100%',
          margin: '24px 0 10px', padding: 0, background: 'none', border: 0, cursor: 'pointer',
          textAlign: 'left', font: 'inherit', color: 'inherit',
        }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"
          style={{ flex: 'none', transition: 'transform .15s', transform: expanded ? 'rotate(90deg)' : 'none' }}>
          <path d="M9 6l6 6-6 6" />
        </svg>
        <b style={{ fontSize: 16, color: 'var(--navy)' }}>Draw requests from the borrower</b>
        <span className="count">{list.length}</span>
        {!expanded && approvedTotal > 0 && (
          <span className="muted" style={{ fontSize: 13.5 }}>{money(approvedTotal)} approved</span>
        )}
        <span style={{ flex: 1 }} />
        <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{expanded ? 'Hide' : 'Show'}</span>
      </button>
      {expanded && (
      <div className="tablescroll">
        <table className="bordered">
          <thead><tr><th>Requested</th><th>Status</th><th>For</th><th>Reply</th><th className="num">Asked</th><th className="num">Approved</th>{canEdit && <th></th>}</tr></thead>
          <tbody>
            {list.map(r => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.requested_at)}</td>
                <td>
                  <span className={drawRequestChip(r.status)}>{drawRequestStatusLabel(r)}</span>
                  {canEdit && awaitingDraw(r) && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Draw not recorded yet</div>}
                </td>
                <td style={{ minWidth: 180 }}>{r.note || ''}</td>
                <td style={{ minWidth: 140 }}>{r.decision_note || ''}</td>
                <td className="num">{money(r.amount)}</td>
                <td className="num">{r.approved_amount != null ? money(r.approved_amount) : ''}</td>
                {canEdit && (
                  <td className="num">
                    {r.status === 'approved' && (
                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                        {requestWires[r.id]?.is_new && !requestWires[r.id].confirmed_at && (
                          <WireConfirm requestId={r.id} wire={requestWires[r.id]} canEdit={canEdit} />
                        )}
                        <SendToLenderButton small requestId={r.id}
                          amount={Number(r.approved_amount ?? r.amount)} lenderName={lenderName} lenderEmails={lenderEmails}
                          {...lenderWireProps(r.id, requestWires)} />
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}

'use server';

import { revalidatePath } from 'next/cache';
import { run } from '@/lib/result';
import { serverClient, serviceClient } from '@/lib/supabase-server';
import { sendMail, brandShell, button, BRAND } from '@/lib/mailer';
import { logActivity } from '@/lib/activity';
import { latestTrustedWire, isTrusted } from '@/lib/draw-wires';
import { lenderDrawEmailBody } from '@/lib/draw-emails';
import { money, fmtDate, shortAddress } from '@/lib/format';
import { setLedgerLink, ledgerChoice } from '@/lib/title-ledger-links';

/**
 * Draw requests: a borrower asks for a construction draw from the portal, an
 * admin approves or declines it. Approving does not touch the loan's
 * balance: the draw itself (the same row "Add draw" writes) is recorded
 * separately with "Record draw" once the money actually goes out. Every action returns { ok, error } via run().
 *
 * Borrowers have no write access to draw_requests in the database. Their two
 * actions first read the loan AS THE BORROWER, so row level security decides
 * whether it is theirs, and only then write with the service client.
 */

const esc = (v: unknown) =>
  String(v ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));

function cents(v: unknown): number {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

function site(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
}

/** Where new-request alerts go. */
function teamInbox(): string {
  return process.env.DRAW_REQUEST_NOTIFY_EMAIL || BRAND.email;
}

/** Email never decides whether the request was saved; a failure is logged. */
async function trySend(opts: Parameters<typeof sendMail>[0]): Promise<boolean> {
  try { await sendMail(opts); return true; }
  catch (e) { console.error('[draw-requests] email not sent:', e instanceof Error ? e.message : e); return false; }
}

async function requireAdmin() {
  const supabase = serverClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'admin') throw new Error('Admin only');
  return { supabase, userId: user.id };
}

// ---------------------------------------------------------------- borrower

export async function requestDraw(loanId: string, form: FormData) {
  return run(async () => {
    const supabase = serverClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');

    // Read as the borrower: if this comes back, the loan is theirs.
    const { data: loan } = await supabase.from('loan_summary')
      .select('loan_id, loan_number, property, status, remaining_draw, borrower_name, borrower_id, paid_off_date')
      .eq('loan_id', loanId).maybeSingle();
    if (!loan) throw new Error('We could not find that loan on your account.');
    if (loan.status !== 'active' || loan.paid_off_date) throw new Error('Draws can only be requested on an active loan.');

    const amount = cents(form.get('amount'));
    const note = String(form.get('note') || '').trim();
    const available = Number(loan.remaining_draw || 0);

    if (!(amount > 0)) throw new Error('Please enter the amount you need.');
    if (amount > available + 0.005) {
      throw new Error(`That is more than is left to draw on this loan (${money(available)}).`);
    }
    if (!note) throw new Error('Please tell us briefly what the draw is for.');
    if (note.length > 1000) throw new Error('Please keep the description under 1,000 characters.');

    // Wiring: the same as the borrower's last trusted instructions, or new
    // ones that an admin must confirm by phone before they reach a lender.
    const svc = serviceClient();
    const previous = await latestTrustedWire(svc, loan.borrower_id);
    const useNewWire = String(form.get('wire_choice') || '') === 'new' || !previous;
    const newWire = useNewWire ? String(form.get('wire') || '').trim() : '';
    if (useNewWire && !newWire) throw new Error('Please enter your wiring instructions (bank name, ABA routing number, account name and number).');
    if (newWire.length > 2000) throw new Error('Please keep the wiring instructions under 2,000 characters.');

    const { data: pending } = await supabase.from('draw_requests')
      .select('amount').eq('loan_id', loanId).eq('status', 'pending').limit(1);
    if (pending && pending.length) {
      throw new Error(`You already have a request for ${money(pending[0].amount)} waiting for review. Please wait for it, or cancel it to send a new one.`);
    }

    const { data: created, error } = await svc.from('draw_requests').insert({
      loan_id: loanId, amount, note, status: 'pending', requested_by: user.id,
    }).select('id').single();
    if (error) throw new Error(error.message);
    {
      const { error: wireErr } = await svc.from('draw_request_wires').insert(newWire
        ? { request_id: created.id, instructions: newWire, is_new: true }
        : { request_id: created.id, instructions: previous!.instructions, is_new: false });
      if (wireErr) {
        // Never leave a request behind that silently lost its wiring.
        await svc.from('draw_requests').delete().eq('id', created.id);
        throw new Error('Your request could not be saved. Please try again.');
      }
    }

    await logActivity('draw_requested', loanId, user.id, `${money(amount)} requested`);

    const link = `${site()}/admin/loans/${loanId}`;
    await trySend({
      to: teamInbox(),
      replyTo: user.email || undefined,
      subject: `Draw request: ${money(amount)} on ${loan.loan_number}`,
      html: brandShell(`
        <h2 style="margin:0 0 12px;color:#04162A;font-size:18px">New draw request</h2>
        <p style="margin:0 0 14px;line-height:1.6">
          <b>${esc(loan.borrower_name)}</b> asked for a draw of <b>${esc(money(amount))}</b>
          on loan ${esc(loan.loan_number)} (${esc(shortAddress(loan.property))}).
        </p>
        <p style="margin:0 0 6px;line-height:1.6"><b>What it is for:</b> ${esc(note)}</p>
        <p style="margin:0 0 6px;line-height:1.6"><b>Left to draw before this:</b> ${esc(money(available))}</p>
        <p style="margin:0 0 18px;line-height:1.6"><b>Wiring:</b> ${newWire
          ? '<span style="color:#A12A22;font-weight:700">New wiring instructions sent. Confirm them with the borrower by phone before they go to the lender.</span>'
          : 'Same as the borrower\u2019s last draw.'}</p>
        ${button(link, 'Review the request')}
      `),
    });

    revalidatePath('/portal');
    revalidatePath('/admin');
    return { message: 'Your draw request was sent. We will email you once it has been reviewed.' };
  });
}

export async function cancelDrawRequest(requestId: string) {
  return run(async () => {
    const supabase = serverClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not signed in');

    // Visible to the borrower only if it is on one of their loans.
    const { data: req } = await supabase.from('draw_requests')
      .select('id, loan_id, amount, status').eq('id', requestId).maybeSingle();
    if (!req) throw new Error('We could not find that request.');
    if (req.status !== 'pending') throw new Error('This request has already been reviewed, so it can no longer be cancelled.');

    const { data: done, error } = await serviceClient().from('draw_requests')
      .update({ status: 'cancelled', decided_at: new Date().toISOString(), decided_by: user.id })
      .eq('id', requestId).eq('status', 'pending').select('id');
    if (error) throw new Error(error.message);
    if (!done?.length) throw new Error('This request has already been reviewed, so it can no longer be cancelled.');

    await logActivity('draw_request_cancelled', req.loan_id, user.id, `${money(req.amount)} request cancelled`);
    revalidatePath('/portal');
    revalidatePath('/admin');
    return { message: 'Your request was cancelled.' };
  });
}

// ---------------------------------------------------------------- admin

/** The request, the loan and who to tell, for an admin decision. */
async function loadForDecision(supabase: ReturnType<typeof serverClient>, requestId: string) {
  const { data: req } = await supabase.from('draw_requests')
    .select('id, loan_id, amount, status').eq('id', requestId).maybeSingle();
  if (!req) throw new Error('That draw request no longer exists.');
  if (req.status !== 'pending') throw new Error('This request has already been handled. Refresh the page to see its status.');
  const { data: loan } = await supabase.from('loan_summary')
    .select('loan_id, loan_number, property, borrower_name, borrower_email, remaining_draw')
    .eq('loan_id', req.loan_id).maybeSingle();
  if (!loan) throw new Error('Loan not found.');
  return { req, loan };
}

function firstName(name: string | null | undefined): string {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

/**
 * A message to the borrower while the request is still waiting, e.g. "we are
 * reviewing it". The request stays pending; the borrower sees the latest
 * message on their portal (it is replaced by the final reply once the request
 * is approved or declined) and, if ticked, gets it by email.
 */
export async function sendDrawRequestUpdate(requestId: string, form: FormData) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { req, loan } = await loadForDecision(supabase, requestId);

    const message = String(form.get('message') || '').trim();
    const notify = String(form.get('notify') || '') === '1';
    if (!message) throw new Error('Please write the message to send.');
    if (message.length > 1000) throw new Error('Please keep the message under 1,000 characters.');

    const { data: done, error } = await supabase.from('draw_requests')
      .update({ decision_note: message })
      .eq('id', requestId).eq('status', 'pending').select('id');
    if (error) throw new Error(error.message);
    if (!done?.length) throw new Error('This request has already been handled. Refresh the page to see its status.');

    await logActivity('draw_request_updated', req.loan_id, userId, `Update on ${money(req.amount)} request`);

    let emailed = false;
    if (notify && loan.borrower_email) {
      emailed = await trySend({
        to: loan.borrower_email,
        subject: `Update on your draw request — ${shortAddress(loan.property)}`,
        html: brandShell(`
          <p style="margin:0 0 14px;line-height:1.6">Hi ${esc(firstName(loan.borrower_name))},</p>
          <p style="margin:0 0 14px;line-height:1.6">
            An update on your draw request of <b>${esc(money(req.amount))}</b>
            on ${esc(shortAddress(loan.property))} (loan ${esc(loan.loan_number)}):
          </p>
          <p style="margin:0 0 18px;line-height:1.6;padding:10px 14px;background:#F7F9FC;border-radius:8px">${esc(message)}</p>
          ${button(`${site()}/portal`, 'View your loan')}
        `),
      });
    }

    revalidatePath(`/admin/loans/${req.loan_id}`);
    revalidatePath('/portal');
    return {
      message: 'Update saved. The borrower will see it on their portal.'
        + (notify ? (emailed ? ' They were also emailed.' : ' The email to the borrower could not be sent.') : ''),
    };
  });
}

/**
 * Email the lender a draw request so they can fund it. Nothing about the
 * request changes; the send is recorded in the activity log. Works while the
 * request is waiting and after it is approved.
 */
export async function sendDrawRequestToLender(requestId: string, form: FormData) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();

    const { data: req } = await supabase.from('draw_requests')
      .select('id, loan_id, amount, note, status, requested_at, approved_amount').eq('id', requestId).maybeSingle();
    if (!req) throw new Error('That draw request no longer exists.');
    if (req.status === 'declined' || req.status === 'cancelled') {
      throw new Error('This request was declined or cancelled, so there is nothing to send to the lender.');
    }
    const { data: loan } = await supabase.from('loan_summary')
      .select('loan_id, loan_number, property, borrower_name, entity_name, is_entity, lender_name, loan_amount, acquisition, total_disbursed, remaining_draw')
      .eq('loan_id', req.loan_id).maybeSingle();
    if (!loan) throw new Error('Loan not found.');

    const to = Array.from(new Set(String(form.get('to') || '')
      .split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean)));
    if (to.length === 0) throw new Error('Please enter the lender\u2019s email address.');
    const bad = to.filter(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (bad.length) throw new Error(`That email address does not look right: ${bad.join(', ')}`);
    if (to.length > 10) throw new Error('Please send to 10 addresses or fewer.');
    const message = String(form.get('message') || '').trim();
    if (message.length > 2000) throw new Error('Please keep the message under 2,000 characters.');
    // The request's own wiring, never typed in here. New instructions must
    // have been confirmed by phone first.
    const { data: storedWire } = await supabase.from('draw_request_wires')
      .select('instructions, is_new, confirmed_at').eq('request_id', requestId).maybeSingle();
    if (storedWire && !isTrusted(storedWire)) {
      throw new Error('The borrower sent new wiring instructions with this request. Call them to confirm the details, click Confirmed by phone, then send.');
    }
    const wire = storedWire?.instructions?.trim() || '';
    // Construction draws only: total paid out less what was funded at closing.
    const constructionDrawn = Math.max(0, Number(loan.total_disbursed || 0) - Number(loan.acquisition || 0));

    const { data: me } = await supabase.from('profiles').select('email, full_name').eq('id', userId).maybeSingle();

    const approved = req.status === 'approved' && req.approved_amount != null;
    const amount = approved ? Number(req.approved_amount) : Number(req.amount);
    const html = brandShell(lenderDrawEmailBody({
      amount, requestedAmount: Number(req.amount), approved, requestedAt: req.requested_at, note: req.note,
      message, wire, loanNumber: String(loan.loan_number), property: String(loan.property || ''),
      borrower: loan.is_entity && loan.entity_name ? `${loan.entity_name} (${loan.borrower_name})` : String(loan.borrower_name || ''),
      loanAmount: Number(loan.loan_amount), constructionDrawn, constructionLeft: Number(loan.remaining_draw),
    }));

    await sendMail({
      to: to.join(', '),
      replyTo: me?.email || undefined,
      subject: `Draw request ${money(amount)} — ${loan.loan_number}, ${shortAddress(loan.property)}`,
      html,
    });

    await logActivity('draw_request_sent_to_lender', req.loan_id, userId,
      `${money(amount)} request sent to ${to.join(', ')}`);
    revalidatePath(`/admin/loans/${req.loan_id}`);
    return { message: `Sent to ${to.join(', ')}.` };
  });
}

/**
 * An admin has phoned the borrower and confirmed the new wiring instructions
 * sent with a draw request. From then on they are trusted: included in the
 * lender email, and offered to the borrower as "same as my last draw".
 */
export async function confirmDrawRequestWire(requestId: string) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { data: wire } = await supabase.from('draw_request_wires')
      .select('request_id, instructions, confirmed_at').eq('request_id', requestId).maybeSingle();
    if (!wire) throw new Error('This request has no new wiring instructions to confirm.');
    const { data: req } = await supabase.from('draw_requests')
      .select('loan_id').eq('id', requestId).maybeSingle();
    if (!req) throw new Error('That draw request no longer exists.');

    if (!wire.confirmed_at) {
      const { error } = await supabase.from('draw_request_wires')
        .update({ confirmed_by: userId, confirmed_at: new Date().toISOString() }).eq('request_id', requestId);
      if (error) throw new Error(error.message);
    }

    await logActivity('draw_request_wire_confirmed', req.loan_id, userId, 'New wiring confirmed by phone');
    revalidatePath(`/admin/loans/${req.loan_id}`);
    return { message: 'Wiring confirmed. It will be included when you send this request to the lender, and the borrower can pick it as \u201csame as my last draw\u201d next time.' };
  });
}

export async function approveDrawRequest(requestId: string, form: FormData) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { req, loan } = await loadForDecision(supabase, requestId);

    const amount = cents(form.get('amount'));
    const message = String(form.get('message') || '').trim() || null;
    const notify = String(form.get('notify') || '') === '1';

    if (!(amount > 0)) throw new Error('Approved amount must be greater than zero.');

    // Approval only. No draw is added to the loan here, so balances and
    // interest are unchanged until "Record draw" is used.
    const { data: done, error } = await supabase.from('draw_requests').update({
      status: 'approved', approved_amount: amount,
      decided_by: userId, decided_at: new Date().toISOString(), decision_note: message,
    }).eq('id', requestId).eq('status', 'pending').select('id');
    if (error) throw new Error(error.message);
    if (!done?.length) throw new Error('This request has already been handled. Refresh the page to see its status.');

    await logActivity('draw_request_approved', req.loan_id, userId, `${money(amount)} approved`);

    let emailed = false;
    if (notify && loan.borrower_email) {
      const changed = Math.abs(amount - Number(req.amount)) > 0.005;
      emailed = await trySend({
        to: loan.borrower_email,
        subject: `Your draw request was approved — ${shortAddress(loan.property)}`,
        html: brandShell(`
          <p style="margin:0 0 14px;line-height:1.6">Hi ${esc(firstName(loan.borrower_name))},</p>
          <p style="margin:0 0 14px;line-height:1.6">
            Good news: your draw request on ${esc(shortAddress(loan.property))} (loan ${esc(loan.loan_number)})
            was approved for <b>${esc(money(amount))}</b>${changed ? ` (you asked for ${esc(money(req.amount))})` : ''}.
          </p>
          ${message ? `<p style="margin:0 0 14px;line-height:1.6;padding:10px 14px;background:#F7F9FC;border-radius:8px">${esc(message)}</p>` : ''}
          ${button(`${site()}/portal`, 'View your loan')}
        `),
      });
    }

    revalidatePath(`/admin/loans/${req.loan_id}`);
    revalidatePath('/admin');
    revalidatePath('/portal');
    return {
      message: `Approved for ${money(amount)}. No draw was added to the loan yet: click Record draw once the money goes out.`
        + (notify ? (emailed ? ' The borrower was emailed.' : ' The email to the borrower could not be sent.') : ''),
    };
  });
}

/**
 * The money for an approved request has gone out: record it as an ordinary
 * construction draw (the same row "Add draw" writes) and link it to the
 * request, so it is never recorded twice.
 */
export async function recordDrawFromRequest(requestId: string, form: FormData) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { data: req } = await supabase.from('draw_requests')
      .select('id, loan_id, status, draw_id').eq('id', requestId).maybeSingle();
    if (!req) throw new Error('That draw request no longer exists.');
    if (req.status !== 'approved') throw new Error('Only an approved request can be recorded as a draw.');
    if (req.draw_id) throw new Error('A draw has already been recorded for this request. Refresh the page to see it.');

    const drawDate = String(form.get('draw_date') || '').trim();
    const amount = cents(form.get('amount'));
    const method = String(form.get('method') || '').trim() || null;
    const note = String(form.get('note') || '').trim() || null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) throw new Error('Please enter the draw date.');
    if (!(amount > 0)) throw new Error('Draw amount must be greater than zero.');

    const { data: draw, error: drawErr } = await supabase.from('draws').insert({
      loan_id: req.loan_id, draw_date: drawDate, description: 'Construction Draw', method, note, amount,
    }).select('id').single();
    if (drawErr) throw new Error(drawErr.message);

    const { data: linked, error } = await supabase.from('draw_requests')
      .update({ draw_id: draw.id }).eq('id', requestId).is('draw_id', null).select('id');
    if (error || !linked?.length) {
      // Someone recorded it in the meantime (or the write failed): take the
      // draw back out so it is never on the loan twice.
      await supabase.from('draws').delete().eq('id', draw.id);
      throw new Error(error?.message || 'A draw has already been recorded for this request. Refresh the page to see it.');
    }
    await setLedgerLink(supabase, req.loan_id, { kind: 'draw', drawId: draw.id }, ledgerChoice(form));
    revalidatePath('/admin/ledger');

    await logActivity('draw_added', req.loan_id, userId, `${money(amount)} dated ${drawDate}`);
    revalidatePath(`/admin/loans/${req.loan_id}`);
    revalidatePath('/admin');
    revalidatePath('/portal');
    return { message: `Recorded. A ${money(amount)} draw dated ${fmtDate(drawDate)} was added to the loan.` };
  });
}

export async function declineDrawRequest(requestId: string, form: FormData) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { req, loan } = await loadForDecision(supabase, requestId);

    const reason = String(form.get('message') || '').trim() || null;
    const notify = String(form.get('notify') || '') === '1';

    const { data: done, error } = await supabase.from('draw_requests').update({
      status: 'declined', decided_by: userId, decided_at: new Date().toISOString(), decision_note: reason,
    }).eq('id', requestId).eq('status', 'pending').select('id');
    if (error) throw new Error(error.message);
    if (!done?.length) throw new Error('This request has already been handled. Refresh the page to see its status.');

    await logActivity('draw_request_declined', req.loan_id, userId, `${money(req.amount)} declined`);

    let emailed = false;
    if (notify && loan.borrower_email) {
      emailed = await trySend({
        to: loan.borrower_email,
        subject: `About your draw request — ${shortAddress(loan.property)}`,
        html: brandShell(`
          <p style="margin:0 0 14px;line-height:1.6">Hi ${esc(firstName(loan.borrower_name))},</p>
          <p style="margin:0 0 14px;line-height:1.6">
            We were not able to approve your draw request of <b>${esc(money(req.amount))}</b>
            on ${esc(shortAddress(loan.property))} (loan ${esc(loan.loan_number)}) at this time.
          </p>
          ${reason ? `<p style="margin:0 0 14px;line-height:1.6;padding:10px 14px;background:#F7F9FC;border-radius:8px">${esc(reason)}</p>` : ''}
          <p style="margin:0 0 18px;line-height:1.6">Please call us at ${esc(BRAND.phone)} or reply to this email with any questions.</p>
          ${button(`${site()}/portal`, 'View your loan')}
        `),
      });
    }

    revalidatePath(`/admin/loans/${req.loan_id}`);
    revalidatePath('/admin');
    revalidatePath('/portal');
    return {
      message: 'Request declined.'
        + (notify ? (emailed ? ' The borrower was emailed.' : ' The email to the borrower could not be sent.') : ''),
    };
  });
}

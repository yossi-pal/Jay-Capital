'use server';

import { revalidatePath } from 'next/cache';
import { run } from '@/lib/result';
import { serverClient } from '@/lib/supabase-server';

/**
 * Ledger (money held at title). Admins add, edit and delete; staff can view.
 * Row level security in migration 032 enforces the same rule in the database.
 * A record only: nothing here touches loans, draws, payments or statements.
 */

const PATH = '/admin/ledger';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SOURCES = ['closing', 'draw', 'payoff'] as const;

async function requireAdmin() {
  const supabase = serverClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'admin') throw new Error('Admin only');
  return { supabase, userId: user.id };
}

function parseAmount(v: string): number {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
  return Math.round(n * 100) / 100;
}

function friendlyDb(e: any): never {
  const msg = String(e?.message ?? '');
  if (/title_ledger/.test(msg) && /does not exist|schema cache/i.test(msg)) {
    throw new Error('The Ledger has not been switched on in the database yet.');
  }
  if (/title_ledger_entries_source_uniq|duplicate key/i.test(msg)) {
    throw new Error('That portal item is already in this ledger.');
  }
  throw e;
}

/* ---------------- ledgers ---------------- */

export interface LedgerInput { name: string; lenderId: string; suggestFrom: string }

function cleanLedger(input: LedgerInput) {
  const name = String(input.name || '').trim();
  const lender_id = String(input.lenderId || '').trim() || null;
  const suggest_from = String(input.suggestFrom || '').trim() || null;
  if (!name) throw new Error('Please give the ledger a name.');
  if (name.length > 120) throw new Error('Please keep the name under 120 characters.');
  if (suggest_from && !DAY.test(suggest_from)) throw new Error('Please choose a valid date, or leave it empty.');
  return { name, lender_id, suggest_from };
}

export async function createLedger(input: LedgerInput) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { data, error } = await supabase.from('title_ledgers')
      .insert({ ...cleanLedger(input), created_by: userId }).select('id').single();
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'Ledger created.', data: data?.id as string };
  });
}

export async function updateLedger(id: string, input: LedgerInput) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase.from('title_ledgers').update(cleanLedger(input)).eq('id', id).select('id');
    if (error) friendlyDb(error);
    if (!data?.length) throw new Error('That ledger could not be found. It may have been deleted.');
    revalidatePath(PATH);
    return { message: 'Ledger settings saved.' };
  });
}

export async function deleteLedger(id: string) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { count, error: cErr } = await supabase.from('title_ledger_entries')
      .select('id', { count: 'exact', head: true }).eq('ledger_id', id).eq('ignored', false);
    if (cErr) friendlyDb(cErr);
    if (count) throw new Error('This ledger still has lines. Delete its lines first, so nothing is lost by accident.');
    const { error } = await supabase.from('title_ledgers').delete().eq('id', id);
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'Ledger deleted.' };
  });
}

/* ---------------- lines ---------------- */

export interface EntryInput {
  date: string;
  description: string;
  direction: string;
  amount: string;
  note: string;
  loanId: string;
  /** Only when adding a line offered from the portal. */
  source?: string;
  sourceId?: string;
}

function cleanEntry(input: EntryInput) {
  const entry_date = String(input.date || '').trim() || null;
  const description = String(input.description || '').trim();
  const direction = String(input.direction || '');
  const amount = parseAmount(input.amount);
  const note = String(input.note || '').trim() || null;
  const loan_id = String(input.loanId || '').trim() || null;

  if (entry_date && !DAY.test(entry_date)) throw new Error('Please choose a valid date, or leave it empty.');
  if (!description) throw new Error('Please enter a description.');
  if (description.length > 300) throw new Error('Please keep the description under 300 characters.');
  if (!['in', 'out', 'set'].includes(direction)) throw new Error('Please choose Money in, Money out or Balance check.');
  if (!Number.isFinite(amount)) throw new Error('Please enter the amount.');
  if (direction !== 'set' && amount <= 0) throw new Error('Please enter an amount greater than zero.');
  if (Math.abs(amount) >= 1e12) throw new Error('That amount is too large.');
  if (note && note.length > 1000) throw new Error('Please keep the note under 1,000 characters.');
  return { entry_date, description, direction, amount, note, loan_id };
}

async function nextPosition(supabase: ReturnType<typeof serverClient>, ledgerId: string) {
  const { data, error } = await supabase.from('title_ledger_entries')
    .select('position').eq('ledger_id', ledgerId).order('position', { ascending: false }).limit(1);
  if (error) friendlyDb(error);
  return (data?.[0]?.position ?? 0) + 1;
}

export async function addEntry(ledgerId: string, input: EntryInput) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const row = cleanEntry(input);
    const source = input.source && (SOURCES as readonly string[]).includes(input.source) ? input.source : null;
    const source_id = source ? String(input.sourceId || '') || null : null;
    if (source && !source_id) throw new Error('That portal item could not be identified. Refresh the page and try again.');
    // Adding an item that was skipped earlier replaces the skip.
    if (source) {
      const { error } = await supabase.from('title_ledger_entries').delete()
        .eq('ledger_id', ledgerId).eq('source', source).eq('source_id', source_id).eq('ignored', true);
      if (error) friendlyDb(error);
    }
    const position = await nextPosition(supabase, ledgerId);
    const { error } = await supabase.from('title_ledger_entries').insert({
      ...row, ledger_id: ledgerId, position, source, source_id: source ? source_id : null, created_by: userId,
    });
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'Line added.' };
  });
}

export async function updateEntry(id: string, input: EntryInput) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase.from('title_ledger_entries')
      .update(cleanEntry(input)).eq('id', id).eq('ignored', false).select('id');
    if (error) friendlyDb(error);
    if (!data?.length) throw new Error('That line could not be found. It may have been deleted.');
    revalidatePath(PATH);
    return { message: 'Line updated.' };
  });
}

export async function deleteEntry(id: string) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { error } = await supabase.from('title_ledger_entries').delete().eq('id', id);
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'Line deleted.' };
  });
}

/** Swap a line with the one above or below it. */
export async function moveEntry(id: string, dir: 'up' | 'down') {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { data: me, error } = await supabase.from('title_ledger_entries')
      .select('id, ledger_id, position').eq('id', id).single();
    if (error || !me) throw new Error('That line could not be found. It may have been deleted.');
    let q = supabase.from('title_ledger_entries').select('id, position')
      .eq('ledger_id', me.ledger_id).eq('ignored', false);
    q = dir === 'up'
      ? q.lt('position', me.position).order('position', { ascending: false })
      : q.gt('position', me.position).order('position', { ascending: true });
    const { data: other, error: oErr } = await q.limit(1);
    if (oErr) friendlyDb(oErr);
    const o = other?.[0];
    if (!o) return { message: '' };
    const a = await supabase.from('title_ledger_entries').update({ position: o.position }).eq('id', me.id);
    if (a.error) friendlyDb(a.error);
    const b = await supabase.from('title_ledger_entries').update({ position: me.position }).eq('id', o.id);
    if (b.error) friendlyDb(b.error);
    revalidatePath(PATH);
    return { message: '' };
  });
}

/** "Skip": remember a portal item so it is not offered again. */
export async function skipPortalItem(ledgerId: string, item: { source: string; sourceId: string; description: string; date: string; direction: string; loanId: string }) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    if (!(SOURCES as readonly string[]).includes(item.source) || !item.sourceId) {
      throw new Error('That portal item could not be identified. Refresh the page and try again.');
    }
    const position = await nextPosition(supabase, ledgerId);
    const { error } = await supabase.from('title_ledger_entries').insert({
      ledger_id: ledgerId, position, ignored: true, amount: 0,
      entry_date: DAY.test(item.date) ? item.date : null,
      description: String(item.description || 'Skipped item').slice(0, 300),
      direction: item.direction === 'in' ? 'in' : 'out',
      loan_id: item.loanId || null, source: item.source, source_id: item.sourceId, created_by: userId,
    });
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'Skipped. It will not be offered again.' };
  });
}

/** Undo a skip: the item is offered again. */
export async function restorePortalItem(id: string) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { error } = await supabase.from('title_ledger_entries').delete().eq('id', id).eq('ignored', true);
    if (error) friendlyDb(error);
    revalidatePath(PATH);
    return { message: 'It is back in the list to add.' };
  });
}

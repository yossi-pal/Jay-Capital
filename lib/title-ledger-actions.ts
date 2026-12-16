'use server';

import { revalidatePath } from 'next/cache';
import { run } from '@/lib/result';
import { serverClient } from '@/lib/supabase-server';
import { MANUAL_KINDS, type LedgerKind } from '@/lib/title-ledger';

/**
 * The Ledger page: create and rename ledgers, and the lines typed in by hand
 * (deposit wires and anything else). Net wires, draws and payoffs are put on
 * a ledger from the loan, not here; from here they can only be taken off.
 * Admins only; row level security (migration 034) enforces the same.
 */

const PATH = '/admin/ledger';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function requireAdmin() {
  const supabase = serverClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (profile?.role !== 'admin') throw new Error('Admin only');
  return { supabase, userId: user.id };
}

export interface LedgerInput { name: string; lenderId: string; titleCompany: string }

function cleanLedger(input: LedgerInput) {
  const name = String(input.name || '').trim();
  const lender_id = String(input.lenderId || '').trim() || null;
  const title_company = String(input.titleCompany || '').trim() || null;
  if (!name) throw new Error('Please give the ledger a name.');
  if (name.length > 120) throw new Error('Please keep the name under 120 characters.');
  if (!lender_id) throw new Error('Please choose the lender whose money this is.');
  if (title_company && title_company.length > 120) throw new Error('Please keep the title company under 120 characters.');
  return { name, lender_id, title_company };
}

export async function createLedger(input: LedgerInput) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { data, error } = await supabase.from('title_ledgers')
      .insert({ ...cleanLedger(input), created_by: userId }).select('id').single();
    if (error) throw new Error(error.message);
    revalidatePath(PATH);
    return { message: 'Ledger created.', data: data.id as string };
  });
}

export async function updateLedger(id: string, input: LedgerInput) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const row = cleanLedger(input);
    const { data: before } = await supabase.from('title_ledgers').select('lender_id').eq('id', id).maybeSingle();
    if (!before) throw new Error('That ledger could not be found. It may have been deleted.');
    if (before.lender_id !== row.lender_id) {
      const { count } = await supabase.from('title_ledger_entries').select('id', { count: 'exact', head: true })
        .eq('ledger_id', id).neq('kind', 'wire_in').neq('kind', 'other_in').neq('kind', 'other_out');
      if (count) throw new Error('This ledger already has net wires, draws or payoffs from the current lender\u2019s loans, so its lender cannot be changed.');
    }
    const { error } = await supabase.from('title_ledgers').update(row).eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath(PATH);
    return { message: 'Ledger saved.' };
  });
}

export async function deleteLedger(id: string) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { count, error: cErr } = await supabase.from('title_ledger_entries')
      .select('id', { count: 'exact', head: true }).eq('ledger_id', id);
    if (cErr) throw new Error(cErr.message);
    if (count) throw new Error('This ledger still has lines. Only an empty ledger can be deleted, so nothing is lost by accident.');
    const { error } = await supabase.from('title_ledgers').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath(PATH);
    return { message: 'Ledger deleted.' };
  });
}

export interface LineInput { date: string; kind: string; address: string; amount: string; note: string }

function cleanLine(input: LineInput) {
  const entry_date = String(input.date || '').trim();
  const kind = String(input.kind || '') as LedgerKind;
  const address = String(input.address || '').trim() || null;
  const amount = Math.round(Number(String(input.amount ?? '').replace(/[$,\s]/g, '')) * 100) / 100;
  const note = String(input.note || '').trim() || null;
  if (!DAY.test(entry_date)) throw new Error('Please choose the date.');
  if (!MANUAL_KINDS.includes(kind)) throw new Error('Please choose the type.');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Please enter an amount greater than zero.');
  if (amount >= 1e12) throw new Error('That amount is too large.');
  if (address && address.length > 200) throw new Error('Please keep the address under 200 characters.');
  if (note && note.length > 1000) throw new Error('Please keep the note under 1,000 characters.');
  return { entry_date, kind, address, amount, note };
}

export async function addLine(ledgerId: string, input: LineInput) {
  return run(async () => {
    const { supabase, userId } = await requireAdmin();
    const { error } = await supabase.from('title_ledger_entries')
      .insert({ ...cleanLine(input), ledger_id: ledgerId, created_by: userId });
    if (error) throw new Error(error.message);
    revalidatePath(PATH);
    return { message: 'Line added.' };
  });
}

export async function updateLine(id: string, input: LineInput) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase.from('title_ledger_entries').update(cleanLine(input))
      .eq('id', id).is('closing_loan_id', null).is('draw_id', null).is('payoff_loan_id', null).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('That line could not be found, or it comes from a loan (change it on the loan instead).');
    revalidatePath(PATH);
    return { message: 'Line updated.' };
  });
}

/** Deletes a typed-in line, or takes a loan's line off the ledger (the draw, payoff or loan itself stays). */
export async function removeLine(id: string) {
  return run(async () => {
    const { supabase } = await requireAdmin();
    const { error } = await supabase.from('title_ledger_entries').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath(PATH);
    return { message: 'Line removed from the ledger.' };
  });
}

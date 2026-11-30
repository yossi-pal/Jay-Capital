/**
 * The default-interest switch on the new and edit loan forms. When ticked,
 * interest still unpaid after the 15th adds default interest equal to the
 * late amount (lib/ledger.ts). The hidden field tells the server the switch
 * was on the form, so an unticked box reads as "off" rather than "missing".
 */
export default function DefaultInterestField({ defaultChecked = false }: { defaultChecked?: boolean }) {
  return (
    <div className="field-wrap" style={{ gridColumn: '1 / -1' }}>
      <input type="hidden" name="default_interest_present" value="1" />
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', fontWeight: 600 }}>
        <input type="checkbox" name="default_interest" defaultChecked={defaultChecked} style={{ marginTop: 3 }} />
        <span>
          Charge default interest
          <span className="muted" style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>
            If interest is still unpaid after the 15th, add default interest equal to the late amount.
            It comes back off if the late interest is paid by the end of that month.
          </span>
        </span>
      </label>
    </div>
  );
}

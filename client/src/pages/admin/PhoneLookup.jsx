export default function PhoneLookup({ lookup, value, onChange, disabled, staff = false, creating = false }) {
  const { selected, matches, pending, complete, error } = lookup
  return <div className="field-group phone-search">
    <label htmlFor={staff ? 'staff-phone' : 'payment-phone'}>{staff ? 'Staff WhatsApp number' : 'Registered phone number'}</label>
    <input id={staff ? 'staff-phone' : 'payment-phone'} type="tel" required disabled={disabled}
      maxLength={25} autoComplete="off" placeholder="0771234567" value={value} onChange={e => onChange(e.target.value)} />
    <div aria-live="polite">
      {pending ? 'Looking up number…' : error ? <span className="form-status error">{error}</span>
        : selected ? <div className="matched-person"><strong>{selected.name}</strong> · +{selected.phone}
          {selected.role && selected.role !== 'MEMBER' && <p>Already a {selected.role === 'ADMIN' ? 'club administrator' : selected.staffMemberSince ? 'walk-in staff member with a gym membership' : 'walk-in staff member'}.</p>}
        </div>
        : complete ? creating ? 'Number available for staff registration.' : 'No member found for this number.'
        : creating ? 'Enter a new WhatsApp number. No membership or admission fee is required.'
        : matches?.length ? <div className="phone-results" role="group" aria-label="Matching accounts">
          {matches.map(person => <button type="button" disabled={disabled} key={person.id}
            onClick={() => onChange('0' + person.phone.slice(2))}>
            <strong>{person.name}</strong><span>+{person.phone}</span>
          </button>)}
        </div> : 'Enter the full number or select a match as you type.'}
    </div>
  </div>
}

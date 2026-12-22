import { GUEST_TITLES } from '@/lib/wedding';

/** Name / phone / seats inputs, shared by "Add guest" (with a title list) and "Edit guest" (the title is part of the name). */
export default function GuestFields({ name = '', phone = '', phone2 = '', seats, withTitles = false }: { name?: string; phone?: string; phone2?: string; seats?: number; withTitles?: boolean }) {
  return (
    <>
      {withTitles && (
        <div>
          <label className="label" htmlFor="title">Title</label>
          <select className="input" id="title" name="title" defaultValue="">
            <option value="">No title</option>
            {GUEST_TITLES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className="label" htmlFor="name">Name on the invitation</label>
        <input className="input" id="name" name="name" defaultValue={name} required maxLength={80} placeholder={withTitles ? 'e.g. John Doe' : 'e.g. Mr. & Mrs. John Doe'} />
        <p className="muted text-xs mt-1">{withTitles ? 'Shown on the invitation after the title. For a title not in the list, choose “No title” and type it here.' : 'Shown exactly as typed on the guest bar of the invitation.'}</p>
      </div>
      <div>
        <label className="label" htmlFor="phone">Phone (WhatsApp)</label>
        <input className="input" id="phone" name="phone" defaultValue={phone} inputMode="tel" placeholder="+256 772 123456, 0772 123456 or +44 7911 123456" />
        <p className="muted text-xs mt-1">Any country: start with + and the country code. Numbers starting with 0 are read as Ugandan. You can leave it empty and add it later; WhatsApp and SMS need it.</p>
      </div>
      <div>
        <label className="label" htmlFor="phone2">Second phone <span className="subtle font-normal">(optional)</span></label>
        <input className="input" id="phone2" name="phone2" defaultValue={phone2} inputMode="tel" placeholder="Another number for the same guest" />
      </div>
      <div>
        <label className="label" htmlFor="seats">Seats (invite for how many people)</label>
        <input className="input" id="seats" name="seats" type="number" min={1} max={20} defaultValue={seats} placeholder="Leave empty: 2 for “Mr. & Mrs.”, otherwise 1" />
      </div>
    </>
  );
}

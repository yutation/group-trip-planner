import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import * as api from '@/api/endpoints'
import type { Activity, HoursRuleIn } from '@/api/types'
import { Button, Checkbox, Dialog, IconButton, Input, Segmented, Select } from '@/components/ui'
import { run } from '@/lib/actions'
import { hhmm } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

type Row = {
  kind: 'weekly' | 'exception'
  weekday: number
  date: string
  opens: string
  closes: string
  closed: boolean
  label: string
  verification_status: 'verified' | 'needs_verification' | 'user_assumption' | 'unknown'
  source_url: string
  notes: string
}

export function HoursDialog({ activity, onClose }: { activity: Activity; onClose: () => void }) {
  const { snap } = useTrip()
  const [policy, setPolicy] = useState(activity.hours_policy as 'scheduled' | 'not_applicable' | 'unknown')
  const [rows, setRows] = useState<Row[]>(activity.hours.map((h) => ({
    kind: h.kind as Row['kind'], weekday: h.weekday ?? 0, date: h.date ?? '', opens: hhmm(h.opens), closes: hhmm(h.closes), closed: h.closed,
    label: h.label, verification_status: h.verification_status as Row['verification_status'], source_url: h.source_url, notes: h.notes,
  })))
  const [busy, setBusy] = useState(false)
  if (!snap) return null
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)))

  async function save() {
    setBusy(true)
    const rules: HoursRuleIn[] = rows.map((r) => ({
      kind: r.kind, weekday: r.kind === 'weekly' ? r.weekday : null, date: r.kind === 'exception' ? r.date : null,
      opens: r.closed ? null : r.opens || null, closes: r.closed ? null : r.closes || null, closed: r.closed, label: r.label,
      verification_status: r.verification_status, source_url: r.source_url, notes: r.notes,
      last_verified_at: r.verification_status === 'verified' ? new Date().toISOString() : null,
    }))
    const ok = await run(() => api.activities.replaceHours(snap!.trip.id, activity.id, { expected_revision: activity.revision, hours_policy: policy, rules }), 'Hours saved')
    setBusy(false)
    if (ok) {
      void useTrip.getState().reloadSnapshot()
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={`Opening hours — ${activity.title}`}
      description="Only mark hours as verified when you have a source. Unknown is always safer than a guess."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => void save()}>Save hours</Button></>}>
      <div className="space-y-4">
        <Segmented label="Hours apply" value={policy} onChange={setPolicy} options={[
          { value: 'scheduled', label: 'Has opening hours' },
          { value: 'not_applicable', label: 'No hours (always open)' },
          { value: 'unknown', label: 'Unknown' },
        ]} />
        {policy !== 'not_applicable' && (
          <>
            <ul className="space-y-3">
              {rows.map((r, i) => (
                <li key={i} className="rounded-lg border border-line p-3 grid grid-cols-6 gap-2 items-end">
                  <Select aria-label="Rule type" className="col-span-2" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row['kind'] })}>
                    <option value="weekly">Every week</option>
                    <option value="exception">Specific date (holiday, closure)</option>
                  </Select>
                  {r.kind === 'weekly' ? (
                    <Select aria-label="Weekday" className="col-span-2" value={r.weekday} onChange={(e) => set(i, { weekday: Number(e.target.value) })}>
                      {WEEKDAYS.map((d, n) => <option key={d} value={n}>{d}</option>)}
                    </Select>
                  ) : (
                    <Input aria-label="Date" type="date" className="col-span-2" value={r.date} onChange={(e) => set(i, { date: e.target.value })} />
                  )}
                  <div className="col-span-2 flex items-center justify-between">
                    <Checkbox label="Closed" checked={r.closed} onChange={(v) => set(i, { closed: v })} />
                    <IconButton label="Remove rule" onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 className="size-4" /></IconButton>
                  </div>
                  {!r.closed && (
                    <>
                      <Input aria-label="Opens" type="time" className="col-span-3" value={r.opens} onChange={(e) => set(i, { opens: e.target.value })} />
                      <Input aria-label="Closes" type="time" className="col-span-3" value={r.closes} onChange={(e) => set(i, { closes: e.target.value })} />
                    </>
                  )}
                  {r.kind === 'exception' && <Input aria-label="Label" placeholder="Label, e.g. Thanksgiving Day" className="col-span-3" value={r.label} onChange={(e) => set(i, { label: e.target.value })} />}
                  <Select aria-label="Verification" className={r.kind === 'exception' ? 'col-span-3' : 'col-span-2'} value={r.verification_status}
                    onChange={(e) => set(i, { verification_status: e.target.value as Row['verification_status'] })}>
                    <option value="needs_verification">Needs verification</option>
                    <option value="user_assumption">Our assumption</option>
                    <option value="verified">Verified (needs source)</option>
                    <option value="unknown">Unknown</option>
                  </Select>
                  <Input aria-label="Source URL" type="url" placeholder="Source URL" className={r.kind === 'exception' ? 'col-span-6' : 'col-span-4'} value={r.source_url} onChange={(e) => set(i, { source_url: e.target.value })} />
                  <Input aria-label="Notes" placeholder="Notes" className="col-span-6" value={r.notes} onChange={(e) => set(i, { notes: e.target.value })} />
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setRows([...rows, { kind: 'weekly', weekday: 0, date: '', opens: '10:00', closes: '17:00', closed: false, label: '', verification_status: 'needs_verification', source_url: '', notes: '' }])}>
                <Plus className="size-3.5" />Weekly hours
              </Button>
              <Button size="sm" onClick={() => setRows([...rows, { kind: 'exception', weekday: 0, date: snap.trip.start_date, opens: '', closes: '', closed: true, label: '', verification_status: 'needs_verification', source_url: '', notes: '' }])}>
                <Plus className="size-3.5" />Date exception
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}

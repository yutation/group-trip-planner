import { useState } from 'react'
import * as api from '@/api/endpoints'
import type { Activity, Evaluation, Item } from '@/api/types'
import { EvalBadge, ReasonList, ScoreBar } from '@/components/common'
import { Button, Dialog, Field, Input, Select, Spinner } from '@/components/ui'
import { errorMessage, moveItem, scheduleActivity } from '@/lib/actions'
import { useSlotFit } from '@/lib/hooks'
import { cn, fmtDate, fmtRange } from '@/lib/utils'
import { useTrip } from '@/store/trip'

/**
 * Keyboard-friendly alternative to drag and drop: pick a slot (ranked with reasons) or a custom time.
 * Also used for "Move to…" on an existing item.
 */
export function ScheduleDialog({ activity, item, onClose }: { activity: Activity; item?: Item; onClose: () => void }) {
  const { snap, idx } = useTrip()
  const fit = useSlotFit(activity.id)
  const [busy, setBusy] = useState<string | null>(null)
  const [custom, setCustom] = useState({ date: item?.local_date ?? idx?.dates[0] ?? '', start: item?.local_start.slice(0, 5) ?? '10:00', end: item?.local_end.slice(0, 5) ?? '' })
  const [check, setCheck] = useState<Evaluation | null>(null)
  const [checkErr, setCheckErr] = useState<string | null>(null)
  if (!snap || !idx) return null

  async function place(placement: { slot_id?: string; local_date?: string; start_time?: string; end_time?: string }, key: string) {
    setBusy(key)
    const ok = item ? await moveItem(item, placement) : !!(await scheduleActivity(activity.id, placement))
    setBusy(null)
    if (ok || useTrip.getState().override) onClose()
  }

  async function validate() {
    setCheck(null)
    setCheckErr(null)
    try {
      setCheck(await api.itinerary.validate(snap!.trip.id, {
        activity_id: activity.id, item_id: item?.id, local_date: custom.date, start_time: custom.start, ...(custom.end ? { end_time: custom.end } : {}),
      }))
    } catch (e) {
      setCheckErr(errorMessage(e))
    }
  }

  const rows = [...(fit.data ?? [])]
  const best = [...rows].filter((r) => r.status !== 'blocked').sort((a, b) => b.score - a.score)[0]?.slot_id

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={item ? `Move “${activity.title}”` : `Schedule “${activity.title}”`}
      description="Each slot shows how well it fits and why. Nothing changes until you choose.">
      <div className="space-y-5">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">Time slots</h3>
          {fit.loading && !fit.data ? <Spinner /> : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {rows.map((r) => {
                const slot = idx.slot.get(r.slot_id)
                if (!slot) return null
                const current = item?.slot_id === slot.id
                return (
                  <li key={r.slot_id} className={cn('flex gap-3 p-3', r.slot_id === best && 'bg-accent-soft/40')}>
                    <div className="w-36 shrink-0">
                      <div className="text-sm font-medium">{fmtDate(slot.date)}</div>
                      <div className="text-xs text-muted">{slot.name} · {fmtRange(slot.start_time, slot.end_time)}</div>
                      <div className="mt-1 flex items-center gap-2"><EvalBadge status={r.status} /><ScoreBar value={r.score} /></div>
                      {r.slot_id === best && <div className="text-[11px] text-accent mt-0.5">Best fit</div>}
                    </div>
                    <div className="flex-1 min-w-0"><ReasonList reasons={r.reasons.filter((x) => x.severity !== 'good')} max={3} compact /></div>
                    <div className="shrink-0">
                      <Button size="sm" variant={r.status === 'blocked' ? 'secondary' : 'primary'} disabled={current} busy={busy === r.slot_id}
                        onClick={() => void place({ slot_id: r.slot_id }, r.slot_id)}>
                        {current ? 'Current' : r.status === 'blocked' ? 'Override…' : item ? 'Move here' : 'Add here'}
                      </Button>
                      {r.local_start && !current && <div className="text-[11px] text-muted mt-1 text-right">{fmtRange(r.local_start, r.local_end)}</div>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">Or a specific time</h3>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Day">{(id) => (
              <Select id={id} value={custom.date} onChange={(e) => setCustom({ ...custom, date: e.target.value })}>
                {idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
              </Select>
            )}</Field>
            <Field label="Start">{(id) => <Input id={id} type="time" value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} />}</Field>
            <Field label="End (optional)">{(id) => <Input id={id} type="time" value={custom.end} onChange={(e) => setCustom({ ...custom, end: e.target.value })} />}</Field>
            <Button onClick={() => void validate()}>Check</Button>
            <Button variant="primary" busy={busy === 'custom'} onClick={() => void place({ local_date: custom.date, start_time: custom.start, ...(custom.end ? { end_time: custom.end } : {}), ...(item ? { slot_id: null as unknown as string } : {}) }, 'custom')}>
              {item ? 'Move' : 'Add'}
            </Button>
          </div>
          {checkErr && <p className="text-sm text-danger mt-2">{checkErr}</p>}
          {check && (
            <div className="mt-3 rounded-md border border-line p-3 space-y-2">
              <div className="flex items-center gap-2"><EvalBadge status={check.status} score={check.score} /><span className="text-xs text-muted">{fmtRange(check.local_start, check.local_end)}</span></div>
              <ReasonList reasons={check.reasons} max={6} compact />
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}

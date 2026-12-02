import { ArrowRightToLine, Copy, CopyPlus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import type { Evaluation, Scratch } from '@/api/types'
import { EvalBadge, ReasonList } from '@/components/common'
import { Button, Field, Input, Select, Textarea } from '@/components/ui'
import { deleteScratch, duplicateScratch, promoteScratch, scratchLabel, updateScratch } from '@/lib/scratchActions'
import { fmtDate, hhmm, relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'

/** Details for a scratchpad draft: edit it, check how it fits, or move it into the itinerary. */
export function ScratchPanel({ draft, canEdit }: { draft: Scratch; canEdit: boolean }) {
  const { snap, idx } = useTrip()
  const [f, setF] = useState({ title: draft.title, date: draft.date, start: hhmm(draft.start_time), end: hhmm(draft.end_time), notes: draft.notes, activity_id: draft.activity_id ?? '' })
  const [fit, setFit] = useState<Evaluation | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    setF({ title: draft.title, date: draft.date, start: hhmm(draft.start_time), end: hhmm(draft.end_time), notes: draft.notes, activity_id: draft.activity_id ?? '' })
  }, [draft.revision, draft.title, draft.date, draft.start_time, draft.end_time, draft.notes, draft.activity_id])
  useEffect(() => {
    setFit(null)
    if (!snap || !draft.activity_id) return
    api.itinerary.validate(snap.trip.id, { activity_id: draft.activity_id, local_date: draft.date, start_time: hhmm(draft.start_time), end_time: hhmm(draft.end_time) })
      .then(setFit).catch(() => setFit(null))
  }, [snap?.trip.id, snap?.trip_revision, draft.activity_id, draft.date, draft.start_time, draft.end_time]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!snap || !idx) return null

  const dirty = f.title !== draft.title || f.date !== draft.date || f.start !== hhmm(draft.start_time) || f.end !== hhmm(draft.end_time)
    || f.notes !== draft.notes || f.activity_id !== (draft.activity_id ?? '')
  async function save() {
    setBusy('save')
    await updateScratch(draft, { title: f.title, date: f.date, start_time: f.start, end_time: f.end, notes: f.notes, activity_id: f.activity_id || null })
    setBusy(null)
  }
  async function promote(keep: boolean) {
    setBusy(keep ? 'copy' : 'move')
    await promoteScratch(draft, keep)
    setBusy(null)
  }

  return (
    <div>
      <div className="px-4 pt-4 pb-3 border-b border-line">
        <p className="text-xs text-muted">Scratchpad draft · {fmtDate(draft.date, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h2 className="text-lg font-semibold leading-snug">{scratchLabel(draft)}</h2>
        <p className="text-[11px] text-faint">
          {draft.updated_by ? `edited by ${idx.memberName.get(draft.updated_by) ?? 'someone'} ` : ''}{relTime(draft.updated_at)} · not in the itinerary yet
        </p>
      </div>
      {canEdit && (
        <section className="px-4 py-3 border-b border-line space-y-2">
          <Button variant="primary" className="w-full" busy={busy === 'move'} onClick={() => void promote(false)}>
            <ArrowRightToLine className="size-4" />Move to itinerary
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="flex-1 min-w-max" busy={busy === 'copy'} onClick={() => void promote(true)}><CopyPlus className="size-3.5" />Copy to itinerary, keep draft</Button>
            <div className="flex gap-2 ml-auto">
              <Button size="sm" onClick={() => void duplicateScratch(draft)}><Copy className="size-3.5" />Duplicate</Button>
              <Button size="sm" variant="ghost" className="text-danger" onClick={() => void deleteScratch(draft)}><Trash2 className="size-3.5" />Delete</Button>
            </div>
          </div>
          {!draft.activity_id && <p className="text-xs text-muted">This note becomes a new idea when you move it.</p>}
        </section>
      )}
      <section className="px-4 py-3 border-b border-line">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">How it would fit</h3>
        {!draft.activity_id ? <p className="text-sm text-muted">Link it to an idea to check opening hours, weather and rules.</p>
          : fit ? (
            <div className="space-y-2">
              <EvalBadge status={fit.status} score={fit.score} />
              <ReasonList reasons={fit.reasons.filter((r) => r.severity !== 'good')} max={5} compact />
            </div>
          ) : <p className="text-sm text-muted">Checking…</p>}
      </section>
      <section className="px-4 py-3 space-y-3">
        <Field label="Idea">{(id) => (
          <Select id={id} disabled={!canEdit} value={f.activity_id} onChange={(e) => setF({ ...f, activity_id: e.target.value })}>
            <option value="">None — just a note</option>
            {snap.activities.filter((a) => !a.archived || a.id === draft.activity_id).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </Select>
        )}</Field>
        {!f.activity_id && <Field label="Note title">{(id) => <Input id={id} disabled={!canEdit} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>}
        <Field label="Day">{(id) => (
          <Select id={id} disabled={!canEdit} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })}>
            {idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
          </Select>
        )}</Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start">{(id) => <Input id={id} type="time" step={900} disabled={!canEdit} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}</Field>
          <Field label="End">{(id) => <Input id={id} type="time" step={900} disabled={!canEdit} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />}</Field>
        </div>
        <Field label="Notes">{(id) => <Textarea id={id} disabled={!canEdit} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        {canEdit && dirty && <div className="flex justify-end"><Button variant="primary" size="sm" busy={busy === 'save'} onClick={() => void save()}>Save</Button></div>}
        {canEdit && <p className="text-[11px] text-faint">Keyboard: focus a block, then ↑/↓ to move, Shift+↑/↓ to resize, ←/→ to change day, Delete to remove.</p>}
      </section>
    </div>
  )
}

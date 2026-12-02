import { AlertTriangle } from 'lucide-react'
import { useState } from 'react'
import { ReasonList } from '@/components/common'
import { Button, Dialog, Field, Textarea } from '@/components/ui'
import { useTrip } from '@/store/trip'

/** Shown when a save was rejected because someone else changed the same thing first. */
export function ConflictDialog() {
  const { conflict, setConflict, idx } = useTrip()
  const [busy, setBusy] = useState(false)
  if (!conflict) return null
  const cur = conflict.current as Record<string, unknown> | undefined
  const summary = cur
    ? [
        cur.title ? `Title: ${cur.title}` : null,
        cur.activity_id && idx ? `Activity: ${idx.activity.get(String(cur.activity_id))?.title ?? '—'}` : null,
        cur.local_date ? `When: ${cur.local_date} ${String(cur.local_start ?? '').slice(0, 5)}–${String(cur.local_end ?? '').slice(0, 5)}` : null,
        cur.notes ? `Notes: ${cur.notes}` : null,
        cur.updated_by && idx ? `Last changed by: ${idx.memberName.get(String(cur.updated_by)) ?? 'someone'}` : null,
      ].filter(Boolean)
    : []
  return (
    <Dialog open onOpenChange={(o) => !o && setConflict(null)} title={conflict.title}
      footer={
        <>
          <Button onClick={() => setConflict(null)}>Keep theirs (discard mine)</Button>
          {conflict.reapply && (
            <Button variant="primary" busy={busy} onClick={async () => {
              setBusy(true)
              try {
                setConflict(null)
                await conflict.reapply!()
              } finally {
                setBusy(false)
              }
            }}>Reapply my change</Button>
          )}
        </>
      }>
      <div className="flex gap-3">
        <AlertTriangle className="size-5 text-warn shrink-0 mt-0.5" />
        <div className="text-sm space-y-3">
          <p>{conflict.message}</p>
          {summary.length > 0 && (
            <div className="rounded-md border border-line bg-raised p-3">
              <p className="text-xs font-medium text-muted mb-1">Latest saved version</p>
              <ul className="space-y-0.5">{summary.map((s) => <li key={String(s)}>{s}</li>)}</ul>
            </div>
          )}
          <p className="text-muted">The page now shows the latest version.</p>
        </div>
      </div>
    </Dialog>
  )
}

/** Shown when a placement hits a hard rule: the user may schedule anyway with a reason. */
export function OverrideDialog() {
  const { override, setOverride } = useTrip()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  if (!override) return null
  const close = () => {
    setOverride(null)
    setReason('')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close()} title={override.title}
      description="Nothing was changed. You can pick another time, or schedule it anyway with a reason the group will see."
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="danger" disabled={!reason.trim()} busy={busy} onClick={async () => {
            setBusy(true)
            try {
              const fn = override.onConfirm
              close()
              await fn(reason.trim())
            } finally {
              setBusy(false)
            }
          }}>Schedule anyway</Button>
        </>
      }>
      <div className="space-y-4">
        <ReasonList reasons={override.reasons} max={8} />
        <Field label="Reason for the override (required)">
          {(id) => <Textarea id={id} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. We'll leave very early and accept the risk" autoFocus />}
        </Field>
      </div>
    </Dialog>
  )
}

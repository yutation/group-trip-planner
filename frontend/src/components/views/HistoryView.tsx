import { Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import type { Change } from '@/api/types'
import { Avatar } from '@/components/common'
import { Button, Spinner } from '@/components/ui'
import { run } from '@/lib/actions'
import { relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'

/** Change history with undo for itinerary moves and activity edits. */
export function HistoryView({ canEdit }: { canEdit: boolean }) {
  const { snap } = useTrip()
  const revision = snap?.trip_revision
  const [changes, setChanges] = useState<Change[] | null>(null)
  const [limit, setLimit] = useState(50)
  useEffect(() => {
    if (snap) api.trips.changes(snap.trip.id, { limit }).then(setChanges).catch(() => setChanges([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.trip.id, revision, limit])
  if (!snap) return null
  return (
    <div className="p-4 max-w-3xl">
      <h2 className="font-semibold mb-1">History</h2>
      <p className="text-sm text-muted mb-4">Everything the group changed, newest first. Moves and edits can be undone if nobody changed the item since.</p>
      {changes === null ? <Spinner /> : (
        <ol className="divide-y divide-line rounded-lg border border-line bg-surface">
          {changes.length === 0 && <li className="p-4 text-sm text-muted">No changes yet.</li>}
          {changes.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2">
              {c.actor ? <Avatar id={c.actor.id} name={c.actor.display_name} size="sm" /> : <span className="size-5" />}
              <div className="flex-1 min-w-0 text-sm">
                <span className="font-medium">{c.actor?.id === snap.me.id ? 'You' : c.actor?.display_name ?? 'Someone'}</span>{' '}
                <span className={c.undone ? 'line-through text-muted' : ''}>{c.summary}</span>
                <div className="text-xs text-faint">{relTime(c.created_at)} · rev {c.trip_revision}{c.undone && ' · undone'}</div>
              </div>
              {canEdit && c.undoable && (
                <Button size="sm" variant="ghost" onClick={async () => {
                  if (await run(() => api.trips.undo(snap.trip.id, c.id), 'Undone')) void useTrip.getState().reloadSnapshot()
                }}><Undo2 className="size-3.5" />Undo</Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {changes && changes.length >= limit && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setLimit(limit + 100)}>Load more</Button>}
    </div>
  )
}

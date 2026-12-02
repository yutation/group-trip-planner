import { Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import * as api from '@/api/endpoints'
import { Avatar } from '@/components/common'
import { Button, IconButton, Spinner, Textarea } from '@/components/ui'
import { run } from '@/lib/actions'
import { useComments } from '@/lib/hooks'
import { relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'

/** Comment thread. Bodies are rendered as plain text, never HTML. */
export function Comments({ target, canComment }: { target: { activity_id?: string; itinerary_item_id?: string }; canComment: boolean }) {
  const { snap } = useTrip()
  const { data, loading } = useComments(target)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  if (!snap) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!body.trim()) return
    setBusy(true)
    const ok = await run(() => api.comments.create(snap!.trip.id, { ...target, body: body.trim() }))
    setBusy(false)
    if (ok) {
      setBody('')
      useTrip.setState((s) => ({ commentsVersion: s.commentsVersion + 1 }))
    }
  }

  return (
    <div className="space-y-3">
      {loading && !data ? <Spinner /> : (data ?? []).length === 0 ? <p className="text-sm text-muted">No comments yet.</p> : (
        <ul className="space-y-3">
          {data!.map((c) => (
            <li key={c.id} className="flex gap-2">
              {c.user ? <Avatar id={c.user.id} name={c.user.display_name} size="sm" /> : <span className="size-5" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-medium">{c.user?.display_name ?? 'Former member'}</span>
                  <span className="text-[11px] text-faint">{relTime(c.created_at)}{c.edited_at ? ' · edited' : ''}</span>
                  {(c.user?.id === snap.me.id || snap.role === 'owner') && (
                    <IconButton size="sm" label="Delete comment" className="ml-auto size-6" onClick={async () => {
                      if (!confirm('Delete this comment?')) return
                      await run(() => api.comments.remove(snap!.trip.id, c.id))
                      useTrip.setState((s) => ({ commentsVersion: s.commentsVersion + 1 }))
                    }}><Trash2 className="size-3" /></IconButton>
                  )}
                </div>
                <p className="text-sm whitespace-pre-wrap break-words">{c.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {canComment && (
        <form onSubmit={submit} className="space-y-2">
          <Textarea aria-label="Write a comment" placeholder="Write a comment" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)}
            className="min-h-[56px]" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit(e) }} />
          <div className="flex justify-end"><Button size="sm" variant="primary" type="submit" busy={busy} disabled={!body.trim()}>Comment</Button></div>
        </form>
      )}
    </div>
  )
}

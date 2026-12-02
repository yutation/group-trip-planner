import { Copy, Link2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import * as api from '@/api/endpoints'
import type { Invite, InviteCreated } from '@/api/types'
import { Avatar } from '@/components/common'
import { Badge, Button, Dialog, Field, IconButton, Input, Select } from '@/components/ui'
import { errorMessage, run } from '@/lib/actions'
import { ROLE_LABEL } from '@/lib/labels'
import { copyText, relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'

export function MembersDialog({ onClose }: { onClose: () => void }) {
  const { snap, presence } = useTrip()
  const nav = useNavigate()
  const owner = snap?.role === 'owner'
  const [invites, setInvites] = useState<Invite[]>([])
  const [form, setForm] = useState({ role: 'editor' as 'editor' | 'viewer', label: '', max_uses: 5, expires_in_days: 7 })
  const [created, setCreated] = useState<InviteCreated | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (owner && snap) api.invites.list(snap.trip.id).then(setInvites).catch(() => undefined)
  }, [owner, snap])
  if (!snap) return null
  const online = new Set(presence.map((p) => p.user_id))

  async function create() {
    setBusy(true)
    try {
      const inv = await api.invites.create(snap!.trip.id, form)
      setCreated(inv)
      setInvites([inv, ...invites])
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (await run(() => api.invites.revoke(snap!.trip.id, id).then(() => true), 'Invite revoked')) {
      setInvites(invites.map((i) => (i.id === id ? { ...i, revoked_at: new Date().toISOString() } : i)))
    }
  }

  async function setRole(userId: string, role: string) {
    await run(() => api.trips.setRole(snap!.trip.id, userId, role), 'Role updated')
    void useTrip.getState().reloadSnapshot()
  }

  async function remove(userId: string, self: boolean) {
    if (!confirm(self ? 'Leave this trip?' : 'Remove this member from the trip?')) return
    if (await run(() => api.trips.removeMember(snap!.trip.id, userId).then(() => true), self ? 'You left the trip' : 'Member removed')) {
      if (self) nav('/')
      else void useTrip.getState().reloadSnapshot()
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title="Members & invites">
      <div className="space-y-6">
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">Members ({snap.members.length})</h3>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {snap.members.map((m) => {
              const self = m.user.id === snap.me.id
              return (
                <li key={m.user.id} className="flex items-center gap-3 px-3 py-2">
                  <Avatar id={m.user.id} name={m.user.display_name} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium">{m.user.display_name}{self && ' (you)'}</div>
                    <div className="text-xs text-muted">@{m.user.username} · joined {relTime(m.joined_at)}{online.has(m.user.id) && ' · online'}</div>
                  </div>
                  {owner && !self ? (
                    <Select aria-label={`Role for ${m.user.display_name}`} className="w-28 h-8" value={m.role} onChange={(e) => void setRole(m.user.id, e.target.value)}>
                      <option value="owner">Owner</option><option value="editor">Editor</option><option value="viewer">Viewer</option>
                    </Select>
                  ) : <Badge className="bg-info-soft text-muted">{ROLE_LABEL[m.role]}</Badge>}
                  {(owner || self) && (
                    <IconButton label={self ? 'Leave trip' : `Remove ${m.user.display_name}`} onClick={() => void remove(m.user.id, self)}><Trash2 className="size-4" /></IconButton>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="text-xs text-faint mt-2">Editors can plan; viewers can see, vote and comment. Only owners manage invites and roles.</p>
        </section>

        {owner && (
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted mb-2">Invite people</h3>
            <div className="grid grid-cols-4 gap-2 items-end">
              <Field label="Role">{(id) => <Select id={id} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'editor' | 'viewer' })}><option value="editor">Editor</option><option value="viewer">Viewer</option></Select>}</Field>
              <Field label="Uses">{(id) => <Input id={id} type="number" min={1} max={50} value={form.max_uses} onChange={(e) => setForm({ ...form, max_uses: Number(e.target.value) })} />}</Field>
              <Field label="Expires (days)">{(id) => <Input id={id} type="number" min={1} max={60} value={form.expires_in_days} onChange={(e) => setForm({ ...form, expires_in_days: Number(e.target.value) })} />}</Field>
              <Button variant="primary" busy={busy} onClick={() => void create()}><Link2 className="size-4" />Create link</Button>
              <Field label="Label (optional)" className="col-span-4">{(id) => <Input id={id} placeholder="e.g. for Sam" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />}</Field>
            </div>
            {created && (
              <div className="mt-3 rounded-lg border border-accent bg-accent-soft/40 p-3">
                <p className="text-sm font-medium mb-1">Share this link — it's shown only once</p>
                <div className="flex gap-2">
                  <Input readOnly value={created.url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
                  <Button onClick={async () => {
                    if (await copyText(created.url)) toast.success('Copied')
                    else toast.error('Copy failed — select the link and copy it')
                  }}>
                    <Copy className="size-4" />Copy
                  </Button>
                </div>
                <p className="text-xs text-muted mt-1">Anyone with this link can join as {created.role} until it expires or is used {created.max_uses} time(s).</p>
              </div>
            )}
            {invites.length > 0 && (
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line text-sm">
                {invites.map((i) => {
                  const dead = i.revoked_at || new Date(i.expires_at) < new Date() || i.used_count >= i.max_uses
                  return (
                    <li key={i.id} className="flex items-center gap-3 px-3 py-2">
                      <div className="flex-1">
                        <div>{i.label || 'Invite'} · {ROLE_LABEL[i.role]}</div>
                        <div className="text-xs text-muted">
                          used {i.used_count}/{i.max_uses} · {i.revoked_at ? 'revoked' : new Date(i.expires_at) < new Date() ? 'expired' : `expires ${new Date(i.expires_at).toLocaleDateString()}`}
                        </div>
                      </div>
                      {!dead && <Button size="sm" variant="ghost" className="text-danger" onClick={() => void revoke(i.id)}>Revoke</Button>}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </Dialog>
  )
}

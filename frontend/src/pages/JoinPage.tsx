import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/api/client'
import * as api from '@/api/endpoints'
import type { InvitePreview } from '@/api/types'
import { Button, Field, Input, Spinner } from '@/components/ui'
import { useAuth } from '@/store/auth'
import { AuthShell } from './LoginPage'

export default function JoinPage() {
  const { token = '' } = useParams()
  const nav = useNavigate()
  const { status, user, setUser, check } = useAuth()
  const [preview, setPreview] = useState<InvitePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ username: '', display_name: '', password: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void check()
    api.invites.preview(token).then(setPreview).catch((e) => setError(e instanceof ApiError ? e.message : 'Invalid invite.'))
  }, [token, check])

  async function join(e?: FormEvent) {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await api.invites.redeem(token, status === 'in' ? undefined : form)
      setUser(res.user)
      nav(`/trips/${res.trip_id}`, { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not join.')
    } finally {
      setBusy(false)
    }
  }

  if (!preview && !error) return <AuthShell><Spinner /></AuthShell>

  return (
    <AuthShell subtitle="You're invited">
      {preview && (
        <div className="mb-4">
          <p className="text-sm text-muted">Join the trip</p>
          <p className="text-base font-semibold">{preview.trip_name}</p>
          <p className="text-sm text-muted">{preview.trip_dates} · as {preview.role}</p>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-danger mb-3">{error}</p>}
      {preview && !preview.valid && <p className="text-sm text-danger">{preview.reason}</p>}
      {preview?.valid && status === 'in' && (
        <div className="flex flex-col gap-3">
          <p className="text-sm">You're logged in as <b>{user?.display_name}</b>.</p>
          <Button variant="primary" busy={busy} onClick={() => void join()}>Join trip</Button>
        </div>
      )}
      {preview?.valid && status === 'out' && (
        <form onSubmit={join} className="flex flex-col gap-3">
          <p className="text-sm text-muted">Create an account to join. Already have one? <Link className="text-accent underline" to={`/login?next=/join/${token}`}>Log in</Link></p>
          <Field label="Your name (shown to the group)">{(id) => <Input id={id} value={form.display_name} maxLength={60} required onChange={(e) => setForm({ ...form, display_name: e.target.value })} />}</Field>
          <Field label="Username" hint="Letters, numbers, dot, dash, underscore">{(id) => <Input id={id} autoComplete="username" value={form.username} minLength={3} maxLength={40} pattern="[A-Za-z0-9_.\-]+" required onChange={(e) => setForm({ ...form, username: e.target.value })} />}</Field>
          <Field label="Password" hint="At least 8 characters">{(id) => <Input id={id} type="password" autoComplete="new-password" minLength={8} value={form.password} required onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
          <Button variant="primary" type="submit" busy={busy}>Create account & join</Button>
        </form>
      )}
    </AuthShell>
  )
}

import { MapPinned } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { ApiError } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button, Field, Input } from '@/components/ui'
import { useAuth } from '@/store/auth'

export function AuthShell({ children, subtitle }: { children: React.ReactNode; subtitle?: string }) {
  return (
    <main className="min-h-full grid place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2 mb-6">
          <span className="grid place-items-center size-9 rounded-lg bg-accent text-accent-ink"><MapPinned className="size-5" /></span>
          <div>
            <h1 className="text-lg font-semibold leading-tight">Trip Planner</h1>
            {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-5 shadow-sm">{children}</div>
      </div>
    </main>
  )
}

export default function LoginPage() {
  const { status, setUser } = useAuth()
  const [params] = useSearchParams()
  const next = params.get('next') || '/'
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (status === 'in') return <Navigate to={next.startsWith('/') ? next : '/'} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { user } = await api.auth.login(username, password)
      setUser(user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell subtitle="Plan trips together">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Username">{(id) => <Input id={id} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />}</Field>
        <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <Button variant="primary" type="submit" busy={busy}>Log in</Button>
        <p className="text-xs text-muted">New here? Ask the trip owner for an invite link.</p>
      </form>
    </AuthShell>
  )
}

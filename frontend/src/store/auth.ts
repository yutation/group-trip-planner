import { create } from 'zustand'
import { onUnauthenticated } from '@/api/client'
import * as api from '@/api/endpoints'
import type { User } from '@/api/types'

interface AuthState {
  user: User | null
  status: 'loading' | 'in' | 'out'
  check: () => Promise<void>
  setUser: (u: User | null) => void
  logout: () => Promise<void>
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  status: 'loading',
  check: async () => {
    try {
      const { user } = await api.auth.session()
      set({ user, status: 'in' })
    } catch {
      set({ user: null, status: 'out' })
    }
  },
  setUser: (user) => set({ user, status: user ? 'in' : 'out' }),
  logout: async () => {
    try {
      await api.auth.logout()
    } finally {
      set({ user: null, status: 'out' })
    }
  },
}))

onUnauthenticated(() => useAuth.setState({ user: null, status: 'out' }))

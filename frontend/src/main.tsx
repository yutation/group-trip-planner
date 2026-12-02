import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { Spinner, TooltipProvider } from '@/components/ui'
import JoinPage from '@/pages/JoinPage'
import LoginPage from '@/pages/LoginPage'
import PrintPage from '@/pages/PrintPage'
import TripsPage from '@/pages/TripsPage'
import TripWorkspace from '@/pages/TripWorkspace'
import { useAuth } from '@/store/auth'
import './index.css'

function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status)
  const loc = useLocation()
  if (status === 'loading') {
    return (
      <div className="h-full grid place-items-center">
        <Spinner className="size-6" />
      </div>
    )
  }
  if (status === 'out') return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  return <>{children}</>
}

function App() {
  const check = useAuth((s) => s.check)
  useEffect(() => {
    void check()
  }, [check])
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/join/:token" element={<JoinPage />} />
      <Route path="/" element={<RequireAuth><TripsPage /></RequireAuth>} />
      <Route path="/trips/:tripId" element={<RequireAuth><TripWorkspace /></RequireAuth>} />
      <Route path="/trips/:tripId/print" element={<RequireAuth><PrintPage /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <TooltipProvider>
        <App />
        <Toaster position="bottom-right" richColors closeButton />
      </TooltipProvider>
    </BrowserRouter>
  </StrictMode>,
)

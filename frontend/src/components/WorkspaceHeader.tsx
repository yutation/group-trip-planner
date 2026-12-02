import { Bell, ChevronLeft, Download, FileJson, MoreHorizontal, Printer, Settings, Users, Wifi, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import * as api from '@/api/endpoints'
import { MembersDialog } from '@/components/dialogs/MembersDialog'
import { SettingsDialog } from '@/components/dialogs/SettingsDialog'
import { PresenceStack } from './common'
import { Badge, IconButton, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Popover } from './ui'
import { ROLE_LABEL } from '@/lib/labels'
import { cn, downloadUrl, fmtDate, relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const CONN: Record<string, { label: string; cls: string }> = {
  online: { label: 'Live', cls: 'text-good' },
  connecting: { label: 'Connecting…', cls: 'text-muted' },
  reconnecting: { label: 'Reconnecting…', cls: 'text-warn' },
  offline: { label: 'Offline — changes may not save', cls: 'text-danger' },
}

export function WorkspaceHeader({ compact }: { compact?: boolean }) {
  const { snap, presence, conn, feed, unread, markRead } = useTrip()
  const [settings, setSettings] = useState(false)
  const [members, setMembers] = useState(false)
  if (!snap) return null
  const t = snap.trip
  const c = CONN[conn]
  return (
    <header className="no-print flex items-center gap-2 h-14 px-3 border-b border-line bg-surface">
      <Link to="/" className="inline-flex items-center text-muted hover:text-ink" aria-label="All trips"><ChevronLeft className="size-5" /></Link>
      <div className="min-w-0">
        <h1 className="font-semibold truncate leading-tight">{t.name}</h1>
        <p className="text-xs text-muted truncate">
          {fmtDate(t.start_date)} – {fmtDate(t.end_date)} · {t.timezone}
          {!compact && t.base_name && ` · ${t.base_name}`}
        </p>
      </div>
      <Badge className="bg-info-soft text-muted ml-1 hidden sm:inline-flex">{ROLE_LABEL[snap.role]}</Badge>
      <div className="ml-auto flex items-center gap-2">
        <span className={cn('inline-flex items-center gap-1 text-xs', c.cls)} role="status" aria-live="polite">
          {conn === 'online' ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
          {!compact && c.label}
        </span>
        {!compact && <PresenceStack users={presence} meId={snap.me.id} />}
        <Popover
          trigger={
            <button className="relative inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-ink hover:bg-raised"
              aria-label={`Recent changes${unread ? `, ${unread} unread` : ''}`} onClick={() => markRead()}>
              <Bell className="size-4" />
              {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-danger text-white text-[10px] leading-4 text-center">{unread}</span>}
            </button>
          }
        >
          <h2 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">Recent changes</h2>
          {feed.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
            <ul className="flex flex-col gap-2">
              {feed.slice(0, 30).map((f) => (
                <li key={f.key} className="text-sm">
                  <span className="font-medium">{f.mine ? 'You' : f.actor}</span> {f.summary}
                  <div className="text-xs text-faint">{relTime(f.at)}</div>
                </li>
              ))}
            </ul>
          )}
        </Popover>
        <IconButton label="Members and invites" onClick={() => setMembers(true)}><Users className="size-4" /></IconButton>
        <Menu>
          <MenuTrigger asChild><IconButton label="More"><MoreHorizontal className="size-4" /></IconButton></MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => setSettings(true)}><Settings className="size-4" />Trip settings</MenuItem>
            <MenuItem onSelect={() => window.open(`/trips/${t.id}/print`, '_blank', 'noopener')}><Printer className="size-4" />Print itinerary</MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => downloadUrl(api.trips.exportUrl(t.id))}><FileJson className="size-4" />Export trip (JSON)</MenuItem>
            <MenuItem onSelect={() => downloadUrl(api.trips.csvUrl(t.id))}><Download className="size-4" />Export activities (CSV)</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {members && <MembersDialog onClose={() => setMembers(false)} />}
    </header>
  )
}

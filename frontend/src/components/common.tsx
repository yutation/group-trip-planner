import { CircleDot } from 'lucide-react'
import { useState } from 'react'
import type { PresenceUser, Reason, SlotWeather, Tag, WeatherCondition } from '@/api/types'
import { EVAL_STATUS, PRIORITY, SEVERITY, STATUS, TAG_COLORS, VERIFICATION, WEATHER } from '@/lib/labels'
import { cn, relTime } from '@/lib/utils'
import { Badge, Tip } from './ui'

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? STATUS.candidate
  const Icon = s.icon
  return (
    <Badge className={s.cls}>
      <Icon className="size-3" aria-hidden />
      {s.label}
    </Badge>
  )
}

export function PriorityBadge({ priority }: { priority: string }) {
  const p = PRIORITY[priority] ?? PRIORITY.optional
  return <Badge className={p.cls}>{p.label}</Badge>
}

export function TagChip({ tag, onClick, active }: { tag: Tag; onClick?: () => void; active?: boolean }) {
  const cls = cn(TAG_COLORS[tag.color] ?? TAG_COLORS.slate, active && 'ring-2 ring-accent', onClick && 'cursor-pointer hover:brightness-95')
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', cls)}>
        {tag.label}
      </button>
    )
  }
  return <Badge className={cls}>{tag.label}</Badge>
}

export function VerificationBadge({ status }: { status: string }) {
  const v = VERIFICATION[status] ?? VERIFICATION.unknown
  return <Badge className={v.cls}>{v.label}</Badge>
}

export function EvalBadge({ status, score }: { status: string; score?: number }) {
  const e = EVAL_STATUS[status] ?? EVAL_STATUS.warning
  const Icon = e.icon
  return (
    <Badge className={e.cls}>
      <Icon className="size-3" aria-hidden />
      {e.label}
      {score !== undefined && <span className="tabular-nums opacity-80">· {Math.round(score)}</span>}
    </Badge>
  )
}

/** Reasons sorted worst-first; long lists collapse. */
export function ReasonList({ reasons, max = 4, compact }: { reasons: Reason[]; max?: number; compact?: boolean }) {
  const [all, setAll] = useState(false)
  const sorted = [...reasons].sort((a, b) => (SEVERITY[a.severity]?.rank ?? 9) - (SEVERITY[b.severity]?.rank ?? 9))
  const shown = all ? sorted : sorted.slice(0, max)
  if (!reasons.length) return null
  return (
    <ul className={cn('flex flex-col', compact ? 'gap-0.5' : 'gap-1')}>
      {shown.map((r, i) => {
        const s = SEVERITY[r.severity] ?? SEVERITY.info
        const Icon = s.icon
        return (
          <li key={`${r.code}-${i}`} className={cn('flex gap-1.5 items-start', compact ? 'text-xs' : 'text-[13px]')}>
            <Icon className={cn('size-3.5 mt-0.5 shrink-0', s.cls)} aria-label={s.label} />
            <span className={r.severity === 'block' ? 'text-danger' : r.severity === 'warn' ? 'text-ink' : 'text-muted'}>{r.message}</span>
          </li>
        )
      })}
      {sorted.length > max && (
        <li>
          <button type="button" className="text-xs text-accent hover:underline" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show ${sorted.length - max} more`}
          </button>
        </li>
      )}
    </ul>
  )
}

export function WeatherIcon({ condition, className }: { condition: WeatherCondition; className?: string }) {
  const W = WEATHER[condition] ?? WEATHER.unknown
  const Icon = W.icon
  return <Icon className={cn('size-3.5', className)} aria-label={W.label} />
}

/** Effective planning weather, with the forecast shown alongside when an override differs. */
export function WeatherChip({ w, compact }: { w?: SlotWeather; compact?: boolean }) {
  if (!w) return null
  const eff = WEATHER[w.effective] ?? WEATHER.unknown
  const fc = w.forecast
  const differs = w.override && fc && fc.condition !== w.override.condition
  const tip = (
    <div className="space-y-0.5">
      <div>Planning weather: {eff.label} ({w.effective_source === 'override' ? 'set by the group' : w.effective_source === 'forecast' ? 'forecast' : 'no data'})</div>
      {w.override?.note && <div>“{w.override.note}”</div>}
      {fc ? (
        <div>
          Forecast: {WEATHER[fc.condition]?.label ?? fc.condition}
          {fc.precip_prob_max != null && `, ${Math.round(fc.precip_prob_max)}% rain`}
          {fc.temp_min != null && fc.temp_max != null && `, ${Math.round(fc.temp_min)}–${Math.round(fc.temp_max)}°C`}
          <div className="opacity-75">{fc.source}, updated {relTime(fc.fetched_at)}{fc.stale ? ' (stale)' : ''}</div>
        </div>
      ) : (
        <div>No forecast available</div>
      )}
    </div>
  )
  return (
    <Tip content={tip}>
      <span tabIndex={0} className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted bg-info-soft', differs && 'ring-1 ring-warn/50')}>
        <WeatherIcon condition={w.effective} />
        {!compact && eff.label}
        {w.effective_source === 'override' && <span className="text-[10px] uppercase tracking-wide opacity-70">set</span>}
        {differs && fc && (
          <span className="inline-flex items-center gap-0.5 text-warn">
            · fc <WeatherIcon condition={fc.condition} className="size-3" />
          </span>
        )}
      </span>
    </Tip>
  )
}

const AVATAR_COLORS = ['bg-teal-600', 'bg-indigo-600', 'bg-rose-600', 'bg-amber-600', 'bg-sky-600', 'bg-violet-600', 'bg-emerald-600', 'bg-fuchsia-600']
export function avatarColor(id: string) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length]
}

export function Avatar({ id, name, size = 'md', ring }: { id: string; name: string; size?: 'sm' | 'md'; ring?: boolean }) {
  const initials = name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase()
  return (
    <span title={name} className={cn('inline-flex items-center justify-center rounded-full text-white font-semibold', avatarColor(id),
      size === 'sm' ? 'size-5 text-[9px]' : 'size-7 text-[11px]', ring && 'ring-2 ring-surface')}>
      {initials}
    </span>
  )
}

export function PresenceStack({ users, meId }: { users: PresenceUser[]; meId?: string }) {
  if (!users.length) return null
  return (
    <div className="flex items-center -space-x-1.5" aria-label={`${users.length} online`}>
      {users.slice(0, 6).map((u) => (
        <Tip key={u.user_id} content={`${u.display_name}${u.user_id === meId ? ' (you)' : ''} is online${u.viewing ? ` · viewing ${u.viewing.split(':')[0]}` : ''}`}>
          <span className="relative">
            <Avatar id={u.user_id} name={u.display_name} ring />
            <CircleDot className="absolute -bottom-0.5 -right-0.5 size-2.5 text-good fill-good" aria-hidden />
          </span>
        </Tip>
      ))}
      {users.length > 6 && <span className="pl-2 text-xs text-muted">+{users.length - 6}</span>}
    </div>
  )
}

export function ScoreBar({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-16 rounded-full bg-line overflow-hidden" role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label="Match score">
      <div className="h-full bg-accent" style={{ width: `${Math.max(3, Math.min(100, value))}%` }} />
    </div>
  )
}

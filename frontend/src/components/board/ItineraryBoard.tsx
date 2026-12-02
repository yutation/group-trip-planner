import { useDraggable, useDroppable } from '@dnd-kit/core'
import { CalendarClock, GripVertical, Lock, MoreHorizontal, Plus, Sparkles, StickyNote, Unlock } from 'lucide-react'
import { useState } from 'react'
import type { Constraint, Item, ItemEvaluation, Slot } from '@/api/types'
import { EvalBadge, WeatherChip } from '@/components/common'
import { ScheduleDialog } from '@/components/dialogs/ScheduleDialog'
import { SlotDialog } from '@/components/dialogs/SlotDialog'
import { Badge, Button, IconButton, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tip } from '@/components/ui'
import { removeItem, updateItem } from '@/lib/actions'
import { constraintLabel, rulesFor } from '@/lib/constraints'
import { STATUS } from '@/lib/labels'
import { cn, fmtDate, fmtRange } from '@/lib/utils'
import { useTrip } from '@/store/trip'

export function RuleChip({ c }: { c: Constraint }) {
  const { idx } = useTrip()
  const label = constraintLabel(c, (id) => idx?.activity.get(id)?.title)
  return (
    <Tip content={`${c.strength === 'hard' ? 'Rule (blocks unless overridden)' : 'Preference (affects ranking)'}${c.note ? ` — ${c.note}` : ''}`}>
      <span tabIndex={0} className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
        c.strength === 'hard' ? 'bg-danger-soft text-danger' : 'bg-info-soft text-muted')}>
        {c.strength === 'hard' && <Lock className="size-2.5" aria-label="Hard rule" />}
        {label}
      </span>
    </Tip>
  )
}

export function ItineraryBoard({ canEdit, onOpenDay }: { canEdit: boolean; onOpenDay: (date: string) => void }) {
  const { snap, idx } = useTrip()
  const [addSlotDate, setAddSlotDate] = useState<string | null>(null)
  if (!snap || !idx) return null
  return (
    <div className="h-full overflow-x-auto">
      <div className="flex gap-3 p-3 min-h-full items-start">
        {idx.dates.map((d) => {
          const slots = snap.slots.filter((s) => s.date === d).sort((a, b) => a.start_time.localeCompare(b.start_time))
          const loose = snap.items.filter((i) => i.local_date === d && (!i.slot_id || !idx.slot.has(i.slot_id)))
          const holiday = idx.holidays.get(d)
          const dayRules = rulesFor(snap.constraints, { date: d })
          return (
            <section key={d} className="w-[272px] shrink-0 flex flex-col gap-2" aria-label={fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}>
              <header className="px-1">
                <div className="flex items-baseline gap-2">
                  <h3 className="font-semibold">{fmtDate(d, { weekday: 'short' })}</h3>
                  <span className="text-sm text-muted">{fmtDate(d, { month: 'short', day: 'numeric' })}</span>
                  <button className="ml-auto text-xs text-accent hover:underline" onClick={() => onOpenDay(d)}>Day view</button>
                </div>
                {(holiday || dayRules.length > 0) && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {holiday && <Badge className="bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{holiday}</Badge>}
                    {dayRules.map((c) => <RuleChip key={c.id} c={c} />)}
                  </div>
                )}
              </header>
              {slots.map((s) => <SlotCard key={s.id} slot={s} canEdit={canEdit} />)}
              {loose.length > 0 && (
                <div className="rounded-lg border border-dashed border-line-strong bg-raised p-2">
                  <p className="text-xs text-muted mb-1">Other times</p>
                  <ul className="space-y-1.5">{loose.map((i) => <ItemCard key={i.id} item={i} canEdit={canEdit} />)}</ul>
                </div>
              )}
              {canEdit && (
                <Button size="sm" variant="ghost" className="justify-start text-muted" onClick={() => setAddSlotDate(d)}>
                  <Plus className="size-3.5" />Add time slot
                </Button>
              )}
            </section>
          )
        })}
      </div>
      {addSlotDate && <SlotDialog date={addSlotDate} onClose={() => setAddSlotDate(null)} />}
    </div>
  )
}

function SlotCard({ slot, canEdit }: { slot: Slot; canEdit: boolean }) {
  const { snap, idx, weather, selection, select } = useTrip()
  const { setNodeRef, isOver } = useDroppable({ id: `slot:${slot.id}`, disabled: !canEdit })
  const [editing, setEditing] = useState(false)
  if (!snap || !idx) return null
  const items = idx.itemsBySlot.get(slot.id) ?? []
  const w = weather?.slots.find((x) => x.slot_id === slot.id)
  const rules = rulesFor(snap.constraints, { slotId: slot.id })
  const selected = selection?.kind === 'slot' && selection.id === slot.id
  return (
    <div ref={setNodeRef}
      className={cn('rounded-lg border bg-surface transition', selected ? 'border-accent ring-1 ring-accent' : 'border-line',
        isOver && 'border-accent bg-accent-soft', slot.is_locked && 'bg-raised')}>
      <div className="flex items-center gap-1 px-2 pt-2">
        <button className="flex-1 min-w-0 text-left" onClick={() => select({ kind: 'slot', id: slot.id })} aria-label={`${slot.name} ${fmtRange(slot.start_time, slot.end_time)} — show suggestions`}>
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-medium">{slot.name}</span>
            {slot.is_locked && <Lock className="size-3 text-muted" aria-label="Slot locked" />}
          </div>
          <div className="text-xs text-muted">{fmtRange(slot.start_time, slot.end_time)}</div>
        </button>
        <WeatherChip w={w} compact />
        {canEdit && (
          <Menu>
            <MenuTrigger asChild><IconButton size="sm" label={`${slot.name} options`}><MoreHorizontal className="size-4" /></IconButton></MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={() => select({ kind: 'slot', id: slot.id })}><Sparkles className="size-4" />Suggestions & weather</MenuItem>
              <MenuItem onSelect={() => setEditing(true)}><CalendarClock className="size-4" />Edit slot</MenuItem>
            </MenuContent>
          </Menu>
        )}
      </div>
      {(rules.length > 0 || slot.notes) && (
        <div className="px-2 pt-1 flex flex-wrap gap-1">
          {rules.map((c) => <RuleChip key={c.id} c={c} />)}
          {slot.notes && <p className="w-full text-[11px] text-muted leading-snug">{slot.notes}</p>}
        </div>
      )}
      <ul className="p-2 space-y-1.5 min-h-10">
        {items.map((i) => <ItemCard key={i.id} item={i} canEdit={canEdit} />)}
        {items.length === 0 && (
          <li>
            <button onClick={() => select({ kind: 'slot', id: slot.id })}
              className="w-full rounded-md border border-dashed border-line-strong py-2 text-xs text-muted hover:text-accent hover:border-accent">
              {canEdit ? 'Drop an idea here, or see suggestions' : 'See suggestions'}
            </button>
          </li>
        )}
      </ul>
      {editing && <SlotDialog slot={slot} onClose={() => setEditing(false)} />}
    </div>
  )
}

function evalStatus(ev?: ItemEvaluation) {
  if (!ev) return null
  if (ev.status === 'eligible') return null
  return ev.status
}

export function ItemCard({ item, canEdit }: { item: Item; canEdit: boolean }) {
  const { idx, evaluations, newWarnings, selection, select, presence, snap } = useTrip()
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `item:${item.id}`, disabled: !canEdit || item.locked })
  const [moving, setMoving] = useState(false)
  const a = idx?.activity.get(item.activity_id)
  if (!a || !idx) return null
  const ev = evaluations[item.id]
  const st = evalStatus(ev)
  const fresh = newWarnings[item.id]
  const selected = selection?.kind === 'item' && selection.id === item.id
  const others = presence.filter((p) => p.user_id !== snap?.me.id && p.viewing === `item:${item.id}`)
  const S = STATUS[item.locked ? 'locked' : item.status === 'planned' ? 'planned' : item.status] ?? STATUS.planned
  return (
    <li ref={setNodeRef}
      className={cn('group rounded-md border px-1.5 py-1.5 bg-raised', selected ? 'border-accent' : 'border-line', isDragging && 'opacity-40',
        item.status === 'skipped' && 'opacity-60', item.locked && 'border-amber-300 dark:border-amber-700')}>
      <div className="flex items-start gap-1">
        {canEdit && !item.locked ? (
          <button {...listeners} {...attributes} aria-label={`Move ${a.title}`} className="mt-0.5 cursor-grab text-faint hover:text-ink touch-none">
            <GripVertical className="size-3.5" />
          </button>
        ) : (
          <S.icon className="size-3.5 mt-0.5 text-muted shrink-0" aria-label={S.label} />
        )}
        <button className="flex-1 min-w-0 text-left" onClick={() => select({ kind: 'item', id: item.id })}>
          <div className={cn('text-[13px] font-medium leading-snug', item.status === 'skipped' && 'line-through')}>{a.title}</div>
          <div className="text-[11px] text-muted">
            {item.time_flexible && <span title="Placeholder time">≈ </span>}
            {fmtRange(item.local_start, item.local_end)}
            {item.status === 'completed' && ' · done'}
          </div>
          {(st || item.override_codes.length > 0 || item.notes || others.length > 0) && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {st && (
                <span className="relative">
                  <EvalBadge status={st} />
                  {fresh && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-danger" aria-label="New warning" />}
                </span>
              )}
              {!st && item.override_codes.length > 0 && <Badge className="bg-danger-soft text-danger">Override</Badge>}
              {item.notes && <StickyNote className="size-3 text-faint" aria-label="Has notes" />}
              {others.map((p) => <span key={p.user_id} className="text-[10px] text-accent">{p.display_name} viewing</span>)}
            </div>
          )}
        </button>
        {canEdit && (
          <Menu>
            <MenuTrigger asChild><IconButton size="sm" label={`${a.title} options`} className="opacity-60 group-hover:opacity-100"><MoreHorizontal className="size-3.5" /></IconButton></MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={() => void updateItem(item, { locked: !item.locked }, item.locked ? 'Unlocked' : 'Locked')}>
                {item.locked ? <Unlock className="size-4" /> : <Lock className="size-4" />}{item.locked ? 'Unlock' : 'Lock'}
              </MenuItem>
              <MenuItem disabled={item.locked} onSelect={() => setMoving(true)}><CalendarClock className="size-4" />Move to…</MenuItem>
              <MenuItem onSelect={() => select({ kind: 'item', id: item.id })}><StickyNote className="size-4" />Edit time & notes</MenuItem>
              <MenuSeparator />
              <MenuItem danger disabled={item.locked} onSelect={() => void removeItem(item)}>Remove from itinerary</MenuItem>
            </MenuContent>
          </Menu>
        )}
      </div>
      {moving && <ScheduleDialog activity={a} item={item} onClose={() => setMoving(false)} />}
    </li>
  )
}

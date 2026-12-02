import {
  AlertTriangle,
  Ban,
  CalendarCheck,
  Check,
  CheckCircle2,
  Circle,
  Cloud,
  CloudDrizzle,
  CloudRain,
  CloudSun,
  HelpCircle,
  Info,
  Lock,
  Snowflake,
  SkipForward,
  Sun,
  type LucideIcon,
} from 'lucide-react'
import type { WeatherCondition } from '@/api/types'

export const STATUS: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
  candidate: { label: 'Candidate', icon: Circle, cls: 'text-muted bg-info-soft' },
  planned: { label: 'Planned', icon: CalendarCheck, cls: 'text-sky-800 bg-sky-100 dark:text-sky-200 dark:bg-sky-900/40' },
  locked: { label: 'Locked', icon: Lock, cls: 'text-amber-900 bg-amber-100 dark:text-amber-200 dark:bg-amber-900/40' },
  completed: { label: 'Done', icon: CheckCircle2, cls: 'text-good bg-good-soft' },
  skipped: { label: 'Skipped', icon: SkipForward, cls: 'text-faint bg-info-soft line-through' },
}

export const PRIORITY: Record<string, { label: string; cls: string; rank: number }> = {
  must_do: { label: 'Must do', cls: 'text-rose-800 bg-rose-100 dark:text-rose-200 dark:bg-rose-900/40', rank: 0 },
  preferred: { label: 'Preferred', cls: 'text-violet-800 bg-violet-100 dark:text-violet-200 dark:bg-violet-900/40', rank: 1 },
  optional: { label: 'Optional', cls: 'text-muted bg-info-soft', rank: 2 },
}

export const SEVERITY: Record<string, { label: string; icon: LucideIcon; cls: string; rank: number }> = {
  block: { label: 'Blocked', icon: Ban, cls: 'text-danger', rank: 0 },
  warn: { label: 'Warning', icon: AlertTriangle, cls: 'text-warn', rank: 1 },
  info: { label: 'Note', icon: Info, cls: 'text-muted', rank: 2 },
  good: { label: 'Good', icon: Check, cls: 'text-good', rank: 3 },
}

export const EVAL_STATUS: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
  eligible: { label: 'Fits', icon: CheckCircle2, cls: 'text-good bg-good-soft' },
  warning: { label: 'Check', icon: AlertTriangle, cls: 'text-warn bg-warn-soft' },
  blocked: { label: 'Blocked', icon: Ban, cls: 'text-danger bg-danger-soft' },
  overridden: { label: 'Overridden', icon: AlertTriangle, cls: 'text-danger bg-danger-soft' },
}

export const WEATHER: Record<WeatherCondition, { label: string; icon: LucideIcon }> = {
  clear: { label: 'Clear', icon: Sun },
  cloudy: { label: 'Cloudy', icon: Cloud },
  dry: { label: 'Dry', icon: CloudSun },
  light_rain: { label: 'Light rain', icon: CloudDrizzle },
  rain: { label: 'Rain', icon: CloudRain },
  snow: { label: 'Snow', icon: Snowflake },
  unknown: { label: 'Unknown', icon: HelpCircle },
}

export const WEATHER_OPTIONS: WeatherCondition[] = ['clear', 'cloudy', 'dry', 'light_rain', 'rain', 'snow', 'unknown']

export const VERIFICATION: Record<string, { label: string; cls: string }> = {
  verified: { label: 'Verified', cls: 'text-good bg-good-soft' },
  needs_verification: { label: 'Needs verification', cls: 'text-warn bg-warn-soft' },
  user_assumption: { label: 'Assumption', cls: 'text-muted bg-info-soft' },
  unknown: { label: 'Unknown', cls: 'text-muted bg-info-soft' },
}

export const DIMENSION_LABEL: Record<string, string> = {
  environment: 'Setting',
  distance: 'Distance',
  weather_suitability: 'Weather',
  category: 'Category',
  custom: 'Labels',
}

export const ACTIVITY_TYPES = ['sightseeing', 'walk', 'museum', 'shopping', 'food', 'day_trip', 'errand', 'gathering', 'transport', 'entertainment', 'other']

/** Full class strings so Tailwind can see them. */
export const TAG_COLORS: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  zinc: 'bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
  stone: 'bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200',
  yellow: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-900/50 dark:text-yellow-200',
  lime: 'bg-lime-100 text-lime-900 dark:bg-lime-900/50 dark:text-lime-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200',
  emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200',
  cyan: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/50 dark:text-cyan-200',
  sky: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
  violet: 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200',
  fuchsia: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/50 dark:text-fuchsia-200',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-200',
  rose: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
}

export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' }

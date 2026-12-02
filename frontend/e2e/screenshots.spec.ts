import { expect, test, type Browser, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { login, openTrip, PASSWORD } from './helpers'

// Captures the README / walkthrough images in docs/screenshots.
// Run ./scripts/screenshots.sh: it starts a throwaway instance with live weather, sets
// SCREENSHOTS=1 and FRAMES_DIR, and assembles the GIF frames afterwards.
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture (see scripts/screenshots.sh)')
test.setTimeout(300_000)
test.use({ actionTimeout: 15_000, viewport: { width: 1600, height: 1000 } })

const OUT = path.resolve('../docs/screenshots')
const FRAMES = process.env.FRAMES_DIR
const shot = (p: Page, name: string) => p.screenshot({ path: `${OUT}/${name}.png` })

type Clip = { x: number; y: number; width: number; height: number }

/** Records frames from one or more pages into FRAMES_DIR/<name>/ plus a manifest for make_gif.py. */
class Recorder {
  private n = 0
  private frames: { files: string[]; ms: number }[] = []
  constructor(private name: string, private pages: Page[], private clip: Clip, private opts: { scale: number; labels?: string[] }) {
    if (FRAMES) fs.mkdirSync(path.join(FRAMES, name), { recursive: true })
  }
  async frame(ms = 100) {
    if (!FRAMES) return
    const id = String(++this.n).padStart(4, '0')
    const files: string[] = []
    for (const [k, p] of this.pages.entries()) {
      const f = `${this.name}/${id}-${k}.png`
      await p.screenshot({ path: path.join(FRAMES, f), clip: this.clip })
      files.push(f)
    }
    this.frames.push({ files, ms })
  }
  async hold(ms: number, count = 1, gapMs = 0) {
    for (let i = 0; i < count; i++) {
      await this.frame(ms)
      if (gapMs) await this.pages[0].waitForTimeout(gapMs)
    }
  }
  save() {
    if (!FRAMES) return
    fs.writeFileSync(path.join(FRAMES, `${this.name}.json`), JSON.stringify({
      out: `${OUT}/${this.name}.gif`, scale: this.opts.scale, labels: this.opts.labels, frames: this.frames,
    }))
  }
}

/** Drag with the real mouse, recording a frame every few steps. */
async function drag(p: Page, from: { x: number; y: number }, to: { x: number; y: number }, rec?: Recorder, steps = 12) {
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  await p.mouse.move(from.x + 12, from.y + 4, { steps: 3 })
  for (let i = 1; i <= steps; i++) {
    await p.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, { steps: 2 })
    if (rec && i % 2 === 0) await rec.frame(70)
  }
  await rec?.frame(250)
  await p.mouse.up()
}

async function api(p: Page, tripId: string) {
  const csrf = (await p.context().cookies()).find((c) => c.name === 'tp_csrf')!.value
  return async (method: string, url: string, data?: unknown) => {
    const r = await p.request.fetch(`/api/trips/${tripId}${url}`, { method, data, headers: { 'X-CSRF-Token': csrf } })
    if (!r.ok()) {
      console.warn(`[screenshots] ${method} ${url} -> ${r.status()} ${(await r.text()).slice(0, 160)}`)
      return null
    }
    return r.status() === 204 ? {} : r.json()
  }
}

async function phoneLogin(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  await page.goto('/login')
  await page.getByLabel('Username').fill('alice')
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible()
  return page
}

// Demo itinerary added on top of the seed (title prefix, date, slot, start, end).
const PLAN: [string, string, string, string, string][] = [
  ['Museum of Fine Arts', '2026-11-27', 'Morning', '09:30', '12:00'],
  ['Newbury Street', '2026-11-27', 'Afternoon', '13:30', '16:00'],
  ['View Boston', '2026-11-27', 'Evening', '19:00', '20:30'],
  ['Salem day trip', '2026-11-28', 'Full day', '09:00', '14:30'],
  ['Seaport / Snowport', '2026-11-28', 'Evening', '19:30', '21:00'],
  ['Harvard Square', '2026-11-29', 'Morning', '09:00', '11:30'],
  ['Beacon Hill', '2026-11-29', 'Afternoon', '12:45', '14:15'],
]

// Scratchpad drafts: [idea title prefix | null, note title, date, start, end].
const DRAFTS: [string | null, string, string, string, string][] = [
  [null, 'Arrive & check in', '2026-11-25', '12:30', '14:00'],
  [null, 'Pie pickup', '2026-11-26', '11:30', '12:30'],
  [null, 'Coffee + pastries', '2026-11-27', '08:00', '09:15'],
  ['Rockport day trip', '', '2026-11-28', '09:00', '15:00'],
  ['Walden Pond', '', '2026-11-28', '10:00', '14:00'],
  [null, 'Dinner in the North End?', '2026-11-28', '17:30', '19:00'],
  ['Isabella Stewart Gardner', '', '2026-11-29', '12:30', '14:00'],
  [null, 'Pack & check out', '2026-11-29', '15:00', '16:00'],
]

test('README and walkthrough images', async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true })
  const alice = await login(browser, 'alice')
  await openTrip(alice)
  const tripId = new URL(alice.url()).pathname.split('/')[2]
  const A = await api(alice, tripId)
  const snap = await A('GET', '/snapshot')
  const act = (t: string) => snap.activities.find((a: { title: string }) => a.title.startsWith(t))!.id as string
  const slot = (d: string, n: string) => snap.slots.find((s: { date: string; name: string }) => s.date === d && s.name === n)!.id as string

  // --- Build a lively demo state -------------------------------------------------
  await A('POST', '/weather/refresh')
  for (const [t, d, s, st, en] of PLAN) {
    await A('POST', '/itinerary', { activity_id: act(t), slot_id: slot(d, s), local_date: d, start_time: st, end_time: en })
  }
  for (const [idea, title, d, st, en] of DRAFTS) {
    await A('POST', '/scratch', { activity_id: idea ? act(idea) : null, title, date: d, start_time: st, end_time: en })
  }
  const friends: Record<string, Page> = {}
  for (const u of ['bob', 'cara']) {
    const inv = await A('POST', '/invites', { role: 'editor' })
    const p = await login(browser, u)
    await p.goto(`/join/${inv.token}`)
    await p.getByRole('button', { name: 'Join trip' }).click()
    await expect(p.getByRole('heading', { name: 'Boston Thanksgiving 2026' })).toBeVisible()
    friends[u] = p
  }
  const B = await api(friends.bob, tripId)
  const C = await api(friends.cara, tripId)
  const votes: [typeof A, string, 'like' | 'neutral' | 'skip', boolean][] = [
    [A, 'Salem day trip', 'like', true], [A, 'Museum of Fine Arts', 'like', false], [A, 'North End', 'like', false],
    [B, 'Salem day trip', 'like', false], [B, 'Harvard Square', 'like', false], [B, 'Newport', 'like', true],
    [B, 'Pheasant Lane', 'skip', false], [B, 'North End', 'like', true],
    [C, 'Salem day trip', 'like', false], [C, 'Museum of Fine Arts', 'like', true], [C, 'Merrimack', 'neutral', false],
    [C, 'North End', 'like', false], [C, 'Freedom Trail', 'like', false],
  ]
  for (const [who, t, vote, favorite] of votes) await who('PUT', `/activities/${act(t)}/vote`, { vote, favorite })
  const mfa = act('Museum of Fine Arts')
  await B('POST', '/comments', { activity_id: mfa, body: 'Friday morning works for me. Shall we start with the Art of the Americas wing?' })
  await C('POST', '/comments', { activity_id: mfa, body: 'Yes! Then lunch near Newbury Street before the shopping.' })
  await A('POST', '/comments', { activity_id: mfa, body: 'Hours for that week still need checking. I added a reminder.' })
  await C('POST', '/comments', { activity_id: act('Salem day trip'), body: 'Train or drive? I can check the commuter rail times.' })

  // --- GIF 1: live sync between two browsers --------------------------------------
  await alice.reload()
  await expect(alice.getByText('Live')).toBeVisible()
  const bob = friends.bob
  await bob.reload()
  await expect(bob.getByText('Live')).toBeVisible()
  await alice.waitForTimeout(1500)
  const sync = new Recorder('live-sync', [alice, bob], { x: 0, y: 0, width: 620, height: 470 }, { scale: 0.8, labels: ['Alice', 'Bob (another browser)'] })
  await sync.hold(900)
  await alice.getByPlaceholder(/Search activities/).pressSequentially('North End', { delay: 40 })
  await alice.waitForTimeout(300)
  await sync.hold(600)
  const handle = alice.getByRole('button', { name: 'Drag North End food walk onto a time slot' })
  const h = (await handle.boundingBox())!
  const wed = '[aria-label="Wednesday, November 25"]'
  const target = (await alice.locator(`section${wed}`).getByText('Drop an idea here').first().boundingBox())!
  await drag(alice, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, { x: target.x + target.width / 2, y: target.y + target.height / 2 }, sync, 14)
  for (let i = 0; i < 8; i++) { await sync.frame(130); await alice.waitForTimeout(80) }
  await expect(bob.locator(`section${wed}`).getByText('North End food walk')).toBeVisible()
  await sync.hold(3000)
  sync.save()
  await alice.getByPlaceholder(/Search activities/).fill('')

  // --- GIF 2: scratchpad -----------------------------------------------------------
  await alice.getByRole('tab', { name: 'Scratchpad' }).click()
  await alice.waitForTimeout(800)
  const first = (await alice.locator('[data-date="2026-11-25"]').boundingBox())!
  const last = (await alice.locator('[data-date="2026-11-29"]').boundingBox())!
  const clip = { x: Math.max(0, first.x - 60), y: 48, width: Math.round(last.x + last.width + 12 - Math.max(0, first.x - 60)), height: 720 }
  const sp = new Recorder('scratchpad', [alice], clip, { scale: 0.8 })
  const yAt = async (date: string, min: number) => {
    const b = (await alice.locator(`[data-date="${date}"]`).boundingBox())!
    return { x: b.x + b.width / 2 - 10, y: b.y + (min - 6 * 60) * 0.8, b }
  }
  await sp.hold(1000)
  // Drag out a new block on Friday 16:15–18:15, then pick an idea.
  const c1 = await yAt('2026-11-27', 16 * 60 + 15)
  const c2 = await yAt('2026-11-27', 18 * 60 + 15)
  await drag(alice, c1, c2, sp, 8)
  const dlg = alice.getByRole('dialog', { name: /Add a draft/ })
  await expect(dlg).toBeVisible()
  await sp.hold(500)
  await dlg.getByLabel('From your ideas').pressSequentially('Library', { delay: 50 })
  await sp.hold(700)
  await dlg.getByRole('button', { name: /Boston Public Library/ }).click()
  const bpl = alice.getByRole('button', { name: /^Draft Boston Public Library/ })
  await expect(bpl).toBeVisible()
  await alice.waitForTimeout(400)
  await sp.hold(900)
  // Move it to Saturday afternoon.
  const bb = (await bpl.boundingBox())!
  const sat = await yAt('2026-11-28', 16 * 60 + 15)
  await drag(alice, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, { x: sat.x, y: sat.y }, sp, 10)
  await alice.waitForTimeout(400)
  await sp.hold(800)
  // Stretch it by dragging the bottom edge.
  const rb = (await bpl.boundingBox())!
  await drag(alice, { x: rb.x + rb.width / 2, y: rb.y + rb.height - 2 }, { x: rb.x + rb.width / 2, y: rb.y + rb.height - 2 + 45 * 0.8 }, sp, 6)
  await alice.waitForTimeout(400)
  await sp.hold(2600)
  sp.save()

  // --- Stills ----------------------------------------------------------------------
  await alice.goto('/')
  await expect(alice.getByRole('heading', { name: 'Trips' })).toBeVisible()
  await alice.waitForTimeout(500)
  await shot(alice, '01-trips')

  await openTrip(alice)
  await alice.waitForTimeout(1500)
  await shot(alice, '02-board')

  await alice.getByRole('tab', { name: 'Scratchpad' }).click()
  await alice.getByRole('button', { name: /^Draft Rockport/ }).click()
  await alice.waitForTimeout(1200)
  await shot(alice, '03-scratchpad')

  await alice.getByRole('tab', { name: 'Board' }).click()
  await alice.getByRole('button', { name: /^Morning .* show suggestions/ }).last().click()
  await alice.waitForTimeout(1200)
  await shot(alice, '04-slot-suggestions')

  await alice.getByRole('button', { name: /^Museum of Fine Arts/ }).first().click()
  await alice.waitForTimeout(1000)
  await shot(alice, '05-activity-detail')

  await alice.getByRole('tab', { name: 'Map' }).click()
  await alice.locator('#map-day').selectOption({ index: 3 })
  await alice.waitForTimeout(3000)
  await shot(alice, '06-map')

  await alice.getByRole('tab', { name: 'Board' }).click()
  await alice.getByRole('button', { name: 'Day view' }).nth(2).click()
  await alice.waitForTimeout(800)
  await shot(alice, '07-day')

  await alice.getByRole('tab', { name: 'Rules' }).click()
  await alice.waitForTimeout(500)
  await shot(alice, '08-rules')

  await alice.goto(`/trips/${tripId}/print`)
  await alice.waitForTimeout(1500)
  await shot(alice, '10-print')

  const phone = await phoneLogin(browser)
  await openTrip(phone)
  await phone.waitForTimeout(1200)
  await shot(phone, '09-mobile')
})

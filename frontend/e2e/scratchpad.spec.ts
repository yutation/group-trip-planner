import { expect, test, type Page } from '@playwright/test'
import { login, openTrip } from './helpers'

/** Scratchpad: shared drafts on a free-form calendar (fresh instance from scripts/e2e.sh). */
test.describe.configure({ mode: 'serial' })

const PX = 0.8
const START = 6 * 60
let alice: Page
let cara: Page

const col = (p: Page, date: string) => p.locator(`[data-date="${date}"]`)
const block = (p: Page, name: RegExp) => p.getByRole('button', { name })

async function yFor(p: Page, date: string, minute: number) {
  const box = (await col(p, date).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + (minute - START) * PX, box }
}

async function dragTo(p: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  await p.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 })
  await p.mouse.move(to.x, to.y, { steps: 10 })
  await p.mouse.up()
}

test('drafts are shared live and can be created, moved, resized and overlapped', async ({ browser }) => {
  alice = await login(browser, 'alice')
  await openTrip(alice)
  // Invite cara (an existing account) through the API, then join through the UI.
  const csrf = (await alice.context().cookies()).find((c) => c.name === 'tp_csrf')!.value
  const tripId = new URL(alice.url()).pathname.split('/')[2]
  const inv = await (await alice.request.post(`/api/trips/${tripId}/invites`, { data: { role: 'editor' }, headers: { 'X-CSRF-Token': csrf } })).json()
  cara = await login(browser, 'cara')
  await cara.goto(`/join/${inv.token}`)
  await cara.getByRole('button', { name: 'Join trip' }).click()
  await expect(cara.getByRole('heading', { name: 'Boston Thanksgiving 2026' })).toBeVisible()
  await expect(cara.getByText('Live')).toBeVisible()

  for (const p of [alice, cara]) await p.getByRole('tab', { name: 'Scratchpad' }).click()

  // Drag 10:00–12:00 on Friday to create a draft from an idea.
  const a = await yFor(alice, '2026-11-27', 10 * 60)
  const b = await yFor(alice, '2026-11-27', 12 * 60)
  await dragTo(alice, a, b)
  const dialog = alice.getByRole('dialog', { name: /Add a draft/ })
  await dialog.getByLabel('From your ideas').fill('MIT')
  await dialog.getByRole('button', { name: 'MIT / Cambridge walk' }).click()
  await expect(col(alice, '2026-11-27').getByRole('button', { name: /Draft MIT \/ Cambridge walk, 10:00 AM–12:00 PM/ })).toBeVisible()
  await expect(col(cara, '2026-11-27').getByRole('button', { name: /Draft MIT \/ Cambridge walk, 10:00 AM–12:00 PM/ })).toBeVisible()

  // Move it to Saturday at 14:00 (grab the middle of the block).
  const mit = block(alice, /Draft MIT/)
  const mb = (await mit.boundingBox())!
  const target = await yFor(alice, '2026-11-28', 15 * 60) // block centre lands at 15:00 → 14:00–16:00
  await dragTo(alice, { x: mb.x + mb.width / 2, y: mb.y + mb.height / 2 }, { x: target.x, y: target.y })
  await expect(col(alice, '2026-11-28').getByRole('button', { name: /Draft MIT \/ Cambridge walk, 2:00 PM–4:00 PM/ })).toBeVisible()
  await expect(col(cara, '2026-11-28').getByRole('button', { name: /Draft MIT \/ Cambridge walk, 2:00 PM–4:00 PM/ })).toBeVisible()

  // Resize: drag the bottom edge down an hour.
  const rb = (await block(alice, /Draft MIT/).boundingBox())!
  await dragTo(alice, { x: rb.x + rb.width / 2, y: rb.y + rb.height - 2 }, { x: rb.x + rb.width / 2, y: rb.y + rb.height - 2 + 60 * PX })
  await expect(block(cara, /Draft MIT \/ Cambridge walk, 2:00 PM–5:00 PM/)).toBeVisible()

  // Overlap: a quick note at 15:00–16:00 sits beside it.
  const n1 = await yFor(alice, '2026-11-28', 15 * 60)
  const n2 = await yFor(alice, '2026-11-28', 16 * 60)
  // Start in the free strip at the right edge of the column, beside the existing block.
  await dragTo(alice, { x: n1.box.x + n1.box.width - 5, y: n1.y + 2 }, { x: n1.box.x + n1.box.width - 5, y: n2.y })
  const d2 = alice.getByRole('dialog', { name: /Add a draft/ })
  await d2.getByLabel('…or a quick note').fill('Hot chocolate stop')
  await d2.getByRole('button', { name: 'Add note' }).click()
  const note = block(alice, /Draft Hot chocolate stop, 3:00 PM–4:00 PM/)
  await expect(note).toBeVisible()
  const w1 = (await block(alice, /Draft MIT/).boundingBox())!.width
  const w2 = (await note.boundingBox())!.width
  expect(w1).toBeLessThan(n1.box.width * 0.6)
  expect(w2).toBeLessThan(n1.box.width * 0.6)

  // Keyboard: nudge the note 15 minutes later.
  await note.focus()
  await alice.keyboard.press('ArrowDown')
  await expect(block(cara, /Draft Hot chocolate stop, 3:15 PM–4:15 PM/)).toBeVisible()
})

test('an idea dragged from the library lands at the dropped time', async () => {
  const handle = alice.getByRole('button', { name: 'Drag North End food walk onto a time slot' })
  await col(alice, '2026-11-29').scrollIntoViewIfNeeded()
  await handle.scrollIntoViewIfNeeded()
  const h = (await handle.boundingBox())!
  const t = await yFor(alice, '2026-11-29', 10 * 60)
  await alice.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await alice.mouse.down()
  await alice.mouse.move(h.x + 60, h.y, { steps: 5 })
  await alice.mouse.move(t.x, t.y, { steps: 15 })
  await alice.mouse.up()
  await expect(col(cara, '2026-11-29').getByRole('button', { name: /Draft North End food walk, 10:00 AM–11:30 AM/ })).toBeVisible()
})

test('moving a draft into the itinerary runs the normal checks', async () => {
  // Sunday is local-only: a Newport draft needs an override.
  const s1 = await yFor(alice, '2026-11-29', 6 * 60 + 30)
  const s2 = await yFor(alice, '2026-11-29', 8 * 60)
  await dragTo(alice, { x: s1.box.x + 10, y: s1.y }, { x: s1.box.x + 10, y: s2.y })
  const d = alice.getByRole('dialog', { name: /Add a draft/ })
  await d.getByLabel('From your ideas').fill('Newport')
  await d.getByRole('button', { name: /Newport/ }).click()
  await expect(alice.getByText('Scratchpad draft')).toBeVisible()
  await expect(alice.getByText('Blocked').first()).toBeVisible() // "How it would fit"
  await alice.getByRole('button', { name: 'Move to itinerary' }).click()
  const override = alice.getByRole('dialog', { name: /conflicts with a hard rule/ })
  await expect(override).toBeVisible()
  await override.getByRole('button', { name: 'Cancel' }).click()

  // The MIT draft fits on Saturday afternoon and moves straight in.
  await block(alice, /Draft MIT/).click()
  await alice.getByRole('button', { name: 'Move to itinerary' }).click()
  await expect(alice.getByText(/MIT \/ Cambridge walk added to the itinerary/)).toBeVisible()
  await expect(block(cara, /Draft MIT/)).toHaveCount(0)
  await cara.getByRole('tab', { name: 'Board' }).click()
  await expect(cara.locator('section[aria-label="Saturday, November 28"]').getByText('MIT / Cambridge walk')).toBeVisible()
})

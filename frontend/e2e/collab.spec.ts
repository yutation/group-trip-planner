import { expect, test, type Browser, type Page, type WebSocketRoute } from '@playwright/test'
import { PASSWORD, login, openTrip } from './helpers'

/**
 * Multi-browser collaboration flows against a real backend (fresh instance from scripts/e2e.sh,
 * seeded with the Boston trip owned by "alice").
 */
test.describe.configure({ mode: 'serial' })

let alice: Page
let dana: Page
let evan: Page
let inviteUrl = ''
let tripPath = ''

// Controls dana's WebSocket so tests can simulate a dropped connection or missed events.
const net = { allowConnect: true, dropServerMessages: false, sockets: [] as WebSocketRoute[] }

const day = (page: Page, label: string) => page.locator(`section[aria-label="${label}"]`)

async function joinWithInvite(browser: Browser, url: string, username: string, name: string, routeWs = false) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  if (routeWs) {
    await page.routeWebSocket(/\/ws\/trips\//, (ws) => {
      if (!net.allowConnect) {
        ws.close({ code: 4000, reason: 'simulated outage' })
        return
      }
      const server = ws.connectToServer()
      server.onMessage((m) => {
        if (!net.dropServerMessages) ws.send(m)
      })
      net.sockets.push(ws)
    })
  }
  await page.goto(url)
  await expect(page.getByText('Boston Thanksgiving 2026')).toBeVisible()
  await page.getByLabel('Your name (shown to the group)').fill(name)
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account & join' }).click()
  await expect(page.getByRole('heading', { name: 'Boston Thanksgiving 2026' })).toBeVisible()
  await expect(page.getByText('Live')).toBeVisible()
  return page
}

test('three people join through an invite link and see each other online', async ({ browser }) => {
  alice = await login(browser, 'alice')
  await openTrip(alice)
  tripPath = new URL(alice.url()).pathname
  await alice.getByRole('button', { name: 'Members and invites' }).click()
  await alice.getByRole('button', { name: 'Create link' }).click()
  inviteUrl = await alice.getByLabel('Invite link').inputValue()
  expect(inviteUrl).toContain('/join/')
  await alice.keyboard.press('Escape')

  dana = await joinWithInvite(browser, inviteUrl, 'dana', 'Dana', true)
  evan = await joinWithInvite(browser, inviteUrl, 'evan', 'Evan')
  await expect(alice.locator('[aria-label="3 online"]')).toBeVisible()
  await expect(dana.locator('[aria-label="3 online"]')).toBeVisible()
})

test('dragging an idea onto a slot in one browser shows up in the others', async () => {
  const handle = alice.getByRole('button', { name: 'Drag North End food walk onto a time slot' })
  const target = day(alice, 'Saturday, November 28').getByRole('button', { name: /^Evening .* show suggestions/ })
  await target.scrollIntoViewIfNeeded()
  await handle.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const to = (await target.boundingBox())!
  await alice.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await alice.mouse.down()
  await alice.mouse.move(from.x + 40, from.y + 10, { steps: 5 })
  await alice.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 })
  await alice.mouse.up()
  await expect(day(alice, 'Saturday, November 28').getByText('North End food walk')).toBeVisible()
  await expect(day(dana, 'Saturday, November 28').getByText('North End food walk')).toBeVisible()
  await expect(day(evan, 'Saturday, November 28').getByText('North End food walk')).toBeVisible()
})

test('comments appear live for someone viewing the same activity', async () => {
  await alice.getByRole('button', { name: /^Rockport day trip/ }).first().click()
  await dana.getByRole('button', { name: /^Rockport day trip/ }).first().click()
  await expect(alice.getByText('Dana also viewing')).toBeVisible()
  await dana.getByLabel('Write a comment').last().fill('Is it too windy in late November?')
  await dana.getByRole('button', { name: 'Comment', exact: true }).last().click()
  await expect(alice.getByText('Is it too windy in late November?')).toBeVisible()
})

test('a browser that loses its connection catches up after reconnecting', async () => {
  net.allowConnect = false
  for (const ws of net.sockets.splice(0)) await ws.close({ code: 4000, reason: 'simulated outage' })
  await expect(dana.getByRole('status').filter({ hasText: /Reconnecting|Offline/ })).toBeVisible()

  // Alice schedules Salem while Dana is disconnected (keyboard-friendly schedule dialog).
  await alice.getByRole('button', { name: 'Schedule Salem day trip' }).click()
  const dialog = alice.getByRole('dialog')
  await dialog.locator('li', { hasText: 'Full day' }).getByRole('button', { name: 'Add here' }).click()
  await expect(day(alice, 'Saturday, November 28').getByText('Salem day trip')).toBeVisible()
  await expect(day(dana, 'Saturday, November 28').getByText('Salem day trip')).toHaveCount(0)

  net.allowConnect = true
  await expect(dana.getByText('Live')).toBeVisible({ timeout: 40_000 })
  await expect(day(dana, 'Saturday, November 28').getByText('Salem day trip')).toBeVisible()
})

test('a stale edit is rejected with a conflict dialog and can be reapplied', async () => {
  const thursday = (p: Page) => day(p, 'Thursday, November 26')
  await thursday(alice).getByRole('button', { name: /^Boston Common \/ Public Garden walk(?! options)/ }).click()
  await thursday(dana).getByRole('button', { name: /^Boston Common \/ Public Garden walk(?! options)/ }).click()

  net.dropServerMessages = true // Dana stops hearing about changes, so her copy goes stale
  await alice.getByRole('textbox', { name: 'Notes', exact: true }).fill('Meet at the Park Street entrance')
  await alice.getByRole('button', { name: 'Save notes' }).click()
  await expect(alice.getByText('Notes saved')).toBeVisible()

  await dana.getByRole('textbox', { name: 'Notes', exact: true }).fill('Bring coffee')
  await dana.getByRole('button', { name: 'Save notes' }).click()
  const conflict = dana.getByRole('dialog', { name: 'Someone else changed this first' })
  await expect(conflict).toBeVisible()
  await expect(conflict.getByText('Meet at the Park Street entrance')).toBeVisible()
  net.dropServerMessages = false
  await conflict.getByRole('button', { name: 'Reapply my change' }).click()
  await expect(dana.getByText('Notes saved')).toBeVisible()
  await expect(alice.getByRole('textbox', { name: 'Notes', exact: true })).toHaveValue('Bring coffee')
})

test('Sunday is local-only: Newport is blocked with a reason and needs an explicit override', async () => {
  await alice.getByRole('button', { name: 'Schedule Newport, Rhode Island day trip' }).click()
  const dialog = alice.getByRole('dialog')
  const sunMorning = dialog.locator('li').filter({ hasText: 'Sun, Nov 29' }).filter({ hasText: 'Morning' })
  await expect(sunMorning.getByText('Blocked')).toBeVisible()
  await expect(sunMorning.getByText(/only allows local|Local only|only local allowed/i).first()).toBeVisible()
  await sunMorning.getByRole('button', { name: 'Override…' }).click()

  const override = alice.getByRole('dialog', { name: /conflicts with a hard rule/ })
  await expect(override.getByText(/local/i).first()).toBeVisible()
  await expect(override.getByRole('button', { name: 'Schedule anyway' })).toBeDisabled()
  await override.getByLabel('Reason for the override (required)').fill('Leaving at 6am, back by 2pm')
  await override.getByRole('button', { name: 'Schedule anyway' }).click()
  const sunday = day(alice, 'Sunday, November 29')
  await expect(sunday.getByText('Newport, Rhode Island day trip')).toBeVisible()
  await expect(sunday.getByText('Overridden').first()).toBeVisible()
})

test('Thanksgiving hours are flagged as uncertain, and the cloudy weather choice is visible', async () => {
  await alice.getByRole('button', { name: /^Museum of Fine Arts Boston/ }).first().click()
  await expect(alice.getByText('Needs verification').first()).toBeVisible()
  const sunday = day(alice, 'Sunday, November 29')
  await sunday.getByRole('button', { name: /^Morning .* show suggestions/ }).click()
  await expect(alice.getByLabel('Plan as')).toHaveValue('cloudy')
  await expect(alice.getByText('Cloudy').first()).toBeVisible()
})

test('phone layout and print view work', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const phone = await ctx.newPage()
  await phone.goto('/login')
  await phone.getByLabel('Username').fill('evan')
  await phone.getByLabel('Password').fill(PASSWORD)
  await phone.getByRole('button', { name: 'Log in' }).click()
  await expect(phone.getByRole('heading', { name: 'Trips' })).toBeVisible()
  await phone.goto(tripPath)
  await expect(phone.getByRole('navigation', { name: 'Sections' })).toBeVisible()
  await expect(phone.getByText('Thanksgiving meal / home gathering').first()).toBeVisible()
  await phone.getByRole('button', { name: 'Ideas' }).click()
  await expect(phone.getByLabel('Search activities')).toBeVisible()

  await alice.goto(`${tripPath}/print`)
  await expect(alice.getByRole('heading', { name: 'Boston Thanksgiving 2026' })).toBeVisible()
  await expect(alice.getByText('Newport, Rhode Island day trip')).toBeVisible()
})

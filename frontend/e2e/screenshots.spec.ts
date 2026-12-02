import { test } from '@playwright/test'
import { login, openTrip } from './helpers'

// Captures the walkthrough screenshots in docs/screenshots (run with SCREENSHOTS=1).
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture')

const out = (n: string) => `../docs/screenshots/${n}.png`

test('walkthrough screenshots', async ({ browser }) => {
  const page = await login(browser, 'alice')
  await page.screenshot({ path: out('01-trips') })
  await openTrip(page)
  await page.waitForTimeout(800)
  await page.screenshot({ path: out('02-board') })
  await page.getByRole('button', { name: /^Morning .* show suggestions/ }).last().click()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: out('03-slot-suggestions') })
  await page.getByRole('button', { name: /^Museum of Fine Arts/ }).first().click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: out('04-activity-detail') })
  await page.getByRole('tab', { name: 'Map' }).click()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: out('05-map') })
  await page.getByRole('tab', { name: 'Day' }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: out('06-day') })
  await page.getByRole('tab', { name: 'Rules' }).click()
  await page.screenshot({ path: out('07-rules') })
  const phone = await login(browser, 'alice', { width: 390, height: 844 })
  await openTrip(phone)
  await phone.waitForTimeout(800)
  await phone.screenshot({ path: out('08-mobile') })
})

import { expect, test } from '@playwright/test'
import { login, openTrip } from './helpers'
test('map tiles load (not the OSM "access blocked" image)', async ({ browser }) => {
  const page = await login(browser, 'alice')
  const tiles: { referer: string | undefined; size: number }[] = []
  page.on('response', async (r) => {
    if (r.url().includes('tile.openstreetmap.org')) tiles.push({ referer: r.request().headers()['referer'], size: (await r.body()).length })
  })
  await openTrip(page)
  await page.getByRole('tab', { name: 'Map' }).click()
  await expect.poll(() => tiles.length, { timeout: 15_000 }).toBeGreaterThan(4)
  await page.waitForTimeout(1000)
  console.log('tiles', tiles.length, 'referers', [...new Set(tiles.map((t) => t.referer))], 'sizes', tiles.map((t) => t.size).slice(0, 8))
  expect(tiles.every((t) => t.referer)).toBe(true)
})

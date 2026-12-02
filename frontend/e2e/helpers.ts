import { expect, type Browser, type Page } from '@playwright/test'

export const PASSWORD = 'password123'

export async function login(browser: Browser, username: string, viewport?: { width: number; height: number }): Promise<Page> {
  const ctx = await browser.newContext(viewport ? { viewport } : {})
  const page = await ctx.newPage()
  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible()
  return page
}

export async function openTrip(page: Page, name = 'Boston Thanksgiving 2026') {
  await page.getByRole('link', { name: new RegExp(name) }).first().click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  // The phone header shows the connection as an icon only, so check the status region's text on desktop.
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await expect(page.getByText('Live')).toBeVisible()
}

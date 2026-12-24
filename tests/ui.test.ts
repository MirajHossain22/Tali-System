// The real app in a real browser (the installed Chrome or Edge) on the test database of tests/stack.mjs: `npm run test:ui`.
// Pictures of every screen are saved in .test-stack/pictures.
import { createClient } from '@supabase/supabase-js'
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { type Browser, chromium, type Page } from 'playwright-core'
import { build, preview, type PreviewServer } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { addMonths, monthEnd, monthStart, showDate } from '../src/lib/dates'
import { today } from '../src/lib/money'

const PORT = 4179
const URL = `http://localhost:${PORT}`
const PICTURES = '.test-stack/pictures'
const PHONE = { width: 390, height: 844 }
const LAST_MONTH = addMonths(monthStart(today()), -1)

describe.skipIf(import.meta.env.MODE !== 'ui')('the app in a browser', () => {
  const run = Date.now().toString(36).slice(-5)
  const names = {
    section: `Shop ${run}`, supplier: `Mill ${run}`, customer: `Customer ${run}`, staff: `Asha ${run}`, second: `Badal ${run}`, product: `Rice ${run}`,
  }
  const problems: string[] = []
  let browser: Browser
  let server: PreviewServer
  let page: Page
  const logins: Record<string, { login: string; password: string }> = {}

  /** Every page collects its own mistakes, so a screen that only warns in the console also fails the test. */
  async function open(size = { width: 1280, height: 860 }, colorScheme: 'light' | 'dark' = 'light') {
    const context = await browser.newContext({ viewport: size, colorScheme, timezoneId: 'Asia/Dhaka', locale: 'en-GB' })
    const next = await context.newPage()
    next.on('pageerror', (e) => problems.push(`${next.url()}: ${e.message}`))
    next.on('console', (m) => {
      // Refused sign-ins are part of the test; the browser logs them as failed requests.
      if (m.type() === 'error' && !m.text().includes('status of 400')) problems.push(`${next.url()}: ${m.text()}`)
    })
    next.setDefaultTimeout(8_000)
    return next
  }
  const button = (name: string | RegExp, on = page) => on.getByRole('button', { name, exact: typeof name === 'string' })
  const field = (label: string | RegExp, on = page) => on.getByLabel(label, { exact: typeof label === 'string' })
  /** Short lists are a select, long ones a box to type in. The name of a select includes its options, so match only how it starts. */
  async function choose(label: string, value: string, nth = 0, on = page) {
    const control = on.locator('main').getByLabel(new RegExp(`^${label}`)).nth(nth)
    if (await control.evaluate((e) => e.tagName) === 'SELECT') await control.selectOption({ label: value })
    else await control.fill(value)
  }
  const saved = (text: string | RegExp) => expect.poll(async () => (await page.getByRole('alert').allTextContents()).join(' | '), { timeout: 8_000 }).toMatch(text)
  const visit = async (hash: string, on = page) => {
    await on.goto(`${URL}/#/${hash}`)
    await expect.poll(() => on.getByText('Loading…').count(), { timeout: 8_000 }).toBe(0)
  }
  const text = (on = page) => on.locator('main').innerText()
  async function openPerson(name: string) {
    await visit('people')
    await field('Name or phone').fill(name)
    await page.getByRole('link', { name }).click()
    await page.getByRole('link', { name: '← Everyone' }).waitFor() // the list shows amounts as well
    await expect.poll(() => page.getByText('Loading…').count()).toBe(0)
  }
  async function signIn(on: Page, login: string, password: string) {
    await on.goto(URL)
    await on.locator('input[name=login]').fill(login)
    await on.locator('input[name=password]').fill(password)
    await button('Sign in', on).click()
  }
  async function choosePassword(on: Page, password: string) {
    await on.getByText('Choose your own password').waitFor()
    await on.locator('input[name=new]').fill(password)
    await on.locator('input[name=repeat]').fill(password)
    await button('Save new password', on).click()
  }

  beforeAll(async () => {
    const status = execSync('npx supabase status -o env --workdir .test-stack', { encoding: 'utf8' })
    const value = (name: string) => status.match(new RegExp(`^${name}="?([^"\\r\\n]*)"?`, 'm'))![1]
    process.env.VITE_SUPABASE_URL = value('API_URL')
    process.env.VITE_SUPABASE_ANON_KEY = value('PUBLISHABLE_KEY')

    // The first owner is made by hand, as described in the README.
    const admin = createClient(value('API_URL'), value('SECRET_KEY'), { auth: { persistSession: false } })
    logins.owner = { login: `boss-${run}`, password: 'given-by-hand' }
    const { data, error } = await admin.auth.admin.createUser({
      email: `boss-${run}@tali.internal`, password: logins.owner.password, email_confirm: true, user_metadata: { must_change_password: true },
    })
    if (error) throw error
    const profile = await admin.from('profiles').insert({ user_id: data.user.id, full_name: `Boss ${run}`, role: 'owner' })
    if (profile.error) throw profile.error

    mkdirSync(PICTURES, { recursive: true })
    const outDir = '.test-stack/dist'
    await build({ mode: 'production', logLevel: 'warn', build: { outDir, emptyOutDir: true } })
    // The same security rules as on the real host, so anything they would block fails here first.
    const policy = readFileSync('public/_headers', 'utf8').match(/Content-Security-Policy: (.*)/)![1].trim()
    const headers = { 'Content-Security-Policy': policy.replace('https://*.supabase.co', value('API_URL')) }
    server = await preview({ build: { outDir }, preview: { port: PORT, strictPort: true, headers }, logLevel: 'warn' })
    browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }))
    page = await open()
  }, 90_000)

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') await page.screenshot({ path: `${PICTURES}/FAILED.png`, fullPage: true })
  })

  afterAll(async () => {
    await browser?.close()
    await server?.close()
  })

  it('signs in with a short name and asks for an own password first', async () => {
    await signIn(page, logins.owner.login, 'not-the-password')
    await saved('Wrong login or password')
    await signIn(page, ` ${logins.owner.login.toUpperCase()} `, logins.owner.password)
    await choosePassword(page, 'my-own-password')
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
    logins.owner.password = 'my-own-password'
  })

  it('sets up the company, a section, people and a product', async () => {
    await visit('setup')
    await field('Name').fill('Rtmart Test')
    await field('Address').fill('12 Test Road, Dhaka')
    await button('Save company').click()
    await saved('Company details saved')
    await field('New section').fill(names.section)
    await button('Add section').click()
    await saved('Section added')

    for (const [name, kind] of [[names.supplier, 'supplier'], [names.customer, 'customer'], [names.staff, 'staff'], [names.second, 'staff']]) {
      await visit('people')
      await button('+ Add person').click()
      const window = page.getByRole('dialog')
      await window.getByLabel('Name').fill(name)
      await window.getByLabel(kind, { exact: true }).check()
      await window.getByRole('button', { name: 'Add person' }).click()
      await page.getByRole('heading', { name }).waitFor()
    }

    await visit('stock?view=products')
    await button('+ Add product').click()
    const window = page.getByRole('dialog')
    await window.getByLabel('Product name').fill(names.product)
    await window.getByLabel('Unit').fill('kg')
    await window.getByLabel(/Selling price/).fill('80')
    await window.getByLabel(/Warn when/).fill('5')
    await window.getByRole('button', { name: 'Add product' }).click()
    await window.waitFor({ state: 'detached' })
    await field('Search').fill(names.product)
    expect(await page.locator('tbody tr').count()).toBe(1)
  })

  it('takes the opening cash and stock', async () => {
    await visit('entry?kind=opening_have')
    await choose('Section', names.section)
    await choose('To', 'Cash in Hand')
    await field(/^Amount/).fill('৫০,০০০') // Bangla digits
    await field('Description').fill('Opening cash')
    await button('Save').click()
    await saved('Saved ৳50,000.00')

    await visit('stock?view=opening')
    await choose('Section', names.section)
    await field(`Quantity: ${names.product}`).fill('10')
    await field(`Cost of one: ${names.product}`).fill('50')
    await button('Save opening stock').click()
    await saved('Saved the opening stock of 1 products')
  })

  it('records a bill with goods and an expense, and pays part of it', async () => {
    await visit('bills?view=new')
    await choose('Section', names.section)
    await choose('Supplier', names.supplier)
    await choose('What', names.product)
    await field(/^Quantity/).fill('20')
    await field('or total (৳)').fill('1200')
    await button('+ Add item').click()
    await choose('What', 'Transport', 1)
    await field('Name').fill('Van to the shop')
    await field('Price of one (৳)').nth(1).fill('150')
    expect(await text()).toContain('৳1,350.00')
    await button('Save bill').click()
    await saved('still to pay ৳1,350.00')

    await visit('bills?view=open')
    await choose('Section', names.section)
    await page.locator('details.bill summary').first().click()
    await choose('Pay from', 'Cash in Hand')
    await field('Amount to pay (৳)').fill('1000')
    await button('Save payment').click()
    await expect.poll(() => text()).toContain('To pay: ৳350.00')
  })

  it('sells for cash and on credit, prints an invoice and collects', async () => {
    await visit('sales?view=new')
    await choose('Section', names.section)
    await choose('What', names.product)
    await expect.poll(() => text()).toContain('30 kg in stock')
    expect(await field('Price of one (৳)').inputValue()).toBe('80.00')
    await field(/^Quantity/).fill('31')
    expect(await text()).toContain('Only 30 kg in stock')
    await field(/^Quantity/).fill('2.5')
    await button('Cash in Hand').click()
    await button(/^Save sale/).click()
    await saved('Saved sale of ৳200.00')
    await page.getByRole('link', { name: 'Open the invoice' }).click()
    await page.locator('.paper').waitFor()
    const invoice = await page.locator('.paper').innerText()
    for (const part of ['Rtmart Test', '12 Test Road, Dhaka', 'Walk-in customer', '2.5 kg', '200.00']) expect(invoice).toContain(part)
    await page.pdf({ path: `${PICTURES}/invoice.pdf`, format: 'A4' })

    await visit('sales?view=new')
    await choose('What', names.product)
    await field(/^Quantity/).fill('20')
    await field(/^Discount/).fill('100')
    await button('Nothing yet').waitFor({ state: 'detached' }) // a walk-in customer cannot pay later
    await choose('Customer', names.customer)
    await button('Nothing yet').click()
    await button('Save sale').click()
    await saved('still due ৳1,500.00')

    await visit('sales?view=open')
    await choose('Section', names.section)
    await page.locator('details.bill summary').first().click()
    await choose('Received in', 'Bank Account').catch(() => choose('Received in', 'Bank'))
    await field('Amount received (৳)').fill('900')
    await button('Save money received').click()
    await expect.poll(() => text()).toContain('To collect: ৳600.00')
  })

  it('records daily expense, meals, salary and a stock count', async () => {
    await visit('daily')
    await choose('Section', names.section)
    await choose('Paid from', 'Cash in Hand')
    await button('Tea and Refreshment').click()
    await field(/^Amount/).fill('120')
    await button('Save').click()
    await saved(/Saved/)

    await visit('meals')
    await choose('Section', names.section)
    await field(names.staff).fill('2')
    await field(names.second).fill('1.5')
    await button('Save meals').click()
    await saved(/Saved/)

    await visit('stock?view=count')
    await choose('Section', names.section)
    await field(`Counted: ${names.product}`).fill('7')
    await button('Save count').click()
    await saved('Stock now matches it')

    await visit('salary')
    await choose('Section', names.section)
    for (const name of [names.staff, names.second]) {
      await page.locator('fieldset', { hasText: name }).getByLabel('Salary (৳)').fill('10000')
    }
    await button('Save salary sheet').click()
    await expect.poll(() => text()).toContain('To pay: ৳20,000.00')
    await page.pdf({ path: `${PICTURES}/salary-sheet.pdf`, format: 'A4' })
    await page.getByText('Pay all 2 people at once').click()
    const payAll = page.locator('details.card')
    await payAll.getByLabel('Pay from').selectOption({ label: 'Cash in Hand' })
    page.once('dialog', (d) => void d.accept())
    await payAll.getByRole('button', { name: /^Pay/ }).click()
    await expect.poll(() => text()).toContain('To pay: ৳0.00')
  })

  it('reports exactly what happened', async () => {
    // Goods: 10 at 50 + 20 at 60 = 1,700 for 30 kg. Sold 22.5 kg for 1,275.00; 7.5 kg left, 0.5 kg missing at the count.
    await visit('reports?view=profit')
    await choose('Section', names.section)
    await expect.poll(() => text()).toContain('Gross profit')
    const report = await text()
    for (const line of ['Sales\t1,700.00', 'Cost of Goods Sold\t1,275.00', 'Gross profit\n৳396.67', 'Net loss\n৳19,873.33', 'Staff Salary\t20,000.00', 'Tea and Refreshment\t120.00']) {
      expect(report.replace(/ +/g, ' ')).toContain(line)
    }
    await page.pdf({ path: `${PICTURES}/profit.pdf`, format: 'A4' })

    // Cash: 50,000 − 1,000 bill + 200 sale − 120 tea − 20,000 salary.
    await visit('reports?view=book')
    await choose('Section', names.section)
    await expect.poll(async () => (await page.locator('tbody tr').last().innerText()).replace(/\s+/g, ' ')).toContain('29,080.00')

    await visit('balances')
    await choose('Section', names.section)
    await expect.poll(() => text()).toContain('29,080.00')
    const have = (await page.locator('.columns-2 > table tbody tr').last().innerText()).match(/[\d,]+\.\d\d/)![0]
    expect(await page.locator('.columns-2 .total').innerText()).toContain(have)

    await visit('reports?view=products')
    await choose('Section', names.section)
    await expect.poll(() => text()).toContain('22.5 kg')

    await visit('ledger')
    await field('Description or entry number').fill(`van to the shop ${run}`)
    await expect.poll(() => text()).toContain('Nothing found')
    await field('Description or entry number').fill('Opening cash')
    await expect.poll(() => text()).toContain('Opening cash')
  })

  it('cancels a wrong record and keeps both in the books', async () => {
    await visit('entry')
    await choose('Section', names.section)
    await choose('From', 'Cash in Hand')
    await choose('To', 'Transport')
    await field(/^Amount/).fill('77')
    await field('Description').fill(`Wrong ${run}`)
    await button('Save').click()
    await saved('Saved ৳77.00')
    await visit('ledger')
    await field('Description or entry number').fill(`Wrong ${run}`)
    await expect.poll(() => page.locator('tbody tr').count()).toBe(1)
    page.once('dialog', (d) => void d.accept('typed twice'))
    await button('Cancel').click()
    await expect.poll(() => text()).toContain('cancelled by #')
  })

  it('divides the cost of a month of meals, and can undo it', async () => {
    await visit('meals')
    await page.getByRole('link', { name: '+ Bazar' }).click()
    await choose('Section', names.section)
    await field('Date').fill(LAST_MONTH)
    await choose('From', 'Cash in Hand')
    await field(/^Amount/).fill('700')
    await field('Description').fill('Bazar')
    await button('Save').click()
    await saved('Saved ৳700.00')

    await visit('meals')
    await choose('Section', names.section)
    await field('Date').fill(LAST_MONTH)
    await field(names.staff).fill('2')
    await field(names.second).fill('1.5')
    await button('Save meals').click()
    await expect.poll(() => text()).toContain('one meal ৳200.00')
    await button('Settle month').click()
    await expect.poll(() => text()).toContain('are settled')
    await expect.poll(() => text()).toMatch(/-400\.00[^]*-300\.00/)
    page.once('dialog', (d) => void d.accept('counted wrong'))
    await button('Cancel settlement').click()
    await button('Save meals').waitFor()
    expect(await text()).not.toContain('-400.00')
  })

  it('closes a month, refuses changes in it, and reopens it', async () => {
    await visit('reports?view=close')
    page.once('dialog', (d) => void d.accept())
    await button(/^Close up to/).click()
    await expect.poll(() => text()).toContain(`Closed up to ${showDate(monthEnd(LAST_MONTH))}.`)

    await visit('entry')
    await choose('Section', names.section)
    await field('Date').fill(LAST_MONTH)
    await choose('From', 'Cash in Hand')
    await choose('To', 'Transport')
    await field(/^Amount/).fill('5')
    await field('Description').fill('Too late')
    await button('Save').click()
    await saved(/closed/)

    await visit('reports?view=close')
    page.once('dialog', (d) => void d.accept())
    await button(/^Reopen/).click()
    await expect.poll(() => text()).not.toContain(showDate(monthEnd(LAST_MONTH)) + '. Nobody')
  })

  it('records partner money, shares profit and plans a loan', async () => {
    const partner = `Partner ${run}`
    await visit('people')
    await button('+ Add person').click()
    await page.getByRole('dialog').getByLabel('Name').fill(partner)
    await page.getByRole('dialog').getByLabel('partner', { exact: true }).check()
    await page.getByRole('dialog').getByRole('button', { name: 'Add person' }).click()
    await page.getByRole('link', { name: 'Invest' }).click() // opens New entry, already filled in
    await choose('Section', names.section)
    await choose('To', 'Cash in Hand')
    await field(/^Amount/).fill('100000')
    await field('Description').fill('First investment')
    await button('Save').click()
    await saved('Saved ৳1,00,000.00')

    await visit('share')
    await choose('Section', names.section)
    await field(/^Amount to share/).fill('1000')
    await page.locator('label.row', { hasText: partner }).locator('input').fill('100')
    page.once('dialog', (d) => void d.accept()) // the section made a loss, so the app asks first
    await button('Share profit').click()
    await saved(/৳1,000.00/)

    await openPerson(partner)
    expect(await text()).toMatch(/Partner Investment\s+1,00,000\.00/)
    expect(await text()).toMatch(/Profit Share Payable\s+1,000\.00/)
    expect(await page.getByText('Plan loan instalments').count()).toBe(0) // nothing to plan without a loan

    await visit('entry?kind=loan_taken')
    await choose('Section', names.section)
    await choose('To', 'Cash in Hand')
    await choose('Person', partner)
    await field(/^Amount/).fill('15000')
    await field('Description').fill('Loan from partner')
    await button('Save').click()
    await saved('Saved ৳15,000.00')
    await openPerson(partner)
    await page.getByText('Plan loan instalments').click()
    await field('First due date').fill(LAST_MONTH)
    await field(/^Amount each month/).fill('5000')
    await field('Number of months').fill('4')
    await button('Add instalments').click()
    await saved('only ৳15,000.00 of this loan is left')
    await field('Number of months').fill('3')
    await button('Add instalments').click()
    await expect.poll(() => page.getByRole('button', { name: 'Remove' }).count()).toBe(3)
    expect(await text()).toContain('Overdue')
    page.once('dialog', (d) => void d.accept())
    await button('Remove').first().click()
    await expect.poll(() => page.getByRole('button', { name: 'Remove' }).count()).toBe(2)
  })

  it('changes a product and a person, and warns on the dashboard', async () => {
    await visit('stock?view=products')
    await field('Search').fill(names.product)
    await button('Edit').click()
    const window = page.getByRole('dialog')
    await window.getByLabel(/^Warn when/).fill('8')
    await window.getByRole('button', { name: 'Save changes' }).click()
    await window.waitFor({ state: 'detached' })

    await visit('bills?view=new')
    await choose('Section', names.section)
    await field('Bill date').fill(LAST_MONTH)
    await choose('Supplier', names.supplier)
    await choose('What', 'Rent')
    await field('Name').fill('Shop rent')
    await field('Price of one (৳)').fill('3000')
    await field(/^Pay the rest by/).fill(monthEnd(LAST_MONTH))
    await button('Save bill').click()
    await saved('still to pay ৳3,000.00')

    await visit('dashboard')
    await expect.poll(() => text()).toMatch(/bills? overdue/)
    expect(await text()).toContain('running low')
    await page.getByRole('link', { name: /running low/ }).click()
    await expect.poll(() => text()).toContain(names.product)
    await page.getByRole('link', { name: names.product }).click() // everything that came in and went out
    await expect.poll(() => text()).toMatch(/\+10[^]*Opening stock|Opening stock[^]*\+10/)

    await visit('people')
    await field('Name or phone').fill(names.customer)
    await page.getByRole('link', { name: names.customer }).click()
    await button('Edit').click()
    await window.getByLabel(/^Phone/).fill('01700000000')
    await window.getByLabel(/^Active/).uncheck()
    await window.getByRole('button', { name: 'Save changes' }).click()
    await window.waitFor({ state: 'detached' })
    expect(await text()).toMatch(/Former[^]*01700000000/)
  })

  it('exports a report that Excel can add up', async () => {
    await visit('reports?view=profit')
    await choose('Section', names.section)
    await expect.poll(() => text()).toContain('Gross profit')
    const [download] = await Promise.all([page.waitForEvent('download'), button('Excel (CSV)').click()])
    const file = readFileSync((await download.path())!, 'utf8')
    expect(file.startsWith('\uFEFFReport,')).toBe(true)
    for (const line of ['Sales,1700', 'Cost of Goods Sold,1275', 'Staff Salary,20000']) expect(file).toContain(line)
  })

  it('creates logins for an accountant and a staff member', async () => {
    for (const role of ['accountant', 'staff'] as const) {
      await visit('users')
      await button('+ Add user').click()
      const window = page.getByRole('dialog')
      await window.getByLabel('Full name').fill(`${role} ${run}`)
      await window.getByLabel(/Login name/).fill(`${role}-${run}`)
      await window.getByRole('radio', { name: role === 'staff' ? /^Staff/ : /^Accountant/ }).check()
      if (role === 'staff') {
        const who = window.getByLabel(/^This user is/)
        if (await who.evaluate((e) => e.tagName) === 'SELECT') await who.selectOption({ label: names.staff })
        else await who.fill(names.staff)
      }
      await window.getByRole('button', { name: 'Create user' }).click()
      await page.getByText('It is not shown again').waitFor()
      const [login, password] = await page.locator('.notice code').allTextContents()
      expect(login).toBe(`${role}-${run}`)
      logins[role] = { login, password }
      await button('Done').click()
    }
    await visit('history')
    await expect.poll(() => text()).toContain(`accountant ${run}`)
  })

  it('records a mistake in the app for the owner', async () => {
    const other = await open()
    await signIn(other, logins.owner.login, logins.owner.password)
    await other.getByRole('heading', { name: 'Dashboard' }).waitFor()
    await other.route('**/rest/v1/rpc/account_totals', (route) =>
      route.fulfill({ status: 500, json: { code: 'XX000', message: 'Broken on purpose', details: null, hint: null } }))
    await visit('reports', other)
    await other.getByText('Broken on purpose').waitFor()
    await visit('history?view=errors', other)
    await expect.poll(() => text(other)).toContain('Broken on purpose')
    expect(await text(other)).toMatch(new RegExp(`Boss ${run}[^]*Screen #/reports, code XX000`))
    await other.context().close()
    expect(problems.splice(0).filter((p) => !p.includes('status of 500'))).toEqual([])
  })

  it('has no broken screen on a computer or a phone', async () => {
    const screens = [
      'dashboard', 'sales?view=new', 'sales?view=day', 'sales?view=open', 'sales?view=all', 'bills?view=open', 'bills?view=all', 'bills?view=new', 'daily',
      'entry', 'stock', 'stock?view=products', 'stock?view=count', 'stock?view=opening', 'costing', 'people', 'salary', 'meals', 'share', 'ledger',
      'balances', 'reports', 'reports?view=book', 'reports?view=products', 'reports?view=close', 'setup', 'users', 'history', 'history?view=errors',
      'account', 'help',
    ]
    for (const [name, size] of [['computer', { width: 1280, height: 860 }], ['phone', PHONE]] as const) {
      await page.setViewportSize(size)
      for (const hash of screens) {
        await visit(hash)
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        if (wide > 0) problems.push(`${name} ${hash}: ${wide}px too wide`)
        await page.screenshot({ path: `${PICTURES}/${name}-${hash.replace(/\W+/g, '-')}.png`, fullPage: true })
      }
    }
    await page.setViewportSize({ width: 1280, height: 860 })
    expect(problems).toEqual([])
  }, 90_000)

  it('gives an accountant everything except users and history, on a phone with its Back button', async () => {
    const phone = await open(PHONE)
    await signIn(phone, logins.accountant.login, logins.accountant.password)
    await choosePassword(phone, 'accountant-own-password')
    await phone.getByRole('heading', { name: 'Dashboard' }).waitFor()
    await phone.getByRole('navigation', { name: 'Main screens' }).getByRole('link', { name: 'Sales' }).click()
    await phone.getByRole('heading', { name: 'Sales' }).waitFor()
    await button('Menu', phone).click()
    const menu = phone.getByRole('dialog', { name: 'Menu' })
    expect(await menu.getByRole('link', { name: 'Users' }).count()).toBe(0)
    await phone.screenshot({ path: `${PICTURES}/phone-menu.png` })
    await menu.getByRole('link', { name: 'Reports' }).click()
    await phone.getByRole('heading', { name: 'Reports' }).waitFor()
    await phone.goBack()
    await phone.getByRole('heading', { name: 'Sales' }).waitFor()
    await visit('users', phone) // typing the address does not help either
    await phone.getByRole('heading', { name: 'Dashboard' }).waitFor()
    await phone.context().close()
  })

  it('shows a staff member only their own records', async () => {
    const phone = await open(PHONE)
    await signIn(phone, logins.staff.login, logins.staff.password)
    await choosePassword(phone, 'staff-own-password')
    await phone.getByRole('heading', { name: 'My records' }).waitFor()
    await expect.poll(() => text(phone)).toContain('10,000.00')
    expect(await text(phone)).not.toContain(names.second)
    await phone.screenshot({ path: `${PICTURES}/phone-staff.png`, fullPage: true })
    await visit('dashboard', phone)
    await phone.getByRole('heading', { name: 'My records' }).waitFor()
    await phone.context().close()
    expect(problems).toEqual([])
  })

  it('gives a new password to someone who forgot it, and takes access away', async () => {
    const card = page.locator('.bill', { hasText: logins.accountant.login })
    await visit('users')
    page.once('dialog', (d) => void d.accept())
    await card.getByRole('button', { name: 'New password' }).click()
    await page.getByText('It is not shown again').waitFor()
    const [login, password] = await page.locator('.notice code').allTextContents()
    expect(login).toBe(logins.accountant.login)

    const phone = await open(PHONE)
    await signIn(phone, login, 'accountant-own-password')
    await phone.getByText('Wrong login or password').waitFor()
    await signIn(phone, login, password)
    await choosePassword(phone, 'another-own-password')
    await phone.getByRole('heading', { name: 'Dashboard' }).waitFor()

    await card.getByRole('button', { name: 'Edit' }).click()
    await page.getByRole('dialog').getByLabel(/May sign in/).uncheck()
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click()
    await card.getByText('No access').waitFor()
    await phone.reload()
    await phone.getByText('Your account has no access. Ask the owner.').waitFor()
    await phone.context().close()
  })

  it('looks right in dark mode, and the chart answers to the keyboard', async () => {
    const dark = await open(undefined, 'dark')
    await signIn(dark, logins.owner.login, logins.owner.password)
    await dark.locator('.month').last().focus()
    await dark.locator('.month').last().getByText(/Loss|Profit/).waitFor()
    for (const hash of ['dashboard', 'sales?view=new', 'reports', 'users']) {
      await visit(hash, dark)
      if (hash === 'dashboard') await dark.locator('.month').last().focus()
      await dark.screenshot({ path: `${PICTURES}/dark-${hash.replace(/\W+/g, '-')}.png`, fullPage: true })
    }
    await dark.context().close()
    expect(problems).toEqual([])
  })

  it('saves once when the answer never arrives and Save is pressed again', async () => {
    const slow = await open()
    await slow.clock.install() // so the test need not wait 20 seconds
    await signIn(slow, logins.owner.login, logins.owner.password)
    await slow.getByRole('heading', { name: 'Dashboard' }).waitFor()
    const ids: string[] = []
    let stored = 0
    await slow.route('**/rest/v1/rpc/post_entry', async (route) => {
      ids.push(route.request().postDataJSON().p_request_id)
      const response = await route.fetch() // the server saves it...
      stored++
      if (ids.length > 1) await route.fulfill({ response }) // ...but its first answer gets lost
    })

    const memo = `Lost answer ${run}`
    await visit('entry?kind=transfer', slow)
    await choose('Section', names.section, 0, slow)
    await choose('From', 'Cash in Hand', 0, slow)
    await choose('To', 'Bank', 0, slow)
    await field(/^Amount/, slow).fill('5')
    await field('Description', slow).fill(memo)
    await button('Save', slow).click()
    await expect.poll(() => stored).toBe(1)
    expect(await text(slow)).toContain('Saving…')
    await slow.clock.fastForward(21_000)
    const alert = slow.getByRole('alert')
    await expect.poll(() => alert.allTextContents()).toEqual([expect.stringMatching(/^Not confirmed: The server did not answer in time\. Press Save again/)])

    await button('Save', slow).click()
    await expect.poll(() => alert.allTextContents()).toEqual([expect.stringContaining('Saved ৳5.00')])
    expect(ids).toEqual([ids[0], ids[0]])
    await visit('ledger', slow)
    await expect.poll(() => slow.getByText(memo).count()).toBe(1)
    await slow.context().close()
  })

  it('says so when the internet is gone, and does not lose a half-filled form', async () => {
    await visit('sales?view=new')
    await field(/^Discount/).fill('12')
    await page.context().setOffline(true)
    await expect.poll(() => text()).toContain('No internet')
    await visit('sales?view=day').catch(() => {})
    await page.context().setOffline(false)
    await visit('sales?view=new')
    expect(await field(/^Discount/).inputValue()).toBe('12')
  })
})

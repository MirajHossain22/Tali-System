import { link } from '../lib/route'
import type { Profile } from '../lib/types'
import FirstSteps from './FirstSteps'

export default function Help({ role }: { role: Profile['role'] }) {
  return (
    <section className="help">
      {role !== 'staff' && (
        <>
          <h2>Every day</h2>
          <dl>
            <dt>Sold something</dt>
            <dd><a href={link('sales', { view: 'new' })}>Sales → New sale</a>. A walk-in customer pays now; choose a customer to sell on credit. Print the invoice after saving.</dd>
            <dt>A customer pays later</dt>
            <dd><a href={link('sales', { view: 'open' })}>Sales → To collect</a>, open the sale and save the money received.</dd>
            <dt>Bought goods, or got a bill</dt>
            <dd><a href={link('bills', { view: 'new' })}>Bills → New bill</a>. Goods from your product list go into stock. Pay it now or later under "To pay".</dd>
            <dt>Tea, sugar, tissue, transport…</dt>
            <dd><a href={link('daily')}>Daily expense</a>.</dd>
            <dt>Loan, partner money, advance, bank transfer</dt>
            <dd><a href={link('entry')}>New entry</a>, then choose what happened.</dd>
            <dt>End of the day</dt>
            <dd>
              Count the cash box and compare it with <a href={link('reports', { view: 'book' })}>Reports → Cash book</a>.
              If they differ, look for a missing entry the same day; it only gets harder later.
            </dd>
          </dl>

          <h2>Every month</h2>
          <dl>
            <dt>Salary</dt>
            <dd><a href={link('salary')}>Salary</a>: record what everyone earned, then pay. Festival bonus, incentive and advance have their own boxes. Print the sheet for signatures.</dd>
            <dt>Meals</dt>
            <dd><a href={link('meals')}>Meals</a>: enter meals every day; after the month, settle it. Each person's share comes out of their deposit.</dd>
            <dt>Stock</dt>
            <dd><a href={link('stock', { view: 'count' })}>Stock → Count stock</a>: count what is really there. The difference is booked as a loss or gain.</dd>
            <dt>Profit</dt>
            <dd><a href={link('reports')}>Reports</a> for the result, <a href={link('share')}>Profit share</a> to divide it between partners. The owner then closes the month, so nobody can change it.</dd>
          </dl>

          <h2>Made a mistake?</h2>
          <p>
            Nothing can be edited or deleted; that is what makes the books trustworthy. Press <strong>Cancel</strong> on the wrong record, type
            the reason, and enter it again correctly. Both stay visible in the <a href={link('ledger')}>Ledger</a>, and totals count only the correct one.
            Cancel the payments of a bill or sale before the bill or sale itself.
          </p>

          <h2>What the words mean</h2>
          <dl>
            <dt>Section</dt><dd>A part of the company with its own money, stock and profit.</dd>
            <dt>Due</dt><dd>Money that is owed and not paid yet.</dd>
            <dt>Average cost</dt><dd>What one piece of the goods in stock cost you on average. Profit on a sale is the price minus this.</dd>
            <dt>Opening balance</dt><dd>What you already had or owed on the day you started with Tali.</dd>
            <dt>Settle</dt><dd>To divide the cost of a month's meals between the people who ate.</dd>
          </dl>
          <FirstSteps />
        </>
      )}

      <h2>Tali on your phone or computer</h2>
      <dl>
        <dt>Android</dt><dd>Open this address in Chrome, open the ⋮ menu and choose "Install app" or "Add to Home screen".</dd>
        <dt>Windows</dt><dd>Open this address in Chrome or Edge and press the install button at the right end of the address bar.</dd>
        <dt>Internet</dt><dd>Tali needs it. If a save is "not confirmed", press Save again without changing anything; it is never saved twice.</dd>
        <dt>Password</dt><dd>Change it under <a href={link('account')}>My account</a>. Forgotten? The owner sets a new one under Users. Never share a login: every record shows who made it.</dd>
      </dl>
    </section>
  )
}

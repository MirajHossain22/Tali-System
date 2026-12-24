import { link } from '../lib/route'

/** What to do before the first real entry. Shown while the books are still empty, and in Help. */
export default function FirstSteps() {
  return (
    <section>
      <h2>Getting started</h2>
      <p>Do these once, in this order. Choose one start date, for example the first day of a month, and use it for every opening balance.</p>
      <ol className="steps">
        <li><a href={link('setup')}>Setup</a>: company name, address and phone, your sections, and every cash box, bank account and bKash number.</li>
        <li><a href={link('people')}>People</a>: partners, directors, staff, suppliers, customers and lenders.</li>
        <li><a href={link('stock', { view: 'products' })}>Products</a>: the goods you buy and sell.</li>
        <li>
          <a href={link('entry', { kind: 'opening_have' })}>Opening balances</a>: money in each account, dues from customers, loans given,
          and with <a href={link('entry', { kind: 'opening_owe' })}>what you owe</a> the dues to suppliers, loans taken and partner investments.
        </li>
        <li><a href={link('stock', { view: 'opening' })}>Opening stock</a>: how much of each product you have and what one costs you.</li>
        <li><a href={link('balances')}>Balances</a>: compare every figure with your old book. Correct it now, before daily work starts.</li>
        <li><a href={link('users')}>Users</a>: give everyone a login of their own (owner only).</li>
      </ol>
    </section>
  )
}

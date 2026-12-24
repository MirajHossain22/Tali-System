# Tali System: requirements and sign-off

## Purpose
One record of Rtmart's money, used on Windows and Android, for all sections.

## Users
| Role | Can do |
|---|---|
| Owner | Everything, including users, company details, sections, accounts, month closing, the change history and app errors |
| Accountant | Record and cancel sales, entries, bills, stock, salary, meals, costing and profit shares; receive and make payments; manage people and products |
| Staff | See only their own meals and salary |

## Money rules (built and tested)
- Every entry says where money came from and where it went, and both sides are equal.
- Saved entries cannot be edited or deleted. A mistake is cancelled with a reason; both records stay.
- Pressing Save twice, or retrying after a lost connection without changing the entry, saves once.
- Amounts are exact to the paisa. Future dates are refused.
- Partner investment and loans are kept separate.
- A bill's total is calculated from its items. Paid and remaining amounts are calculated from its payments.
- A payment cannot be more than what remains on the bill, even if two people pay at the same moment.
- The same bill number from the same supplier is refused.
- A bill with payments cannot be cancelled until its payments are cancelled.
- Each person has one salary per month and section. Salary and profit share payments cannot be more than what is owed.
- An advance taken back from salary cannot be more than the person still has to return.
- Meal cost is shared by meals eaten, exact to the paisa. A settled month cannot be changed unless the settlement is cancelled.
- Nobody can add or cancel entries in a closed month. Only the owner can close or reopen months.
- Balances are calculated from entries. Only the opening balances are typed, and each is accepted once per section, account and person.

- Goods cannot be sold when they are not in stock in that section, even if two people sell at the same moment.
- Goods in stock are valued at their average cost. That cost becomes an expense when they are sold, lost or found damaged at a count.
- A walk-in customer pays in full. Only a named customer can buy on credit.
- A purchase cannot be cancelled when its goods are already sold.
- At least one owner always stays active. Removing a user's access works at once.

## Delivery plan
| Phase | Content | Status |
|---|---|---|
| 1 | Login, sections, people, accounts, opening balances, entries, ledger, balances | Built, tested on a test system |
| 2 | Purchase with items and supplier dues, daily expense shortcuts, bills with due dates | Built, tested on a test system |
| 3 | Partner profile, loan schedules, profit share | Built, tested on a test system |
| 4 | Salary sheet, festival bonus, incentive, director remuneration | Built, tested on a test system |
| 5 | Meal management, product costing, staff login | Built, tested on a test system |
| 6 | Dashboard, date-range reports, Excel (CSV) and PDF export, month closing, change history | Built, tested on a test system |
| 7 | Sales, invoices, customer dues, products and stock, cash book, balance sheet, users and passwords, new design, help | Built, tested on a test system |
| 8 | Production standard, phase 1: time limits, error log, backups that are checked ([PRODUCTION.md](PRODUCTION.md)) | Built, tested on a test system |

Sales are recorded in **Sales**. Purchases, rent, electricity and internet are all recorded in **Bills**. Tea, sugar, tissue and other small spending go in **Daily expense**. Investment, loans, advances, meal deposits and meal bazar are recorded with **New entry**.

## Please confirm
| # | Assumption used now | Answer |
|---|---|---|
| 1 | Each sale is recorded with its items. A day's total can also be entered as income, but then stock does not go down | |
| 2 | Internet is available wherever entries are made | |
| 3 | Partners are company-wide; each entry belongs to one section | |
| 4 | Cash, bank and bKash are shared accounts, so a single section's cash figure can be negative | |
| 5 | The app is in English, amounts in taka with lakh grouping | |
| 6 | Real names of the two sections (now "Section 1" and "Section 2") | |
| 7 | Accountant may cancel entries without owner approval | |
| 8 | Festival bonus is what was meant by "feasible bonus" | |
| 9 | Festival bonus and incentive are typed for each person; the app has no formula for them | |
| 10 | Profit share: the amount and each partner's share are typed. A button can fill the shares from investment | |
| 11 | Meal rate = (bazar cost - the part the company pays) / total meals. The company's part is typed each month | |
| 12 | Costing overhead is typed as an amount for each lot | |
| 13 | Goods chosen from the product list cost money when sold (average cost). Goods bought as "Goods Purchase for Resale" still count as expense when bought | |
| 14 | Tax, VAT and provident fund are not calculated, and the invoice is not a VAT (Mushak) invoice | |
| 15 | Each section has its own stock. Goods cannot be moved between sections in one step | |

## Before real use
1. Confirm the table above.
2. Have an accountant check the account list and ten sample transactions.
3. Follow "Getting started" in the app's Help: company, people, products, opening balances and opening stock. Match them with the current books.
4. Run beside the current method for one full month and reconcile.
5. Practise restoring a backup.

## Known limits
- No entry can be saved without internet.
- The system does not stop cash or a loan balance from going below zero.
- Product costing is a calculator with saved results. It does not post money entries or read prices from bills.
- Loan instalments are a plan without interest. Repayments count towards the earliest instalment first.
- There is no return of part of a sale or bill. Cancel the whole record and enter the correct one.
- Advances from customers and to suppliers cannot be recorded before the sale or bill.
- There is no barcode scanning, attendance, photo of a receipt, SMS or email.
- A due from before Tali is entered as an opening balance and settled with New entry, not in Bills or Sales. If the same person also has open bills or sales, settle those first.
- The dashboard shows what is overdue or running low, but nothing is sent.
- Moving goods between sections: count them out in one section and in at the other.
- Opening balances are entered one at a time, each under one section.

Approved by: ______________  Date: ______________

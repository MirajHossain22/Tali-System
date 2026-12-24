# Tali System: requirements and sign-off

## Purpose
One record of Rtmart's money, used on Windows and Android, for all sections.

## Users
| Role | Can do |
|---|---|
| Owner | Everything, including sections, accounts, month closing and the change history |
| Accountant | Record and cancel entries, bills, salary, meals, costing and profit shares; make payments; manage people |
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

## Delivery plan
| Phase | Content | Status |
|---|---|---|
| 1 | Login, sections, people, accounts, opening balances, entries, ledger, balances | Built, tested on a test system |
| 2 | Purchase with items and supplier dues, daily expense shortcuts, bills with due dates | Built, tested on a test system |
| 3 | Partner profile, loan schedules, profit share | Built, tested on a test system |
| 4 | Salary sheet, festival bonus, incentive, director remuneration | Built, tested on a test system |
| 5 | Meal management, product costing, staff login | Built, tested on a test system |
| 6 | Dashboard, date-range reports, Excel (CSV) and PDF export, month closing, change history | Built, tested on a test system |

Purchases, rent, electricity and internet are all recorded in **Bills**. Tea, sugar, tissue and other small spending go in **Daily expense**. Investment, loans, advances, meal deposits and meal bazar are recorded with **New entry**.

## Please confirm
| # | Assumption used now | Answer |
|---|---|---|
| 1 | Sales are recorded as income totals; there is no point-of-sale or stock system | |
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
| 13 | Purchases count as expense when bought, so profit ignores unsold stock. Decide if this is acceptable before sharing profit | |
| 14 | Tax, VAT and provident fund are not calculated | |

## Before real use
1. Confirm the table above.
2. Have an accountant check the account list and ten sample transactions.
3. Enter opening balances (New entry, then the three "Opening balance" choices) for cash, bank, bKash, dues, loans and each partner's investment. Match them with the current books.
4. Run beside the current method for one full month and reconcile.
5. Practise restoring a backup.

## Known limits
- No entry can be saved without internet.
- The system does not stop cash or a loan balance from going below zero.
- Product costing is a calculator with saved results. It does not post money entries or read prices from bills.
- Loan instalments are a plan without interest. Repayments count towards the earliest instalment first.
- Bills record what was bought, not stock on hand.
- An advance paid to a supplier is not matched to a later bill. Cancel the advance and record it as a payment on the bill.
- A due from before Tali is entered as an opening balance and paid with New entry, not in Bills.
- The app shows overdue bills but does not send reminders.
- Opening balances are entered one at a time, each under one section.

Approved by: ______________  Date: ______________

import {
  BookOpen, Calculator, ChartColumn, ChartPie, CircleQuestionMark, Coffee, History, LayoutDashboard, LogOut, type LucideIcon, Menu,
  Package, ReceiptText, Scale, Settings, ShoppingCart, SquarePen, User, UserCog, Users, Utensils, Wallet, WifiOff,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { link, type Screen, SCREENS } from './lib/route'
import type { Profile } from './lib/types'
import { signOut } from './screens/MyAccount'

const ICONS: Record<Screen, LucideIcon> = {
  dashboard: LayoutDashboard, sales: ShoppingCart, bills: ReceiptText, daily: Coffee, entry: SquarePen,
  stock: Package, costing: Calculator, people: Users, salary: Wallet, meals: Utensils, share: ChartPie,
  ledger: BookOpen, balances: Scale, reports: ChartColumn, setup: Settings, users: UserCog, history: History,
  records: Wallet, account: User, help: CircleQuestionMark,
}
const MENU: { title?: string; screens: Screen[] }[] = [
  { screens: ['dashboard', 'records'] },
  { title: 'Every day', screens: ['sales', 'bills', 'daily', 'entry'] },
  { title: 'Goods', screens: ['stock', 'costing'] },
  { title: 'People', screens: ['people', 'salary', 'meals', 'share'] },
  { title: 'Accounts', screens: ['reports', 'ledger', 'balances'] },
  { title: 'Office', screens: ['setup', 'users', 'history'] },
]
const PHONE: Screen[] = ['dashboard', 'sales', 'bills', 'daily']
const SHORT: Partial<Record<Screen, string>> = { dashboard: 'Home', bills: 'Bills', daily: 'Expense' }

const watchConnection = (changed: () => void) => {
  window.addEventListener('online', changed)
  window.addEventListener('offline', changed)
  return () => {
    window.removeEventListener('online', changed)
    window.removeEventListener('offline', changed)
  }
}

type Props = { screen: Screen; allowed: Screen[]; profile: Profile; company?: string; children: ReactNode }

/** Everything around a screen: the menu at the side, or at the bottom and behind a button on a phone. */
export default function Shell({ screen, allowed, profile, company, children }: Props) {
  const [open, setOpen] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const online = useSyncExternalStore(watchConnection, () => navigator.onLine)

  useEffect(() => {
    document.title = `${SCREENS[screen]} · Tali`
    window.scrollTo(0, 0)
    setOpen(false)
  }, [screen])
  useEffect(() => {
    if (open && !drawer.current!.open) drawer.current!.showModal()
    if (!open) drawer.current!.close()
  }, [open])

  const item = (id: Screen, name: string = SCREENS[id]) => {
    const Icon = ICONS[id]
    return (
      <a key={id} href={link(id)} aria-current={id === screen ? 'page' : undefined} onClick={() => setOpen(false)}>
        <Icon size={20} aria-hidden /> {name}
      </a>
    )
  }
  const menu = (
    <>
      <div className="brand"><img src="/icon-192.png" alt="" /> <span>Tali<small>{company}</small></span></div>
      <nav className="menu" aria-label="Screens">
        {MENU.map((group) => {
          const screens = group.screens.filter((s) => allowed.includes(s))
          return screens.length > 0 && (
            <div key={group.title ?? ''}>
              {group.title && <h2>{group.title}</h2>}
              {screens.map((s) => item(s))}
            </div>
          )
        })}
      </nav>
      <div className="menu">
        {item('help')}
        {item('account', profile.full_name)}
        <button onClick={() => signOut('local')}><LogOut size={20} aria-hidden /> Sign out</button>
      </div>
    </>
  )
  const phone = PHONE.filter((s) => allowed.includes(s))

  return (
    <div className="shell">
      <aside className="sidebar">{menu}</aside>
      <dialog ref={drawer} className="drawer" aria-label="Menu" onClose={() => setOpen(false)} onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
        {open && <div>{menu}</div>}
      </dialog>
      <main>
        {!online && <p className="notice" role="status"><WifiOff size={18} aria-hidden /> No internet. You can look around, but nothing can be saved until it is back.</p>}
        <header className="title"><h1>{SCREENS[screen]}</h1></header>
        {children}
      </main>
      <nav className="tabbar" aria-label="Main screens">
        {phone.map((s) => item(s, SHORT[s]))}
        <button onClick={() => setOpen(true)} aria-haspopup="dialog"><Menu size={20} aria-hidden /> Menu</button>
      </nav>
    </div>
  )
}

import { useSyncExternalStore } from 'react'

export const SCREENS = {
  dashboard: 'Dashboard',
  sales: 'Sales',
  bills: 'Bills and purchases',
  daily: 'Daily expense',
  entry: 'New entry',
  stock: 'Products and stock',
  costing: 'Costing',
  people: 'People',
  salary: 'Salary',
  meals: 'Meals',
  share: 'Profit share',
  ledger: 'Ledger',
  balances: 'Balances',
  reports: 'Reports',
  setup: 'Setup',
  users: 'Users',
  history: 'History',
  records: 'My records',
  account: 'My account',
  help: 'Help',
} as const
export type Screen = keyof typeof SCREENS

// The screen is kept in the address (#/sales?view=new), so the phone's Back button works
// and one screen can link to another with a form already filled in.
const subscribe = (changed: () => void) => {
  window.addEventListener('hashchange', changed)
  return () => window.removeEventListener('hashchange', changed)
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  const [screen, query] = hash.replace(/^#?\/?/, '').split('?')
  return { screen, params: new URLSearchParams(query) }
}

export function link(screen: Screen, params?: Record<string, string>) {
  return `#/${screen}${params ? `?${new URLSearchParams(params)}` : ''}`
}

export const go = (screen: Screen, params?: Record<string, string>) => {
  window.location.hash = link(screen, params)
}

/** The part of a screen that is open, for example `view=new`. Unknown values fall back to the first one. */
export function useView<T extends string>(screen: Screen, views: readonly T[]) {
  const { params } = useRoute()
  const asked = params.get('view') as T
  return [views.includes(asked) ? asked : views[0], (view: T) => go(screen, { view })] as const
}

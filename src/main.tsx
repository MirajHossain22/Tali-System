import { Component, type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { report } from './lib/supabase'
import './styles.css'

/** Without this, one unexpected mistake in the app would leave an empty white page. */
class Safety extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError = (error: Error) => ({ error })
  componentDidCatch = report

  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="gate">
        <h1>Something went wrong</h1>
        <p>Nothing you saved is lost. Open the app again; if this keeps happening, send this text to whoever looks after Tali:</p>
        <p className="error">{this.state.error.message}</p>
        {/* A half-filled form could be the cause, so it is forgotten too. */}
        <button onClick={() => { sessionStorage.clear(); window.location.hash = ''; window.location.reload() }}>Open again</button>
      </main>
    )
  }
}

// Mistakes that happen outside a screen, for example after a click.
window.addEventListener('error', (e) => e.error && report(e.error))
window.addEventListener('unhandledrejection', (e) => report(e.reason))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Safety>
      <App />
    </Safety>
  </StrictMode>,
)

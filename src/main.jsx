import React from 'react'
import ReactDOM from 'react-dom/client'

const root = ReactDOM.createRoot(document.getElementById('root'))
// Demo and connected entry points are separate: demo records never become database records.
const demoMode = new URLSearchParams(window.location.search).get('demo') === '1'
const legacyMode = !demoMode && import.meta.env.VITE_APP_MODE === 'legacy-supabase'
const databaseMode = !demoMode && import.meta.env.VITE_APP_MODE === 'database'
// Keep each mode's imports in its own group. A conditional inside a single
// import slot can make the production preload use the demo's CSS dependencies
// for the connected app. Load base rules before the component-specific rules.
function loadDatabase() {
  return Promise.all([import('./styles.css'), import('./connected.css'), import('./ConnectedApp')])
}
function loadDemo() {
  return Promise.all([import('./styles.css'), import('./App')])
}
function loadLegacy() {
  return Promise.all([import('./legacy.css'), import('./LegacyApp')])
}

const application = legacyMode ? loadLegacy() : databaseMode ? loadDatabase() : loadDemo()
application.then(modules => {
  const App = modules.at(-1).default
  root.render(<React.StrictMode><App /></React.StrictMode>)
})
  .catch(() => root.render(<main style={{fontFamily:'system-ui',padding:'3rem',maxWidth:650,margin:'auto'}}><h1>Pharmassist could not load</h1><p>Please refresh. Database mode requires the project's Supabase URL and publishable key to be configured.</p><a href="?demo=1">Open the separate local demonstration</a></main>))

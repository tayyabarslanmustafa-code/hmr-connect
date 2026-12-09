import React from 'react'
import ReactDOM from 'react-dom/client'

const root = ReactDOM.createRoot(document.getElementById('root'))
// Demo and connected entry points are separate: demo records never become database records.
const demoMode = new URLSearchParams(window.location.search).get('demo') === '1'
const legacyMode = !demoMode && import.meta.env.VITE_APP_MODE === 'legacy-supabase'
const databaseMode = !demoMode && import.meta.env.VITE_APP_MODE === 'database'
Promise.all([
  legacyMode ? import('./LegacyApp') : databaseMode ? import('./ConnectedApp') : import('./App'),
  legacyMode ? import('./legacy.css') : import('./styles.css'),
  databaseMode ? import('./connected.css') : Promise.resolve(),
]).then(([{ default: App }]) => root.render(<React.StrictMode><App /></React.StrictMode>))
  .catch(() => root.render(<main style={{fontFamily:'system-ui',padding:'3rem',maxWidth:650,margin:'auto'}}><h1>Pharmassist could not load</h1><p>Please refresh. Database mode requires the project's Supabase URL and publishable key to be configured.</p><a href="?demo=1">Open the separate local demonstration</a></main>))

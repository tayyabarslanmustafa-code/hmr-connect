import React from 'react'
import ReactDOM from 'react-dom/client'

const root = ReactDOM.createRoot(document.getElementById('root'))
// The retained Supabase adapter is opt-in. The demo does not contact a backend.
const legacyMode = import.meta.env.VITE_APP_MODE === 'legacy-supabase'
Promise.all([
  legacyMode ? import('./LegacyApp') : import('./App'),
  legacyMode ? import('./legacy.css') : import('./styles.css'),
]).then(([{ default: App }]) => root.render(<React.StrictMode><App /></React.StrictMode>))
  .catch(() => root.render(<main style={{fontFamily:'system-ui',padding:'3rem',maxWidth:650,margin:'auto'}}><h1>Pharmassist could not load</h1><p>Please refresh. The optional legacy Supabase mode requires VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to be configured.</p></main>))

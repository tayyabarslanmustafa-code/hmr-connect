import { createClient } from '@supabase/supabase-js'
import { createAuthActions, createAuthEventBridge, createPasswordUpdateTransport } from './auth-flow'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    'Missing Supabase configuration. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
  )
}

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

// Recovery events may arrive before React mounts; retain only in-memory authority.
export const authBridge = createAuthEventBridge(supabase.auth)
export const accountAuth = createAuthActions(supabase.auth, {
  recoveryBridge: authBridge,
  updatePassword: createPasswordUpdateTransport({ supabaseUrl, publishableKey: supabasePublishableKey }),
})

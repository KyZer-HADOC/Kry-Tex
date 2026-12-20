import { createClient } from '@supabase/supabase-js';

// Dedicated Kry-Tex project, separate from the KyZer-HADOC main website.
// These are public client values only; never add a service-role or secret key.
export const SUPABASE_URL = 'https://ordfgztzldkpkqtejgko.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_SFK_E50mtkM99t1ZKnED4w_2NC35Out';

export const isSupabaseConfigured =
  SUPABASE_URL.startsWith('https://') &&
  SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_');

export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storage: window.localStorage
      },
      realtime: { params: { eventsPerSecond: 12 } }
    })
  : null;
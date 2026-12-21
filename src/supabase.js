import { createClient } from '@supabase/supabase-js';

// Kry Tex uses the existing KyZer Universal YouTube Uploader Supabase project.
// Kry Tex has its own tables and RLS policies; the uploader's private tables and
// Edge Functions remain separate. This is a public client key, never a secret key.
export const SUPABASE_URL = 'https://ptxmykkeauqzteukwnml.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_2b9CHzO5anbA4bY6HYAFvQ_TCkf1lSp';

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

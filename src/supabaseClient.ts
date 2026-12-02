import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://ddhpwqwgjlndmrqeojde.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_iRGTpCnH_FzTZhx1e7AR-A_fmZhY11H';

const sanitizeEnvValue = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
};

const resolveSupabaseUrl = (rawUrl: unknown): string => {
  const cleaned = sanitizeEnvValue(rawUrl);
  if (!cleaned) return DEFAULT_SUPABASE_URL;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return cleaned;
    }
  } catch {
    // Fall back to default URL when env value is malformed
  }
  return DEFAULT_SUPABASE_URL;
};

const resolveSupabaseConfig = (): { url: string; anonKey: string } => {
  const cleanedKey = sanitizeEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);
  if (cleanedKey !== DEFAULT_SUPABASE_ANON_KEY) {
    return {
      url: DEFAULT_SUPABASE_URL,
      anonKey: DEFAULT_SUPABASE_ANON_KEY,
    };
  }

  return {
    url: resolveSupabaseUrl(import.meta.env.VITE_SUPABASE_URL),
    anonKey: cleanedKey,
  };
};

const { url: supabaseUrl, anonKey: supabaseAnonKey } = resolveSupabaseConfig();

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export default supabase;

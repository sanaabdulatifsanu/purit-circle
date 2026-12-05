#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const ADMIN_EMAIL = 'admin_sys_circle@puritcircle.com';
const PRESERVED_CODES = new Set(['1001', 'A1001', 'ROOT', 'ADMIN']);

const loadEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
};

loadEnvFile(path.resolve(process.cwd(), '.env'));
loadEnvFile(path.resolve(process.cwd(), '.env.local'));

const supabaseUrl =
  process.env.VITE_SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    'Missing required environment variables: VITE_SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.'
  );
  process.exit(1);
}

const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const run = async () => {
  const { data: managers, error: mgrErr } = await supabaseAdmin
    .from('circle_managers')
    .select('id, name, referral_code, phone');
  if (mgrErr) throw mgrErr;

  const validManagerIds = new Set((managers || []).map((m) => m.id));
  console.log(`Active circle_managers records found: ${validManagerIds.size}`);

  const allAuthUsers = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users || [];
    allAuthUsers.push(...batch);
    if (batch.length < 1000) break;
    page += 1;
  }

  let deletedCount = 0;
  for (const user of allAuthUsers) {
    const email = String(user.email || '').trim().toLowerCase();
    const metaCode = String(user.user_metadata?.referral_code || '').trim().toUpperCase();
    const isAdmin = email === ADMIN_EMAIL;
    const isInitialSystem = PRESERVED_CODES.has(metaCode);
    const hasManagerRow = validManagerIds.has(user.id);

    if (isAdmin || isInitialSystem || hasManagerRow || !email.endsWith('@puritcircle.com')) {
      continue;
    }

    const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(user.id);
    if (delErr) {
      console.error(`Failed deleting orphaned user ${email} (${user.id}):`, delErr.message);
    } else {
      deletedCount += 1;
      console.log(`Deleted orphaned auth user: ${email} (${user.id})`);
    }
  }

  console.log(`Purge complete. Deleted ${deletedCount} orphaned auth user(s).`);
};

run().catch((err) => {
  console.error('Fatal purge error:', err);
  process.exit(1);
});

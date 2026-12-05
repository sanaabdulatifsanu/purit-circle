import { createClient } from '@supabase/supabase-js';

const ADMIN_EMAIL = 'admin_sys_circle@puritcircle.com';

const normalizePhone = (value = '') => {
  const digits = String(value).trim().replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

const isCirclePhoneEmailMatch = (email = '', rawIdentifier = '', normPhone = '') => {
  const lowerEmail = String(email).trim().toLowerCase();
  if (!lowerEmail || lowerEmail === ADMIN_EMAIL) return false;
  if (rawIdentifier.includes('@') && lowerEmail === rawIdentifier.toLowerCase()) return true;
  if (normPhone && lowerEmail.endsWith('@puritcircle.com')) {
    const localDigits = lowerEmail.split('@')[0].replace(/\D/g, '');
    return localDigits.slice(-10) === normPhone;
  }
  return false;
};

const listAllAuthUsers = async (supabaseAdmin) => {
  const users = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < 1000) break;
    page += 1;
  }
  return users;
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const supabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    res.status(503).json({
      removed: false,
      error: 'Server environment is missing SUPABASE_SERVICE_ROLE_KEY.',
    });
    return;
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = body.action || 'cleanup_single';

    if (action === 'purge_all') {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const secretHeader = String(req.headers['x-service-secret'] || '').trim();
      let authorized = Boolean(secretHeader && secretHeader === serviceRoleKey);

      if (!authorized && token) {
        const { data: userData } = await supabaseAdmin.auth.getUser(token);
        if (String(userData?.user?.email || '').toLowerCase() === ADMIN_EMAIL) {
          authorized = true;
        }
      }

      if (!authorized) {
        res.status(401).json({ error: 'Unauthorized: Admin session or service secret required.' });
        return;
      }

      const { data: managers, error: mgrErr } = await supabaseAdmin
        .from('circle_managers')
        .select('id, phone, referral_code, name');
      if (mgrErr) throw mgrErr;

      const keptIds = new Set((managers || []).map((m) => m.id));
      const users = await listAllAuthUsers(supabaseAdmin);
      const deleted = [];

      for (const user of users) {
        const email = String(user.email || '').toLowerCase();
        if (!email.endsWith('@puritcircle.com') || email === ADMIN_EMAIL) continue;
        if (keptIds.has(user.id)) continue;

        const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(user.id);
        if (!delErr) {
          deleted.push({ id: user.id, email });
        }
      }

      res.status(200).json({ success: true, deletedCount: deleted.length, deleted });
      return;
    }

    // cleanup_single for Sign Up fresh re-registration when manager row no longer exists
    const rawIdentifier = String(body.identifier || '').trim();
    const normPhone = normalizePhone(rawIdentifier);
    if (!rawIdentifier || rawIdentifier.toLowerCase() === ADMIN_EMAIL) {
      res.status(400).json({ removed: false, error: 'Invalid identifier.' });
      return;
    }

    const { data: allMgrs, error: mgrErr } = await supabaseAdmin
      .from('circle_managers')
      .select('id, phone, status, is_active');
    if (mgrErr) throw mgrErr;

    const matchingManager = (allMgrs || []).find((m) => {
      if (m.id === rawIdentifier) return true;
      return Boolean(normPhone && normalizePhone(m.phone || '') === normPhone);
    });

    if (matchingManager) {
      const deactivated =
        matchingManager.is_active === false ||
        ['deactivated', 'inactive'].includes(String(matchingManager.status || '').toLowerCase());
      res.status(409).json({
        removed: false,
        reason: deactivated ? 'deactivated' : 'already_registered',
      });
      return;
    }

    const existingIds = new Set((allMgrs || []).map((m) => m.id));
    const users = await listAllAuthUsers(supabaseAdmin);
    const matchingOrphans = users.filter(
      (u) => !existingIds.has(u.id) && isCirclePhoneEmailMatch(u.email || '', rawIdentifier, normPhone)
    );

    let removedCount = 0;
    for (const orphan of matchingOrphans) {
      const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(orphan.id);
      if (!delErr) removedCount += 1;
    }

    res.status(200).json({
      removed: removedCount > 0,
      deletedCount: removedCount,
    });
  } catch (err) {
    res.status(500).json({
      removed: false,
      error: err?.message || 'Unexpected error cleaning orphaned auth users.',
    });
  }
}

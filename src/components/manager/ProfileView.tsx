import React, { useState, useEffect } from 'react';
import { useApp, resolveReferrerInfo, isInitialSystemReferralCode } from '../../context/AppContext';
import { supabase } from '../../supabaseClient';
import { LogOut } from 'lucide-react';
import { Badge } from '../common/Badge';

export const ProfileView: React.FC = () => {
  const { currentManager, allManagers, logout } = useApp();
  const [lookedUpReferrerName, setLookedUpReferrerName] = useState<string | null>(null);

  const referrer = resolveReferrerInfo(
    currentManager.referredByCode,
    allManagers,
    lookedUpReferrerName || currentManager.referredByName
  );

  useEffect(() => {
    const refCode = (currentManager.referredByCode || '').trim();
    if (!refCode || isInitialSystemReferralCode(refCode)) {
      setLookedUpReferrerName(null);
      return;
    }

    const existing = resolveReferrerInfo(refCode, allManagers, currentManager.referredByName);
    if (existing.name && !/^Manager(\s*\([^)]*\))?$/i.test(existing.name.trim())) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase
          .from('circle_managers')
          .select('*')
          .ilike('referral_code', refCode)
          .maybeSingle();
        if (cancelled || !data) return;
        const resolvedName = (data.full_name || data.name || '').trim();
        if (resolvedName && !/^Manager(\s*\([^)]*\))?$/i.test(resolvedName)) {
          setLookedUpReferrerName(resolvedName);
        }
      } catch {
        // Ignore fallback lookup errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentManager.referredByCode, currentManager.referredByName, allManagers]);

  const cleanReferrerName = referrer.name
    .replace(new RegExp(`\\s*\\(${referrer.code}\\)\\s*$`, 'i'), '')
    .trim();
  const formattedReferredBy =
    !referrer.code || referrer.code === '—'
      ? cleanReferrerName || 'Direct / Unassigned'
      : `${cleanReferrerName || 'Manager'} (${referrer.code})`;

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl p-6 shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-[#123C32] text-white flex items-center justify-center font-bold text-xl shadow-sm">
            {currentManager.name.substring(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-[#123C32]">{currentManager.name}</h1>
              <Badge status={currentManager.status} size="sm" />
            </div>
            <p className="text-xs text-[#78847D] mt-0.5">
              Your Code: <span className="font-mono font-bold text-[#D5AE62]">{currentManager.referralCode || '—'}</span>
            </p>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[10px] uppercase font-bold text-[#78847D]">Registered On</span>
          <span className="text-xs font-semibold text-[#123C32] block">{currentManager.registeredDate}</span>
        </div>
      </div>

      {/* Personal & Contact Profile */}
      <div className="purity-card p-5 space-y-4">
        <h3 className="text-sm font-bold text-[#123C32] pb-2 border-b border-[#E2E9E3]">
          Manager Credentials
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-[#78847D] block">Full Name:</span>
            <span className="font-semibold text-[#202B27]">{currentManager.name}</span>
          </div>

          <div>
            <span className="text-[#78847D] block">Mobile Phone:</span>
            <span className="font-semibold text-[#202B27]">+91 {currentManager.mobile}</span>
          </div>

          <div>
            <span className="text-[#78847D] block">Referred By:</span>
            <span className="font-semibold text-[#1B6B50]">
              {formattedReferredBy}
            </span>
          </div>
        </div>
      </div>

      {/* Mobile Sign Out Action */}
      <div className="md:hidden purity-card p-4 flex items-center justify-between gap-3">
        <div>
          <span className="text-xs font-bold text-[#123C32] block">Account Session</span>
          <span className="text-[11px] text-[#78847D]">Switch account or exit Purit Circle</span>
        </div>
        <button
          type="button"
          onClick={() => logout()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/30 hover:bg-[#D9534F]/15 transition-colors shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
};

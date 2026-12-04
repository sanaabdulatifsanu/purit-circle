import React, { useState, useEffect } from 'react';
import { useApp, resolveReferrerInfo, isInitialSystemReferralCode } from '../../context/AppContext';
import { supabase } from '../../supabaseClient';
import { User, ShieldCheck, Phone, Hash, Calendar, Building2, Check, Pencil, LogOut } from 'lucide-react';
import { Badge } from '../common/Badge';

export const ProfileView: React.FC = () => {
  const { currentManager, allManagers, logout } = useApp();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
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

  const [bankInfo, setBankInfo] = useState({
    accountHolder: currentManager.name,
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    panNumber: '',
    upiId: ''
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditing) return;
    setIsEditing(false);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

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
              Your Code: <span className="font-mono font-bold text-[#D5AE62]">{currentManager.referralCode}</span>
            </p>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[10px] uppercase font-bold text-[#78847D]">Registered On</span>
          <span className="text-xs font-semibold text-[#123C32] block">{currentManager.registeredDate}</span>
        </div>
      </div>

      {/* Account Info Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* Personal & Contact Profile */}
        <div className="purity-card p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#123C32] pb-2 border-b border-[#E2E9E3]">
            Manager Credentials
          </h3>

          <div className="space-y-3 text-xs">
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

        {/* Payout & Banking Details Form */}
        <div className="purity-card p-5">
          <h3 className="text-sm font-bold text-[#123C32] pb-2 border-b border-[#E2E9E3]">
            Bank Details for Reward Payouts
          </h3>

          {isSaved && (
            <div className="p-2.5 my-3 bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/30 rounded-xl text-xs flex items-center gap-1.5">
              <Check className="w-4 h-4" /> Banking details updated successfully.
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-3 mt-3 text-xs">
            <div>
              <label className="text-[#78847D] block mb-1">Account Holder Name</label>
              <input 
                type="text" 
                value={bankInfo.accountHolder}
                disabled={!isEditing}
                onChange={e => setBankInfo({...bankInfo, accountHolder: e.target.value})}
                className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[#78847D] block mb-1">Bank Name</label>
                <input 
                  type="text" 
                  value={bankInfo.bankName}
                  disabled={!isEditing}
                  onChange={e => setBankInfo({...bankInfo, bankName: e.target.value})}
                  className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
                />
              </div>

              <div>
                <label className="text-[#78847D] block mb-1">IFSC Code</label>
                <input 
                  type="text" 
                  value={bankInfo.ifscCode}
                  disabled={!isEditing}
                  onChange={e => setBankInfo({...bankInfo, ifscCode: e.target.value.toUpperCase()})}
                  className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none uppercase font-mono ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
                />
              </div>
            </div>

            <div>
              <label className="text-[#78847D] block mb-1">Bank Account Number</label>
              <input 
                type="text" 
                value={bankInfo.accountNumber}
                disabled={!isEditing}
                onChange={e => setBankInfo({...bankInfo, accountNumber: e.target.value})}
                className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-mono ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[#78847D] block mb-1">PAN Card Number</label>
                <input 
                  type="text" 
                  value={bankInfo.panNumber}
                  disabled={!isEditing}
                  onChange={e => setBankInfo({...bankInfo, panNumber: e.target.value.toUpperCase()})}
                  className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none uppercase font-mono ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
                />
              </div>

              <div>
                <label className="text-[#78847D] block mb-1">UPI ID</label>
                <input 
                  type="text" 
                  value={bankInfo.upiId}
                  disabled={!isEditing}
                  onChange={e => setBankInfo({...bankInfo, upiId: e.target.value})}
                  className={`w-full px-3 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none ${!isEditing ? 'bg-[#F7F5EF] text-[#78847D] cursor-not-allowed' : ''}`}
                />
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                disabled={isEditing}
                title="Edit Payout Details"
                aria-label="Edit Payout Details"
                className={`p-2 rounded-xl border transition-colors ${
                  isEditing
                    ? 'border-[#123C32]/20 bg-[#123C32]/10 text-[#123C32] cursor-default'
                    : 'border-[#E2E9E3] text-[#123C32] hover:bg-[#F7F5EF] hover:border-[#123C32]'
                }`}
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="submit"
                disabled={!isEditing}
                className={`btn-primary text-xs ${!isEditing ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                Save Payout Details
              </button>
            </div>
          </form>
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

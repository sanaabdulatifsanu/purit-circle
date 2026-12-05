import React, { useState } from 'react';
import { useApp, resolveReferrerInfo, getDownlineReferralBonusStatus } from '../../context/AppContext';
import { Sparkles, CheckCircle2, Clock, Check } from 'lucide-react';

export const AdminReferralRewards: React.FC = () => {
  const { allManagers, restaurants, salesTransactions, directReferralBonus, approveReferralBonus } = useApp();
  const [feedback, setFeedback] = useState<string | null>(null);

  const formattedBonus = `₹${directReferralBonus.toLocaleString('en-IN')}`;

  const handleApproveBonus = (downlineId: string, downlineName: string, uplineCode: string) => {
    approveReferralBonus(downlineId, downlineName, uplineCode);
    setFeedback(`₹2,000 Direct Referral Bonus for "${downlineName}" has been approved! Upline wallet credited.`);
    setTimeout(() => setFeedback(null), 4000);
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl p-6 shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#123C32] flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-[#D5AE62]" /> {formattedBonus} Direct Referral Rewards Ledger
          </h1>
          <p className="text-xs text-[#78847D] mt-1">
            Admin verification and approval of the one-time {formattedBonus} direct manager referral incentives.
          </p>
        </div>

        <div className="bg-[#D5AE62]/20 border border-[#D5AE62]/40 text-[#123C32] px-3.5 py-1.5 rounded-xl text-xs font-bold">
          Configured Rule: {formattedBonus} upon restaurant approval + first recorded sale
        </div>
      </div>

      {feedback && (
        <div className="p-3 bg-[#21865A]/10 border border-[#21865A]/30 text-[#21865A] rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#21865A]" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Referral Incentive Matrix (PRD Section 6 & 11) */}
      <div className="purity-card p-5 border-l-4 border-l-[#D5AE62]">
        <h3 className="text-sm font-bold text-[#123C32] mb-1">
          Direct Attribution Governance Rules
        </h3>
        <p className="text-xs text-[#78847D] leading-relaxed">
          • When Manager A refers Manager B, Manager A does NOT get rewarded on registration or approval alone.<br />
          • Manager B must onboard an approved restaurant outlet AND complete its first recorded sale.<br />
          • Once the first sale is synced from Purit ERP, the one-time {formattedBonus} reward is credited to Manager A (no duplicate payouts).
        </p>
      </div>

      {/* Tracker Table */}
      <div className="purity-card overflow-hidden">
        <div className="p-4 border-b border-[#E2E9E3] flex items-center justify-between bg-[#F7F5EF]/50">
          <div>
            <h3 className="text-sm font-bold text-[#123C32]">Direct Manager Referral Relationships</h3>
            <p className="text-xs text-[#78847D]">Audit of qualifying restaurant sales and {formattedBonus} credit approvals</p>
          </div>
          <span className="text-xs font-semibold text-[#1B6B50]">
            {
              allManagers.filter(
                m =>
                  Boolean(m.referredByCode?.trim()) &&
                  m.referredByCode!.trim().toUpperCase() !== m.referralCode?.trim().toUpperCase()
              ).length
            }{' '}
            Relationships
          </span>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-[#E2E9E3]">
          {allManagers
            .filter(
              m =>
                Boolean(m.referredByCode?.trim()) &&
                m.referredByCode!.trim().toUpperCase() !== m.referralCode?.trim().toUpperCase()
            )
            .map(mgr => {
            const bonusStatus = getDownlineReferralBonusStatus(mgr, restaurants, salesTransactions);
            const hasOutlets = bonusStatus.approvedOutlets > 0;
            const hasFirstSale = bonusStatus.hasFirstSale;
            const isApproved = bonusStatus.alreadyPersistedCredited;
            const referrer = resolveReferrerInfo(mgr.referredByCode, allManagers, mgr.referredByName);

            return (
              <div key={mgr.id} className="p-3.5 space-y-2 text-xs min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <span className="font-bold text-[#123C32] block break-words">{mgr.name}</span>
                    <span className="font-mono text-[10px] text-[#78847D] break-words">Code: {mgr.referralCode} • {mgr.mobile}</span>
                  </div>
                  <span className="font-medium text-[#202B27] shrink-0">{bonusStatus.totalOutlets} outlets</span>
                </div>
                <div className="text-[11px] text-[#78847D] break-words">
                  Referred by: <strong className="text-[#202B27]">{referrer.name}</strong> ({referrer.code})
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                  {hasFirstSale ? (
                    <span className="inline-flex items-center gap-1 bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/30 px-2 py-0.5 rounded-full font-bold text-[10px]">
                      <CheckCircle2 className="w-3 h-3" /> First Sale Completed
                    </span>
                  ) : hasOutlets ? (
                    <span className="inline-flex items-center gap-1 bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2 py-0.5 rounded-full font-medium text-[10px]">
                      <Clock className="w-3 h-3" /> Awaiting First Sale
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2 py-0.5 rounded-full font-medium text-[10px]">
                      <Clock className="w-3 h-3" /> 0 Outlets
                    </span>
                  )}

                  {isApproved ? (
                    <span className="inline-flex items-center gap-1 bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                      <CheckCircle2 className="w-3.5 h-3.5" /> ₹2,000 Credited
                    </span>
                  ) : hasFirstSale ? (
                    <button
                      onClick={() => handleApproveBonus(mgr.id, mgr.name, mgr.referredByCode || 'A1001')}
                      className="px-2.5 py-1 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-lg text-[10px] font-semibold shadow-xs inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3 h-3" /> Approve ₹2,000
                    </button>
                  ) : (
                    <span className="text-[10px] text-[#78847D] italic">
                      {hasOutlets ? 'Awaiting First Sale' : 'Locked'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-[#123C32]/5 border-b border-[#E2E9E3] text-[#78847D] text-[11px] font-semibold uppercase">
                <th className="py-3 px-4">Manager (Downline)</th>
                <th className="py-3 px-4">Referring Manager (Upline)</th>
                <th className="py-3 px-4">Referred Restaurants</th>
                <th className="py-3 px-4 text-center">Eligibility Condition</th>
                <th className="py-3 px-4 text-center">{formattedBonus} Approval Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E9E3]">
              {allManagers
                .filter(
                  m =>
                    Boolean(m.referredByCode?.trim()) &&
                    m.referredByCode!.trim().toUpperCase() !== m.referralCode?.trim().toUpperCase()
                )
                .map(mgr => {
                const bonusStatus = getDownlineReferralBonusStatus(mgr, restaurants, salesTransactions);
                const hasOutlets = bonusStatus.approvedOutlets > 0;
                const hasFirstSale = bonusStatus.hasFirstSale;
                const isApproved = bonusStatus.alreadyPersistedCredited;

                return (
                  <tr key={mgr.id} className="hover:bg-[#F7F5EF] transition-colors">
                    <td className="py-3 px-4">
                      <span className="font-bold text-[#123C32] block">{mgr.name}</span>
                      <span className="font-mono text-[10px] text-[#78847D]">Code: {mgr.referralCode} • {mgr.mobile}</span>
                    </td>

                    <td className="py-3 px-4">
                      {(() => {
                        const referrer = resolveReferrerInfo(mgr.referredByCode, allManagers, mgr.referredByName);
                        return (
                          <>
                            <span className="font-semibold text-[#202B27] block">
                              {referrer.name}
                            </span>
                            <span className="font-mono text-[10px] text-[#1B6B50]">Code: {referrer.code}</span>
                          </>
                        );
                      })()}
                    </td>

                    <td className="py-3 px-4 text-[#202B27] font-medium">
                      {bonusStatus.totalOutlets} outlets
                    </td>

                    <td className="py-3 px-4 text-center">
                      {hasFirstSale ? (
                        <span className="inline-flex items-center gap-1 bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/30 px-2.5 py-0.5 rounded-full font-bold text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5" /> First Sale Completed
                        </span>
                      ) : hasOutlets ? (
                        <span className="inline-flex items-center gap-1 bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2.5 py-0.5 rounded-full font-medium text-[11px]">
                          <Clock className="w-3.5 h-3.5" /> Awaiting First Sale
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2.5 py-0.5 rounded-full font-medium text-[11px]">
                          <Clock className="w-3.5 h-3.5" /> 0 Outlets Onboarded
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-center">
                      {isApproved ? (
                        <span className="inline-flex items-center gap-1 bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-3 py-1 rounded-full font-bold text-xs">
                          <CheckCircle2 className="w-4 h-4" /> ₹2,000 Credited
                        </span>
                      ) : hasFirstSale ? (
                        <button
                          onClick={() => handleApproveBonus(mgr.id, mgr.name, mgr.referredByCode || 'A1001')}
                          className="px-3 py-1 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-lg text-xs font-semibold shadow-xs inline-flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve ₹2,000
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#78847D] italic">
                          {hasOutlets ? 'Awaiting First Sale' : 'Locked (Must onboard & sell first)'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
};

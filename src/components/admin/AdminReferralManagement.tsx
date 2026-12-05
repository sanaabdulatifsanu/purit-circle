import React, { useState, useMemo } from 'react';
import { useApp, resolveReferrerInfo, isInitialSystemReferralCode, getDownlineReferralBonusStatus } from '../../context/AppContext';
import { 
  Search, 
  Filter, 
  Layers,
  ChevronRight,
  CheckCircle2,
  Check,
  Sparkles
} from 'lucide-react';
import { FilterSelect } from '../common/FilterSelect';
import { Badge } from '../common/Badge';
import { Manager } from '../../types';


interface ReferrerGroup {
  referrerCode: string;
  referrerName: string;
  referrerManagerId?: string;
  referredManagers: Manager[];
}

interface AdminReferralManagementProps {
  onSelectProfileManagerId?: (managerId: string) => void;
}

export const AdminReferralManagement: React.FC<AdminReferralManagementProps> = ({
  onSelectProfileManagerId
}) => {
  const { allManagers, restaurants, salesTransactions, approveReferralBonus } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleApprove = (
    downlineId: string, 
    downlineName: string, 
    uplineCode: string, 
    uplineId?: string
  ) => {
    approveReferralBonus(downlineId, downlineName, uplineCode, uplineId);
    setFeedback(`₹2,000 Direct Referral Reward approved for ${downlineName}! Upline credited.`);
    setTimeout(() => setFeedback(null), 4000);
  };

  // Helper to fetch outlets mapped to a manager
  const getOutletsForManager = (mgrId: string, mgrName: string) => {
    return restaurants.filter(
      r => r.managerId === mgrId || (r.managerName && r.managerName.toLowerCase() === mgrName.toLowerCase())
    );
  };

  // All referred managers (nodes that have a valid referring upline, never self)
  const allReferredManagers = useMemo(() => {
    return allManagers.filter(
      m =>
        Boolean(m.referredByCode?.trim()) &&
        m.referredByCode!.trim().toUpperCase() !== m.referralCode?.trim().toUpperCase()
    );
  }, [allManagers]);

  // Counts for status filter options
  const activeCount = useMemo(() => {
    return allReferredManagers.filter(m => m.status === 'active').length;
  }, [allReferredManagers]);

  const inactiveCount = useMemo(() => {
    return allReferredManagers.filter(m => m.status !== 'active').length;
  }, [allReferredManagers]);

  // Group all referred managers by unique referrer
  const groupedReferrals = useMemo(() => {
    const groupsMap = new Map<string, ReferrerGroup>();

    allReferredManagers.forEach(mgr => {
      if (!mgr.referredByCode) return;

      const resolved = resolveReferrerInfo(mgr.referredByCode, allManagers, mgr.referredByName);
      const refCode = resolved.code;
      const isFounderNode = isInitialSystemReferralCode(mgr.referredByCode);
      const uplineMgr = !isFounderNode
        ? allManagers.find(
            m =>
              m.id !== mgr.id &&
              ((mgr.referredById && m.id === mgr.referredById) ||
                m.referralCode?.trim().toUpperCase() === refCode.trim().toUpperCase())
          )
        : undefined;
      const refName = resolved.name;
      const referrerManagerId = !isFounderNode && uplineMgr ? uplineMgr.id : undefined;

      if (!groupsMap.has(refCode)) {
        groupsMap.set(refCode, {
          referrerCode: refCode,
          referrerName: refName,
          referrerManagerId,
          referredManagers: []
        });
      }

      groupsMap.get(refCode)!.referredManagers.push(mgr);
    });

    return Array.from(groupsMap.values());
  }, [allManagers, allReferredManagers]);

  // Filtered groups based on search and status dropdown
  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase();

    return groupedReferrals
      .map(group => {
        // Filter referred managers by status
        let matchingManagers = group.referredManagers;
        if (statusFilter !== 'all') {
          matchingManagers = matchingManagers.filter(m =>
            statusFilter === 'active' ? m.status === 'active' : m.status !== 'active'
          );
        }

        // Filter by search query
        if (query) {
          const referrerMatches = 
            group.referrerName.toLowerCase().includes(query) ||
            group.referrerCode.toLowerCase().includes(query);

          if (!referrerMatches) {
            matchingManagers = matchingManagers.filter(m => {
              const matchesBasic = 
                m.name.toLowerCase().includes(query) ||
                m.referralCode.toLowerCase().includes(query);
              if (matchesBasic) return true;
              const outlets = getOutletsForManager(m.id, m.name);
              return outlets.some(o => o.restaurantName.toLowerCase().includes(query));
            });
          }
        }

        return {
          ...group,
          referredManagers: matchingManagers
        };
      })
      .filter(group => group.referredManagers.length > 0);
  }, [groupedReferrals, search, statusFilter, restaurants]);


  return (
    <div className="rounded-2xl border border-[#E2E9E3] bg-white overflow-hidden shadow-subtle">
      {/* Search Bar & Status Filter Header */}
      <div className="flex flex-row items-center justify-between gap-2 md:gap-3 px-4 py-3 border-b border-[#E2E9E3]">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#78847D] absolute left-3 top-1/2 -translate-y-1/2" />
          <input 
            type="text"
            placeholder="Search by manager, referrer, code, or outlet..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-1.5 text-xs rounded-lg border border-[#E2E9E3] focus:outline-none focus:border-[#123C32] bg-[#F7F5EF]/50"
          />
        </div>

        <FilterSelect
          value={statusFilter}
          onChange={setStatusFilter}
          icon={<Filter className="w-3.5 h-3.5" />}
          ariaLabel="Filter referrals by status"
          className="shrink-0"
          compactMobile
          options={[
            { value: 'all', label: `All Statuses (${allReferredManagers.length})` },
            { value: 'active', label: `Active Only (${activeCount})` },
            { value: 'inactive', label: `Inactive Only (${inactiveCount})` },
          ]}
        />
      </div>


      {feedback && (
        <div className="p-3 bg-[#21865A]/10 border border-[#21865A]/30 text-[#21865A] rounded-xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#21865A]" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Table / Mobile Cards View */}
      {filteredGroups.length === 0 ? (
        <div className="py-12 px-4 text-center text-[#78847D]">
          <div className="flex flex-col items-center justify-center gap-2">
            <Layers className="w-8 h-8 text-[#78847D]/30" />
            <span className="text-sm font-semibold text-[#123C32]">No referral records found</span>
            <span className="text-xs text-[#78847D] break-words">
              Try adjusting your search terms or filter selection.
            </span>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile Grouped Cards */}
          <div className="md:hidden divide-y divide-[#E2E9E3]">
            {filteredGroups.map(group =>
              group.referredManagers.map(mgr => {
                const outlets = getOutletsForManager(mgr.id, mgr.name);
                const bonusStatus = getDownlineReferralBonusStatus(mgr, restaurants, salesTransactions);
                const hasApprovedOutlets = bonusStatus.approvedOutlets > 0;
                const hasFirstSale = bonusStatus.hasFirstSale;
                const isBonusApproved = bonusStatus.alreadyPersistedCredited;

                return (
                  <div key={mgr.id} className="p-3.5 space-y-2 text-xs min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-bold text-[#123C32] flex flex-wrap items-center gap-1">
                          <span className="break-words">{mgr.name}</span>
                          <span className="font-mono text-[10px] font-bold text-[#1B6B50] bg-[#1B6B50]/10 px-1.5 py-0.5 rounded">
                            ({mgr.referralCode})
                          </span>
                        </div>
                        <div className="text-[11px] text-[#78847D] mt-0.5 break-words">
                          Referred by: <strong className="text-[#123C32]">{group.referrerName}</strong> ({group.referrerCode})
                        </div>
                      </div>
                      <Badge status={mgr.status} size="sm" />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E9E3]/60">
                      <span className="text-[11px] text-[#202B27] break-words">
                        {outlets.length > 0
                          ? `${outlets[0].restaurantName}${outlets.length > 1 ? ` (+${outlets.length - 1} more)` : ''}`
                          : '0 outlets onboarded'}
                      </span>

                      {isBonusApproved ? (
                        <span className="inline-flex items-center gap-1 bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-2.5 py-0.5 rounded-full font-bold text-[10px]">
                          <CheckCircle2 className="w-3 h-3" /> ₹2,000 Credited
                        </span>
                      ) : hasFirstSale ? (
                        <button
                          type="button"
                          onClick={() => handleApprove(mgr.id, mgr.name, group.referrerCode, group.referrerManagerId)}
                          className="px-2.5 py-1 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-lg text-[10px] font-bold shadow-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" /> Approve ₹2,000
                        </button>
                      ) : hasApprovedOutlets ? (
                        <span className="text-[10px] text-[#D99A32] font-semibold">Awaiting First Sale</span>
                      ) : (
                        <span className="text-[10px] text-[#78847D] italic">Awaiting Outlets</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#123C32]/5 border-b border-[#E2E9E3] text-[#78847D] text-[11px] font-semibold uppercase tracking-wider">
                  <th className="py-3.5 px-4 w-[22%]">Referred By (Referrer)</th>
                  <th className="py-3.5 px-4 w-[22%]">Referred Manager</th>
                  <th className="py-3.5 px-4 w-[24%]">Referred Outlets</th>
                  <th className="py-3.5 px-4 w-[12%] text-center">Status</th>
                  <th className="py-3.5 px-4 w-[20%] text-center">₹2,000 Bonus Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E9E3]">
                {filteredGroups.map(group => (
                  group.referredManagers.map((mgr, idx) => {
                    const outlets = getOutletsForManager(mgr.id, mgr.name);
                    const bonusStatus = getDownlineReferralBonusStatus(mgr, restaurants, salesTransactions);
                    const hasApprovedOutlets = bonusStatus.approvedOutlets > 0;
                    const hasFirstSale = bonusStatus.hasFirstSale;
                    const isBonusApproved = bonusStatus.alreadyPersistedCredited;
                    const isFirst = idx === 0;

                    return (
                      <tr 
                        key={mgr.id} 
                        className="hover:bg-[#F7F5EF]/60 transition-colors"
                      >
                        {/* 1. REFERRED BY (REFERRER) - Spans all referred managers in this group */}
                        {isFirst && (
                          <td 
                            rowSpan={group.referredManagers.length} 
                            className="py-3.5 px-4 align-top border-r border-[#E2E9E3]/40 bg-white"
                          >
                            <div className="font-bold text-[#123C32] flex items-center gap-1.5 flex-wrap">
                              {group.referrerManagerId && onSelectProfileManagerId ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectProfileManagerId(group.referrerManagerId!)}
                                  className="group/name text-left font-bold text-[#123C32] hover:text-[#1B6B50] flex items-center gap-1 transition-colors focus:outline-none"
                                  title={`Click to view full manager profile for ${group.referrerName}`}
                                >
                                  <span className="group-hover/name:underline underline-offset-2 decoration-[#1B6B50]">
                                    {group.referrerName}
                                  </span>
                                  <ChevronRight className="w-3.5 h-3.5 text-[#78847D] opacity-40 group-hover/name:opacity-100 group-hover/name:translate-x-0.5 group-hover/name:text-[#1B6B50] transition-all shrink-0" />
                                </button>
                              ) : (
                                <span>{group.referrerName}</span>
                              )}
                              <span className="font-mono text-[10px] font-bold text-[#1B6B50] bg-[#1B6B50]/10 px-1.5 py-0.5 rounded">
                                ({group.referrerCode})
                              </span>
                            </div>
                          </td>
                        )}

                        {/* 2. REFERRED MANAGER */}
                        <td className="py-3.5 px-4 align-top">
                          <div className="flex items-center gap-1.5 min-h-[24px] flex-wrap">
                            <span className="font-bold text-[#123C32]">{mgr.name}</span>
                            <span className="font-mono text-[10px] font-bold text-[#1B6B50] bg-[#1B6B50]/10 px-1.5 py-0.5 rounded">
                              ({mgr.referralCode})
                            </span>
                          </div>
                        </td>

                        {/* 3. REFERRED OUTLETS */}
                        <td className="py-3.5 px-4 align-top">
                          <div className="flex items-center min-h-[24px]">
                            {outlets.length > 0 ? (
                              <span className="text-[#202B27] font-medium text-xs">
                                {outlets[0].restaurantName}
                                {outlets.length > 1 && ` (+${outlets.length - 1} more)`}
                              </span>
                            ) : (
                              <span className="text-xs text-[#78847D] italic">
                                0 outlets onboarded
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 4. STATUS */}
                        <td className="py-3.5 px-4 align-top text-center">
                          <div className="flex items-center justify-center min-h-[24px]">
                            <Badge status={mgr.status} size="sm" />
                          </div>
                        </td>

                        {/* 5. APPROVE ₹2,000 BONUS ACTION */}
                        <td className="py-3.5 px-4 align-top text-center">
                          {isBonusApproved ? (
                            <span className="inline-flex items-center gap-1 bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-2.5 py-1 rounded-full font-bold text-[11px]">
                              <CheckCircle2 className="w-3.5 h-3.5" /> ₹2,000 Credited
                            </span>
                          ) : hasFirstSale ? (
                            <button
                              type="button"
                              onClick={() => handleApprove(mgr.id, mgr.name, group.referrerCode, group.referrerManagerId)}
                              className="px-2.5 py-1 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-lg text-[11px] font-bold shadow-xs inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <Check className="w-3 h-3" /> Approve ₹2,000
                            </button>
                          ) : hasApprovedOutlets ? (
                            <span className="text-[11px] text-[#D99A32] font-semibold">
                              Awaiting First Sale
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#78847D] italic">
                              Awaiting Outlets
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  useApp,
  getDownlineReferralBonusStatus,
  computeDeduplicatedReferralBonus,
  getDirectlyReferredManagers,
} from '../../context/AppContext';
import { 
  Store, 
  Clock, 
  CheckCircle2, 
  Sparkles, 
  PlusCircle, 
  Wallet, 
  User
} from 'lucide-react';
import { RestaurantReferral, Manager } from '../../types';

export const ManagerOverview: React.FC = () => {
  const { 
    currentManager, 
    isRewardsReady,
    restaurants, 
    salesTransactions,
    walletTransactions,
    allManagers,
    rewardClaims,
    directReferralBonus,
    defaultCommissionRate,
    setManagerSubView,
    setIsAddRestaurantModalOpen 
  } = useApp();

  const [filterTab, setFilterTab] = useState<'all' | 'restaurants' | 'people'>('all');

  // Filter manager's own restaurants
  const userRestaurants = restaurants.filter(r => r.managerId === currentManager.id);
  
  // Filter managers referred directly by this manager's own referral code / ID (never self or shared sponsor peers)
  const userReferredPeople = getDirectlyReferredManagers(allManagers, currentManager);


  const totalReferredCount = userRestaurants.length + userReferredPeople.length;
  const activeCount = userRestaurants.filter(r => r.status === 'active').length;
  const fallbackRate = currentManager.commissionRate ?? defaultCommissionRate ?? 10;

  // Deterministic memoized selector: sums outlet sales commissions + deduplicated direct referral bonuses minus claims
  const totalRewardsEarned = useMemo(() => {
    if (!currentManager?.id || !isRewardsReady) return 0;

    const approvedRests = restaurants.filter(
      r => r.managerId === currentManager.id && (r.status === 'active' || r.status === 'approved')
    );

    const seenTxIds = new Set<string>();
    let grossSalesCommission = 0;
    salesTransactions.forEach(tx => {
      if (seenTxIds.has(tx.id)) return;
      const belongsToManager =
        tx.managerId === currentManager.id ||
        approvedRests.some(
          r =>
            r.id === tx.restaurantId ||
            (r.customerId && r.customerId === tx.restaurantId) ||
            (r.mappedPurityId && r.mappedPurityId === tx.restaurantId)
        );
      if (belongsToManager) {
        seenTxIds.add(tx.id);
        const rawReward = Number(tx.rewardAmount);
        grossSalesCommission += Number.isFinite(rawReward)
          ? rawReward
          : Math.round((Number(tx.amount) || 0) * (fallbackRate / 100));
      }
    });

    const dedupedReferralBonus = computeDeduplicatedReferralBonus(
      currentManager,
      allManagers,
      restaurants,
      salesTransactions,
      walletTransactions,
      directReferralBonus || 2000
    );

    const redeemedAmount = rewardClaims
      .filter(
        c =>
          c.managerId === currentManager.id &&
          (c.status === 'completed' || c.status === 'approved' || c.status === 'pending')
      )
      .reduce((sum, c) => sum + (Number(c.requiredAmount) || 0), 0);

    return Math.max(0, Math.round(grossSalesCommission) + dedupedReferralBonus - redeemedAmount);
  }, [
    currentManager,
    isRewardsReady,
    restaurants,
    salesTransactions,
    walletTransactions,
    allManagers,
    rewardClaims,
    directReferralBonus,
    fallbackRate,
  ]);
  const myPendingClaims = rewardClaims.filter(
    c => c.managerId === currentManager.id && c.status === 'pending'
  );
  const pendingClaimsAmount = myPendingClaims.reduce(
    (sum, c) => sum + (Number(c.requiredAmount) || 0),
    0
  );

  // Map unified table items directly from Supabase-backed state
  const restaurantItems = userRestaurants.map(r => {
    const liveSalesVal = r.totalSales > 0 ? r.totalSales : r.monthlySales;
    const rewardVal =
      r.totalRewardsGenerated > 0
        ? Math.round(r.totalRewardsGenerated)
        : Math.round(liveSalesVal * (fallbackRate / 100));
    return {
      id: r.id,
      kind: 'restaurant' as const,
      name: r.restaurantName,
      subtext:
        r.status === 'active'
          ? `${r.city || 'Kochi'} • ${r.mappedPurityId || 'Mapped'}`
          : r.status === 'deactivated'
            ? `${r.city || 'Kochi'} • ${r.mappedPurityId ? `${r.mappedPurityId} • ` : ''}Deactivated in Purit ERP`
            : r.status === 'rejected'
              ? `${r.city || 'Kochi'} • Application Rejected`
              : `${r.city || 'Kochi'} • Pending Admin Verification`,
      status: r.status,
      salesText: r.status === 'active'
        ? (liveSalesVal > 0 ? `₹${liveSalesVal.toLocaleString('en-IN')}` : '₹0')
        : r.status === 'deactivated'
          ? 'Deactivated in Purit ERP'
          : r.status === 'pending'
            ? 'Pending Admin Approval'
            : 'Application Rejected',
      pointsText: r.status === 'active' && rewardVal > 0
        ? `+${rewardVal.toLocaleString('en-IN')} pts`
        : '0 pts',
      rewardCashText: r.status === 'active' && rewardVal > 0
        ? `₹${rewardVal.toLocaleString('en-IN')}`
        : '₹0',
      date: r.submissionDate
    };
  });

  const peopleItems = userReferredPeople.map(p => {
    const bonusStatus = getDownlineReferralBonusStatus(p, restaurants, salesTransactions);
    const { approvedOutlets, pendingCount, totalOutlets, isCredited } = bonusStatus;
    const bonusText = `₹${(directReferralBonus || 2000).toLocaleString('en-IN')}`;

    let statusLabel = 'Awaiting Restaurant Onboarding';
    let statusKind: 'pending' | 'qualified' | 'in_progress' = 'pending';

    if (isCredited || approvedOutlets > 0) {
      statusLabel = 'Approved • Bonus Credited';
      statusKind = 'qualified';
    } else if (pendingCount > 0) {
      statusLabel = 'Pending Admin Approval';
      statusKind = 'in_progress';
    } else {
      statusLabel = 'Awaiting Restaurant Onboarding';
      statusKind = 'pending';
    }

    return {
      id: p.id,
      kind: 'person' as const,
      name: p.name,
      subtext: `Manager Code: ${p.referralCode} • Mobile: ${p.mobile}`,
      status: statusKind,
      statusLabel,
      hasOnboardedOutlets: totalOutlets > 0,
      isBonusApproved: isCredited || approvedOutlets > 0,
      salesText: totalOutlets > 0 ? `${totalOutlets} outlet${totalOutlets > 1 ? 's' : ''} onboarded` : '0 outlets onboarded',
      pointsText: isCredited || approvedOutlets > 0 ? `+${(directReferralBonus || 2000).toLocaleString('en-IN')} pts` : '0 pts',
      rewardCashText: isCredited || approvedOutlets > 0 ? `+${bonusText} Direct Bonus` : '₹0',
      date: p.registeredDate
    };
  });

  const allItems = [...restaurantItems, ...peopleItems].sort((a, b) => {
    const timeA = parseInt(a.id?.match(/(?:cust|req)_(\d+)_/)?.[1] || '0', 10);
    const timeB = parseInt(b.id?.match(/(?:cust|req)_(\d+)_/)?.[1] || '0', 10);
    if (timeA && timeB) return timeB - timeA;
    return (b.date || '').localeCompare(a.date || '');
  });

  const displayedItems = filterTab === 'restaurants' 
    ? restaurantItems 
    : filterTab === 'people' 
      ? peopleItems 
      : allItems;

  return (
    <div className="space-y-4 sm:space-y-6">
      
      {/* Unified Rewards & KPI Summary Card */}
      <div className="rounded-2xl bg-[#FFFFFF] border border-[#E2E9E3] shadow-sm overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-stretch">

          {/* Primary Hero Section: Total Rewards Earned */}
          <div className="relative bg-gradient-to-br from-[#113829] via-[#123C32] to-[#1B6B50] text-white px-4 py-4 sm:px-6 sm:py-5 lg:w-[38%] flex flex-col justify-center overflow-hidden">
            <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-[#D5AE62]/15 blur-xl" />
            <div className="relative min-w-0">
              <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-white/80 block">
                Total Rewards Earned
              </span>
              <div className="text-2xl sm:text-3xl font-black text-white tracking-tight tabular-nums mt-1">
                {isRewardsReady ? (
                  `₹${totalRewardsEarned.toLocaleString('en-IN')}`
                ) : (
                  <span className="inline-block h-8 w-28 rounded-lg bg-white/15 animate-pulse align-middle" />
                )}
              </div>
            </div>
          </div>

          {/* Secondary Metrics Strip: Total Referred, Active Outlets, Pending Claims */}
          <div className="grid grid-cols-3 divide-x divide-[#E2E9E3] border-t lg:border-t-0 lg:border-l border-[#E2E9E3] bg-gradient-to-b from-[#F7F5EF]/50 to-[#FFFFFF] lg:flex-1">

            {/* Total Referred */}
            <div className="px-2.5 py-3 sm:px-5 sm:py-4 lg:py-5 flex flex-col justify-between min-w-0 hover:bg-[#F7F5EF]/60 transition-colors">
              <div className="flex items-start justify-between gap-1 text-[#78847D]">
                <span className="text-[10px] sm:text-xs font-semibold leading-tight text-[#78847D]">
                  Total Referred
                </span>
                <div className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 rounded-md bg-[#113829]/10 flex items-center justify-center text-[#113829]">
                  <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 sm:mt-2">
                <div className="text-lg sm:text-2xl font-black text-[#113829] tabular-nums leading-none">
                  {totalReferredCount}
                </div>
                <div className="text-[10px] sm:text-[11px] text-[#78847D] mt-1 truncate">
                  {userRestaurants.length} {userRestaurants.length === 1 ? 'outlet' : 'outlets'} • {userReferredPeople.length} {userReferredPeople.length === 1 ? 'manager' : 'managers'}
                </div>
              </div>
            </div>

            {/* Active Outlets */}
            <div className="px-2.5 py-3 sm:px-5 sm:py-4 lg:py-5 flex flex-col justify-between min-w-0 hover:bg-[#F7F5EF]/60 transition-colors">
              <div className="flex items-start justify-between gap-1 text-[#78847D]">
                <span className="text-[10px] sm:text-xs font-semibold leading-tight text-[#78847D]">
                  Active Outlets
                </span>
                <div className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 rounded-md bg-[#21865A]/10 flex items-center justify-center text-[#21865A]">
                  <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 sm:mt-2">
                <div className="text-lg sm:text-2xl font-black text-[#21865A] tabular-nums leading-none">
                  {activeCount}
                </div>
                <div className="text-[10px] sm:text-[11px] text-[#78847D] mt-1 truncate">
                  Generating rewards
                </div>
              </div>
            </div>

            {/* Pending Claims */}
            <div className="px-2.5 py-3 sm:px-5 sm:py-4 lg:py-5 flex flex-col justify-between min-w-0 hover:bg-[#F7F5EF]/60 transition-colors">
              <div className="flex items-start justify-between gap-1 text-[#78847D]">
                <span className="text-[10px] sm:text-xs font-semibold leading-tight text-[#78847D]">
                  Pending Claims
                </span>
                <div className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 rounded-md bg-[#D99A32]/15 flex items-center justify-center text-[#D99A32]">
                  <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </div>
              </div>
              <div className="mt-1.5 sm:mt-2">
                <div className="text-lg sm:text-2xl font-black text-[#D99A32] tabular-nums leading-none truncate">
                  ₹{pendingClaimsAmount.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] sm:text-[11px] text-[#78847D] mt-1 truncate">
                  {myPendingClaims.length > 0
                    ? `${myPendingClaims.length} awaiting approval`
                    : 'No claims awaiting'}
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>

      {/* Quick Action Buttons Below Cards */}
      <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
        <button 
          onClick={() => {
            setIsAddRestaurantModalOpen(true);
          }}
          className="btn-primary text-xs flex items-center justify-center gap-1.5 py-2.5 px-3 sm:px-4 shadow-xs w-full sm:w-auto cursor-pointer"
        >
          <PlusCircle className="w-4 h-4 shrink-0" />
          <span>Add Restaurant</span>
        </button>
        

        <button 
          onClick={() => setManagerSubView('claim')}
          className="btn-accent text-xs flex items-center justify-center gap-1.5 py-2.5 px-3 sm:px-4 shadow-xs w-full sm:w-auto cursor-pointer"
        >
          <Wallet className="w-4 h-4 text-[#123C32] shrink-0" />
          <span>Withdraw</span>
        </button>

      </div>

      {/* SINGLE UNIFIED TABLE (Referred Restaurants & Referred People) */}
      <div className="purity-card p-3.5 sm:p-5 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-[#E2E9E3]">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-[#123C32] break-words">
              Referral Directory &amp; Rewards Tracker
            </h2>
          </div>

          {/* Filter Tabs */}
          <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-[#F7F5EF] p-1 rounded-xl border border-[#E2E9E3] text-[11px] sm:text-xs w-full sm:w-auto">
            <button
              onClick={() => setFilterTab('all')}
              className={`px-1.5 sm:px-3 py-1.5 rounded-lg font-semibold transition-all text-center truncate cursor-pointer ${
                filterTab === 'all' 
                  ? 'bg-[#123C32] text-white shadow-xs' 
                  : 'text-[#78847D] hover:text-[#123C32]'
              }`}
            >
              All ({allItems.length})
            </button>
            <button
              onClick={() => setFilterTab('restaurants')}
              className={`px-1.5 sm:px-3 py-1.5 rounded-lg font-semibold transition-all text-center truncate cursor-pointer ${
                filterTab === 'restaurants' 
                  ? 'bg-[#123C32] text-white shadow-xs' 
                  : 'text-[#78847D] hover:text-[#123C32]'
              }`}
            >
              Restaurants ({restaurantItems.length})
            </button>
            <button
              onClick={() => setFilterTab('people')}
              className={`px-1.5 sm:px-3 py-1.5 rounded-lg font-semibold transition-all text-center truncate cursor-pointer ${
                filterTab === 'people' 
                  ? 'bg-[#123C32] text-white shadow-xs' 
                  : 'text-[#78847D] hover:text-[#123C32]'
              }`}
            >
              Referred ({peopleItems.length})
            </button>
          </div>
        </div>

        {displayedItems.length === 0 ? (
          <div className="py-10 px-4 text-center text-[#78847D]">
            <div className="flex flex-col items-center justify-center gap-2 max-w-sm mx-auto">
              <div className="w-10 h-10 rounded-2xl bg-[#123C32]/10 flex items-center justify-center text-[#123C32]">
                <Store className="w-5 h-5 text-[#1B6B50]" />
              </div>
              <span className="font-bold text-sm text-[#123C32]">No records in directory yet</span>
              <p className="text-xs text-[#78847D] break-words">
                Your submitted restaurants and referred managers will appear here automatically once added.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Card List (Zero Horizontal Scroll) */}
            <div className="sm:hidden divide-y divide-[#E2E9E3]">
              {displayedItems.map(item => (
                <div key={item.id} className="py-3.5 space-y-2.5 min-w-0">
                  <div className="flex items-start justify-between gap-2.5 min-w-0">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 ${
                        item.kind === 'restaurant' 
                          ? 'bg-[#123C32] text-white shadow-2xs' 
                          : 'bg-[#D5AE62] text-[#123C32] shadow-2xs'
                      }`}>
                        {item.kind === 'restaurant' ? (
                          <Store className="w-4 h-4" />
                        ) : (
                          <User className="w-4 h-4 text-[#123C32]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-xs text-[#202B27] break-words">{item.name}</div>
                        <div className="text-[11px] text-[#78847D] mt-0.5 break-words">{item.subtext}</div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {item.kind === 'restaurant' ? (
                        item.status === 'active' ? (
                          <div>
                            <div className="font-bold text-[#1B6B50] text-xs">{item.rewardCashText}</div>
                            <div className="text-[10px] text-[#78847D]">{item.pointsText}</div>
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#D99A32]">0 pts</span>
                        )
                      ) : item.status === 'qualified' ? (
                        <span className="inline-flex items-center gap-1 bg-[#D5AE62]/20 border border-[#D5AE62]/50 text-[#123C32] px-2 py-0.5 rounded-lg font-black text-xs">
                          +₹{(directReferralBonus || 2000).toLocaleString('en-IN')}
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-[#78847D]">₹0</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pl-10 text-[11px]">
                    <div>
                      {item.kind === 'restaurant' ? (
                        item.status === 'active' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#21865A]" /> Active
                          </span>
                        ) : item.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#D99A32]" /> Pending Approval
                          </span>
                        ) : item.status === 'deactivated' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#D9534F]" /> Deactivated
                          </span>
                        ) : item.status === 'rejected' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/20">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#D9534F]" /> Rejected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#78847D]/10 text-[#78847D] border border-[#78847D]/20">
                            Inactive
                          </span>
                        )
                      ) : item.status === 'qualified' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20">
                          <CheckCircle2 className="w-3 h-3" /> Approved • Bonus Credited
                        </span>
                      ) : item.status === 'in_progress' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30">
                          <Clock className="w-3 h-3" /> Pending Approval
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#78847D]/10 text-[#78847D] border border-[#78847D]/20">
                          <Clock className="w-3 h-3" /> Awaiting Onboarding
                        </span>
                      )}
                    </div>
                    <span className="text-[#78847D] font-medium break-words">{item.salesText}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F5EF]/80 text-[11px] font-bold text-[#78847D] uppercase tracking-wider border-b border-[#E2E9E3]">
                    <th className="py-3 px-4">Referral Details</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4">Sales / Qualification</th>
                    <th className="py-3 px-4 text-right">Reward Points / Bonus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E9E3] text-xs">
                  {displayedItems.map(item => (
                    <tr key={item.id} className="hover:bg-[#F7F5EF]/60 transition-colors">
                      {/* Referral Name & Subtext */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                            item.kind === 'restaurant' 
                              ? 'bg-[#123C32] text-white shadow-2xs' 
                              : 'bg-[#D5AE62] text-[#123C32] shadow-2xs'
                          }`}>
                            {item.kind === 'restaurant' ? (
                              <Store className="w-4 h-4" />
                            ) : (
                              <User className="w-4 h-4 text-[#123C32]" />
                            )}
                          </div>
                          <div>
                            <div className="font-bold text-[#202B27]">{item.name}</div>
                            <div className="text-[11px] text-[#78847D] mt-0.5">{item.subtext}</div>
                          </div>
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-3">
                        {item.kind === 'restaurant' ? (
                          item.status === 'active' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#21865A] animate-pulse"></span>
                              Active
                            </span>
                          ) : item.status === 'pending' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#D99A32]"></span>
                              Pending Approval
                            </span>
                          ) : item.status === 'deactivated' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#D9534F]"></span>
                              Deactivated
                            </span>
                          ) : item.status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#D9534F]"></span>
                              Rejected
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#78847D]/10 text-[#78847D] border border-[#78847D]/20">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#78847D]"></span>
                              Inactive
                            </span>
                          )
                        ) : (
                          item.status === 'qualified' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20">
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#21865A]" />
                              Approved • Bonus Credited
                            </span>
                          ) : item.status === 'in_progress' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30">
                              <Clock className="w-3.5 h-3.5 text-[#D99A32]" />
                              Pending Admin Approval
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#78847D]/10 text-[#78847D] border border-[#78847D]/20">
                              <Clock className="w-3.5 h-3.5 text-[#78847D]" />
                              Awaiting Restaurant Onboarding
                            </span>
                          )
                        )}
                      </td>

                      {/* Sales / Qualification */}
                      <td className="py-3.5 px-4 font-medium text-[#202B27]">
                        {item.salesText}
                      </td>

                      {/* Reward Points / Bonus */}
                      <td className="py-3.5 px-4 text-right">
                        {item.kind === 'restaurant' ? (
                          item.status === 'active' ? (
                            <div>
                              <div className="font-bold text-[#1B6B50] text-sm">
                                {item.rewardCashText}
                              </div>
                              <div className="text-[10px] text-[#78847D] font-medium">
                                {item.pointsText} {item.pointsText !== '0 pts' ? '(sales reward)' : ''}
                              </div>
                            </div>
                          ) : item.status === 'pending' ? (
                            <div>
                              <span className="text-[#D99A32] font-semibold text-xs">0 pts</span>
                              <span className="text-[10px] text-[#78847D] block">Pending Admin Approval</span>
                            </div>
                          ) : (
                            <div>
                              <span className="text-[#78847D] font-semibold text-xs">0 pts</span>
                              <span className="text-[10px] text-[#D9534F] block">
                                {item.status === 'deactivated'
                                  ? 'Deactivated in Purit ERP'
                                  : item.status === 'rejected'
                                    ? 'Rejected'
                                    : 'Inactive (no points)'}
                              </span>
                            </div>
                          )
                        ) : (
                          item.status === 'qualified' ? (
                            <div>
                              <div className="inline-flex items-center gap-1 bg-[#D5AE62]/20 border border-[#D5AE62]/50 text-[#123C32] px-2.5 py-1 rounded-lg font-black text-sm shadow-2xs">
                                <Sparkles className="w-3.5 h-3.5 text-[#D5AE62]" />
                                +₹{(directReferralBonus || 2000).toLocaleString('en-IN')}
                              </div>
                              <span className="text-[10px] text-[#1B6B50] font-bold block mt-0.5">Direct Bonus Credited</span>
                            </div>
                          ) : (
                            <div>
                              <span className="text-[#78847D] font-bold text-xs">₹0</span>
                              <span className={`text-[10px] block font-medium ${item.hasOnboardedOutlets ? 'text-[#D99A32]' : 'text-[#78847D]'}`}>
                                {item.hasOnboardedOutlets ? 'Pending Admin Approval' : 'Awaiting Restaurant Onboarding'}
                              </span>
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

    </div>
  );
};

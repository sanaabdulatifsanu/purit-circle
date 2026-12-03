import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { 
  Store, 
  Clock, 
  CheckCircle2, 
  Sparkles, 
  PlusCircle, 
  Gift, 
  User,
  Receipt,
  ShoppingBag,
  ArrowRight
} from 'lucide-react';
import { RestaurantReferral, Manager } from '../../types';

export const ManagerOverview: React.FC = () => {
  const { 
    currentManager, 
    restaurants, 
    salesTransactions,
    allManagers,
    rewardClaims,
    setManagerSubView,
    setIsAddRestaurantModalOpen 
  } = useApp();

  const [filterTab, setFilterTab] = useState<'all' | 'restaurants' | 'people'>('all');

  // Filter manager's own restaurants
  const userRestaurants = restaurants.filter(r => r.managerId === currentManager.id);

  // Filter live sales for manager's approved restaurants
  const myRecentSales = salesTransactions
    .filter(
      tx =>
        tx.managerId === currentManager.id ||
        userRestaurants.some(
          r =>
            r.id === tx.restaurantId ||
            (r.customerId && r.customerId === tx.restaurantId) ||
            (r.mappedPurityId && r.mappedPurityId === tx.restaurantId)
        )
    )
    .slice(0, 8);
  
  // Filter people referred by this manager's unique referral code
  const userReferredPeople = allManagers.filter(
    m => m.referredByCode?.toUpperCase() === currentManager.referralCode?.toUpperCase()
  );


  const activeCount = userRestaurants.filter(r => r.status === 'active').length;
  const totalRewardsEarned = currentManager.walletBalance;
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
    return {
      id: r.id,
      kind: 'restaurant' as const,
      name: r.restaurantName,
      subtext: `${r.city || 'Kochi'} • ${r.status === 'active' ? (r.mappedPurityId || 'Mapped') : 'Pending Admin Verification'}`,
      status: r.status,
      salesText: r.status === 'active'
        ? (liveSalesVal > 0 ? `₹${liveSalesVal.toLocaleString('en-IN')}` : '₹0')
        : r.status === 'pending'
          ? 'Pending Admin Approval'
          : 'Application Rejected',
      pointsText: r.status === 'active' && liveSalesVal > 0
        ? `+${Math.round(liveSalesVal * 0.1).toLocaleString('en-IN')} pts`
        : '0 pts',
      rewardCashText: r.status === 'active' && liveSalesVal > 0
        ? `₹${Math.round(liveSalesVal * 0.1).toLocaleString('en-IN')}`
        : '₹0',
      date: r.submissionDate
    };
  });

  const peopleItems = userReferredPeople.map(p => {
    // Check if the referred manager has onboarded any approved restaurant
    const managerRestaurants = restaurants.filter(
      r => (r.managerId === p.id || (p.name && r.managerName?.toLowerCase() === p.name.toLowerCase())) && r.status === 'active'
    );
    const approvedCount = Math.max(p.referredRestaurantsCount || 0, managerRestaurants.length);
    const hasOnboardedOutlets = approvedCount > 0;
    // Check if admin approved the ₹2,000 bonus
    const isBonusApproved = localStorage.getItem(`purit_bonus_approved_${p.id}`) === 'true';

    let statusLabel = 'Awaiting Restaurant Onboarding';
    let statusKind: 'pending' | 'qualified' | 'in_progress' = 'pending';

    if (!hasOnboardedOutlets) {
      statusLabel = 'Awaiting Restaurant Onboarding';
      statusKind = 'pending';
    } else if (!isBonusApproved) {
      statusLabel = 'Pending Admin Approval';
      statusKind = 'in_progress';
    } else {
      statusLabel = 'Bonus Credited';
      statusKind = 'qualified';
    }

    return {
      id: p.id,
      kind: 'person' as const,
      name: p.name,
      subtext: `Manager Code: ${p.referralCode} • Mobile: ${p.mobile}`,
      status: statusKind,
      statusLabel,
      hasOnboardedOutlets,
      isBonusApproved,
      salesText: hasOnboardedOutlets ? `${approvedCount} outlet${approvedCount > 1 ? 's' : ''} onboarded` : '0 outlets onboarded',
      pointsText: isBonusApproved ? '+2,000 pts' : '0 pts',
      rewardCashText: isBonusApproved ? '₹2,000 Direct Bonus' : '₹0',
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
                ₹{totalRewardsEarned.toLocaleString('en-IN')}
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
                  {userRestaurants.length}
                </div>
                <div className="text-[10px] sm:text-[11px] text-[#78847D] mt-1 truncate">
                  {activeCount} active {activeCount === 1 ? 'outlet' : 'outlets'}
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
          className="btn-accent text-xs flex items-center justify-center gap-1.5 py-2.5 px-3 sm:px-4 shadow-xs w-full sm:w-auto"
        >
          <Gift className="w-4 h-4 text-[#123C32] shrink-0" />
          <span>Claim Rewards</span>
        </button>

      </div>

      {/* RECENT RESTAURANT SALES LIVE FEED */}
      <div className="purity-card p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-[#E2E9E3]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#21865A]/10 text-[#21865A] flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-[#123C32]">
                  Recent Restaurant Sales
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#21865A] animate-pulse" />
                  Live
                </span>
              </div>
              <p className="text-[11px] text-[#78847D]">
                Live orders placed by your approved restaurants in Purit ERP
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setManagerSubView('restaurants')}
            className="text-xs font-bold text-[#1B6B50] hover:text-[#123C32] flex items-center gap-1 self-start sm:self-auto cursor-pointer"
          >
            View All Restaurants <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {myRecentSales.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#78847D] bg-[#F7F5EF]/50 rounded-xl border border-[#E2E9E3]">
            <ShoppingBag className="w-6 h-6 text-[#78847D]/50 mx-auto mb-2" />
            No live orders recorded yet for your approved restaurants. New sales will appear here automatically.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E9E3]">
            {myRecentSales.map(order => (
              <div
                key={order.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#F7F5EF]/60 px-2 rounded-xl transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-xs text-[#123C32]">{order.restaurantName}</span>
                    <span className="text-[10px] font-mono bg-[#123C32]/5 text-[#123C32] px-1.5 py-0.5 rounded">
                      {order.invoiceNumber || order.id}
                    </span>
                    <span className="text-[11px] text-[#78847D]">{order.date}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {order.items.length > 0 ? (
                      order.items.map((item, idx) => (
                        <span
                          key={`${order.id}-ov-item-${idx}`}
                          className="text-[10px] font-medium bg-[#F7F5EF] border border-[#E2E9E3] text-[#202B27] px-2 py-0.5 rounded-md"
                        >
                          {item.productName} × <strong className="text-[#1B6B50]">{item.unitsSold}</strong>
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-[#78847D]">Purit invoice order</span>
                    )}
                  </div>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                  <span className="font-black text-sm text-[#123C32]">
                    ₹{order.amount.toLocaleString('en-IN')}
                  </span>
                  <span className="text-[10px] font-bold text-[#21865A]">
                    +₹{order.rewardAmount.toLocaleString('en-IN')} reward
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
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
                          ₹2,000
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
                          <CheckCircle2 className="w-3 h-3" /> Bonus Credited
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
                              Bonus Credited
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
                                {item.pointsText} {item.pointsText !== '0 pts' ? '(10% sales reward)' : ''}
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
                                {item.status === 'rejected' ? 'Rejected' : 'Inactive (no points)'}
                              </span>
                            </div>
                          )
                        ) : (
                          item.status === 'qualified' ? (
                            <div>
                              <div className="inline-flex items-center gap-1 bg-[#D5AE62]/20 border border-[#D5AE62]/50 text-[#123C32] px-2.5 py-1 rounded-lg font-black text-sm shadow-2xs">
                                <Sparkles className="w-3.5 h-3.5 text-[#D5AE62]" />
                                ₹2,000
                              </div>
                              <span className="text-[10px] text-[#1B6B50] font-bold block mt-0.5">Direct Bonus Received</span>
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

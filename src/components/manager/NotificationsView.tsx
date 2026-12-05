import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { RestaurantReferral } from '../../types';
import {
  RestaurantProductRatesEditor,
  buildRestaurantProductCatalog,
  buildInitialProductRatesDraft,
  parseProductRatesDraft,
} from '../shared/RestaurantProductRatesEditor';
import { 
  Bell, 
  CheckCircle2, 
  AlertCircle, 
  Info, 
  Check, 
  X, 
  Store, 
  User, 
  Phone, 
  MapPin, 
  Tag, 
  XCircle,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Building2,
  Send
} from 'lucide-react';

export const NotificationsView: React.FC = () => {
  const { 
    role, 
    currentManager,
    notifications, 
    markNotificationRead, 
    setAdminSubView,
    setClaimsViewMode,
    restaurants, 
    allManagers, 
    defaultCommissionRate,
    erpProducts,
    productCommissions,
    forwardRestaurantToAdmin,
    approveRestaurant, 
    convertToPuritCustomer,
    rejectRestaurant 
  } = useApp();

  const productCatalog = useMemo(
    () => buildRestaurantProductCatalog(erpProducts, productCommissions),
    [erpProducts, productCommissions]
  );

  const [activeTab, setActiveTab] = useState<'all' | 'verifications' | 'system'>('all');
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  
  // Convert to Purit Customer modal state
  const [convertTarget, setConvertTarget] = useState<{ id: string; name: string; managerName: string; managerCode: string; existingPurityId?: string } | null>(null);
  const [purityCustomerId, setPurityCustomerId] = useState('');
  const [convertPersonalPct, setConvertPersonalPct] = useState<string>(String(defaultCommissionRate ?? 10));
  const [convertProductRates, setConvertProductRates] = useState<Record<string, string>>({});
  const [isConverting, setIsConverting] = useState(false);

  // Quick Approve & Set Personal Percentage modal state
  const [approveTarget, setApproveTarget] = useState<{ id: string; name: string } | null>(null);
  const [approvePersonalPct, setApprovePersonalPct] = useState<string>(String(defaultCommissionRate ?? 10));
  const [approveProductRates, setApproveProductRates] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const openConvertModal = (restaurantId: string, restName: string, mgrName: string, mgrCode: string, existingId?: string) => {
    const autoId = existingId || `PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`;
    const matchedRest = restaurants.find(r => r.id === restaurantId);
    const basePct = matchedRest?.personalPercentage ?? defaultCommissionRate ?? 10;
    setConvertTarget({
      id: restaurantId,
      name: restName,
      managerName: mgrName,
      managerCode: mgrCode,
      existingPurityId: autoId,
    });
    setPurityCustomerId(autoId);
    setConvertPersonalPct(String(basePct));
    setConvertProductRates(
      buildInitialProductRatesDraft(productCatalog, matchedRest?.productPercentages, basePct)
    );
  };

  const handleConfirmConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget || isConverting) return;
    const parsedPct = convertPersonalPct.trim() === '' ? null : Number(convertPersonalPct);
    const validPct = parsedPct !== null && Number.isFinite(parsedPct)
      ? Math.max(0, Math.min(100, parsedPct))
      : (defaultCommissionRate ?? 10);
    const productPcts = parseProductRatesDraft(convertProductRates, productCatalog, validPct);

    setIsConverting(true);
    const res = await convertToPuritCustomer(convertTarget.id, purityCustomerId, validPct, productPcts);
    setIsConverting(false);
    setConvertTarget(null);
    setActionFeedback({ type: res.success ? 'success' : 'error', message: res.message });
    setTimeout(() => setActionFeedback(null), 5000);
  };

  const roleNotifs = notifications.filter(
    n => n.recipientRole === role && (role === 'admin' || !n.managerId || n.managerId === currentManager.id)
  );

  const verificationNotifs = roleNotifs.filter(n => n.restaurantId || n.verificationData);
  const systemNotifs = roleNotifs.filter(n => !n.restaurantId && !n.verificationData);

  const displayedNotifs = activeTab === 'all' 
    ? roleNotifs 
    : activeTab === 'verifications' 
      ? verificationNotifs 
      : systemNotifs;

  const handleApprove = (restaurantId: string, restaurantName: string) => {
    if (processingId === restaurantId) return;
    const matchedRest = restaurants.find(r => r.id === restaurantId);
    const basePct = matchedRest?.personalPercentage ?? defaultCommissionRate ?? 10;
    setApproveTarget({ id: restaurantId, name: restaurantName });
    setApprovePersonalPct(String(basePct));
    setApproveProductRates(
      buildInitialProductRatesDraft(productCatalog, matchedRest?.productPercentages, basePct)
    );
  };

  const handleConfirmApproveWithRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || processingId === approveTarget.id) return;
    const parsedPct = approvePersonalPct.trim() === '' ? null : Number(approvePersonalPct);
    const validPct = parsedPct !== null && Number.isFinite(parsedPct)
      ? Math.max(0, Math.min(100, parsedPct))
      : (defaultCommissionRate ?? 10);
    const productPcts = parseProductRatesDraft(approveProductRates, productCatalog, validPct);

    setProcessingId(approveTarget.id);
    const res = await approveRestaurant(approveTarget.id, undefined, validPct, productPcts);
    setProcessingId(null);
    setApproveTarget(null);
    setActionFeedback({
      type: res.success ? 'success' : 'error',
      message: res.message,
    });
    setTimeout(() => setActionFeedback(null), 5000);
  };

  const handleForwardToAdmin = async (restaurantId: string) => {
    if (processingId === restaurantId) return;
    setProcessingId(restaurantId);
    const res = await forwardRestaurantToAdmin(restaurantId);
    setProcessingId(null);
    setActionFeedback({
      type: res.success ? 'success' : 'error',
      message: res.message,
    });
    setTimeout(() => setActionFeedback(null), 5000);
  };

  const handleReject = async (restaurantId: string, restaurantName: string) => {
    if (processingId === restaurantId) return;
    setProcessingId(restaurantId);
    await rejectRestaurant(restaurantId, 'Declined by Admin verification');
    setProcessingId(null);
    setActionFeedback({ type: 'error', message: `"${restaurantName}" has been rejected.` });
    setTimeout(() => setActionFeedback(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Top Header (rendered inline with menu toggle below lg) */}
      <div className="hidden lg:block">
        <h1 className="text-xl font-bold text-[#123C32] flex items-center gap-2">
          <Bell className="hidden sm:block w-6 h-6 text-[#1B6B50]" /> 
          {role === 'admin' ? 'Admin Notifications & Verifications' : 'Activity & System Notifications'}
        </h1>
      </div>

      {/* Success / Action Feedback Banner */}
      {actionFeedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 animate-in fade-in duration-200 border ${
            actionFeedback.type === 'success'
              ? 'bg-[#21865A]/10 border-[#21865A]/30 text-[#21865A]'
              : 'bg-[#D9534F]/10 border-[#D9534F]/30 text-[#D9534F]'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#21865A]" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-[#D9534F]" />
            )}
            <span className="font-semibold">{actionFeedback.message}</span>
          </div>
          <button 
            onClick={() => setActionFeedback(null)}
            className="hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Admin Tab Filters */}
      {role === 'admin' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {[
            { id: 'all', label: `All Alerts (${roleNotifs.length})` },
            { id: 'verifications', label: `Verification Requests (${verificationNotifs.length})` },
            { id: 'system', label: `System Activity (${systemNotifs.length})` },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2 rounded-xl font-semibold whitespace-nowrap transition-all ${
                activeTab === tab.id 
                  ? 'bg-[#123C32] text-white shadow-sm' 
                  : 'bg-white border border-[#E2E9E3] text-[#78847D] hover:text-[#123C32] hover:border-[#123C32]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Notifications List / Cards Container */}
      <div className="space-y-4">
        {displayedNotifs.length === 0 ? (
          <div className="purity-card p-12 text-center text-[#78847D] text-xs">
            <Bell className="w-8 h-8 text-[#78847D]/40 mx-auto mb-2" />
            No notifications available in this view.
          </div>
        ) : (
          displayedNotifs.map(notif => {
            // Check if this is an Admin Verification Request
            const isVerification = role === 'admin' && (notif.restaurantId || notif.verificationData);
            
            if (isVerification) {
              const linkedRestaurant = restaurants.find(r => r.id === notif.restaurantId);
              
              const restName = linkedRestaurant?.restaurantName || notif.verificationData?.restaurantName || 'Restaurant Outlet';
              const phone = linkedRestaurant?.mobile || notif.verificationData?.phone || 'N/A';
              const gstNumber = linkedRestaurant?.gstNumber || notif.verificationData?.gstNumber || 'Not Provided';
              const linkedMgr = allManagers.find(
                m => m.id === (linkedRestaurant?.managerId || notif.downlineManagerId)
              );
              const mgrName = linkedMgr?.name || linkedRestaurant?.managerName || notif.verificationData?.managerName || 'Manager';
              const mgrCode =
                linkedMgr?.referralCode ||
                linkedRestaurant?.managerReferralCode ||
                notif.verificationData?.managerReferralCode ||
                '—';

              const currentStatus = linkedRestaurant?.status || 'pending';
              const isApproved =
                currentStatus === 'active' ||
                currentStatus === 'approved' ||
                notif.status === 'converted' ||
                notif.status === 'approved' ||
                notif.title.includes('Converted');
              const isRejected = currentStatus === 'rejected' || notif.status === 'rejected';
              const targetId = linkedRestaurant?.id || notif.restaurantId || notif.id;
              const isRowBusy = processingId === targetId;
              const isForwarded = Boolean(notif.forwardedByReferrer || linkedRestaurant?.forwardedByReferrer);
              const referrerName =
                notif.referrerManagerName ||
                linkedRestaurant?.referrerManagerName ||
                'Referring Manager';
              const isBonusCredited = Boolean(
                notif.referralBonusCredited || linkedRestaurant?.referralBonusCredited
              );
              const isExpanded = Boolean(expandedIds[notif.id]);
              const isUnread = !notif.isRead;

              const handleToggleCard = () => {
                if (isUnread) {
                  markNotificationRead(notif.id);
                }
                toggleExpand(notif.id);
              };

              return (
                <div 
                  key={notif.id}
                  className={`rounded-2xl p-4 sm:p-5 border transition-all ${
                    isUnread
                      ? 'bg-[#FFFFFF] border-[#0E3B2E]/30 border-l-4 border-l-[#0E3B2E] hover:border-[#0E3B2E]/60 hover:border-l-[#0E3B2E] shadow-subtle'
                      : 'bg-[#EAE5D9] border-[#C8C2B4] text-[#111827]'
                  }`}
                >
                  {/* Collapsed / Clickable Card Header Row */}
                  <div
                    onClick={handleToggleCard}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 cursor-pointer select-none"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#123C32]/10 text-[#123C32] flex items-center justify-center shrink-0">
                        <User className="w-5 h-5 text-[#1B6B50]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className={`text-sm ${isUnread ? 'font-bold text-[#123C32]' : 'font-normal text-[#111827]'}`}>
                            {mgrName}
                          </h3>
                          {!isApproved && !isRejected && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2 py-0.5 rounded-full shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#D99A32]" />
                              Pending
                            </span>
                          )}
                          <span className="text-[10px] font-semibold bg-[#1B6B50]/10 text-[#1B6B50] px-2 py-0.5 rounded-md">
                            Referring Manager • Code: {mgrCode}
                          </span>
                          {isForwarded && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#D5AE62]/20 text-[#123C32] border border-[#D5AE62]/50 px-2 py-0.5 rounded-full shrink-0">
                              <Sparkles className="w-3 h-3 text-[#D5AE62]" />
                              Forwarded by {referrerName}
                            </span>
                          )}
                        </div>
                        <p className={`text-xs mt-0.5 flex items-center gap-1 ${isUnread ? 'text-[#78847D]' : 'text-[#111827]'}`}>
                          <Clock className={`w-3.5 h-3.5 ${isUnread ? 'text-[#78847D]' : 'text-[#111827]'}`} />
                          Submitted {notif.timestamp}
                        </p>
                      </div>
                    </div>

                    {/* Status / Action Buttons + Dropdown Chevron */}
                    <div className="flex items-center justify-end gap-2 shrink-0">
                      {isApproved ? (
                        <div className="flex items-center gap-2">
                          {(linkedRestaurant?.mappedPurityId || linkedRestaurant?.existingPurityCustomerId) && (
                            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[#1B6B50]/15 text-[#1B6B50] border border-[#1B6B50]/30">
                              <Building2 className="w-3.5 h-3.5 text-[#1B6B50]" />
                              <span>Purit Customer: {linkedRestaurant.mappedPurityId || linkedRestaurant.existingPurityCustomerId}</span>
                            </div>
                          )}
                          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30">
                            <CheckCircle2 className="w-4 h-4 text-[#21865A]" />
                            <span>Approved</span>
                          </div>
                        </div>
                      ) : isRejected ? (
                        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-[#D9534F]/15 text-[#D9534F] border border-[#D9534F]/30">
                          <XCircle className="w-4 h-4 text-[#D9534F]" />
                          <span>Rejected</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                          {role === 'admin' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isUnread) markNotificationRead(notif.id);
                                const targetId = linkedRestaurant?.id || notif.restaurantId || notif.id;
                                const existingPuritId = linkedRestaurant?.mappedPurityId || linkedRestaurant?.existingPurityCustomerId;
                                openConvertModal(targetId, restName, mgrName, mgrCode, existingPuritId);
                              }}
                              className="px-3.5 py-1.5 bg-gradient-to-r from-[#1B6B50] to-[#0E3B2E] hover:from-[#165640] hover:to-[#0A2B21] text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all transform hover:scale-[1.02] border border-[#21865A]/30"
                              title="Convert this restaurant into an official Purit Customer on the main Purit website"
                            >
                              <Building2 className="w-3.5 h-3.5 text-[#E6F4EA]" />
                              <span>Convert to Purit Customer</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isRowBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isUnread) markNotificationRead(notif.id);
                              handleApprove(targetId, restName);
                            }}
                            className="px-3.5 py-1.5 bg-[#21865A] hover:bg-[#1B6B50] disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-xs flex items-center gap-1.5 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />{' '}
                            {isRowBusy
                              ? 'Saving...'
                              : isForwarded && !isBonusCredited
                                ? 'Approve & Credit Bonus'
                                : 'Approve'}
                          </button>
                          <button
                            type="button"
                            disabled={isRowBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isUnread) markNotificationRead(notif.id);
                              handleReject(targetId, restName);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-[#D9534F]/40 text-[#D9534F] hover:bg-[#D9534F]/10 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleCard();
                        }}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Collapse verification details for ${restName}` : `Expand verification details for ${restName}`}
                        className="p-1.5 rounded-lg text-[#78847D] hover:text-[#123C32] hover:bg-[#F7F5EF] transition-colors"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Expandable Details Panel */}
                  <div
                    aria-hidden={!isExpanded}
                    className={`grid transition-all duration-300 ease-in-out ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100 mt-4' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-4 border-t border-[#E2E9E3] items-stretch">
                    
                    {/* Restaurant Details (Restaurant Name, Phone Number & GST Number Only) */}
                    <div className="h-full bg-[#F7F5EF] p-5 rounded-xl border border-[#E2E9E3] flex flex-col">
                      <div className="flex items-center justify-between pb-2.5 border-b border-[#E2E9E3]">
                        <span className="text-[10px] text-[#78847D] uppercase font-bold tracking-wider flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-[#1B6B50]" /> Restaurant Details
                        </span>
                      </div>

                      <div className="flex-1 flex flex-col justify-center gap-3.5 pt-3.5 text-xs">
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#78847D]">Restaurant Name:</span>
                          <span className="font-bold text-[#123C32] text-right">{restName}</span>
                        </div>
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#78847D]">Phone Number:</span>
                          <span className="font-mono font-medium text-[#123C32] text-right">{phone}</span>
                        </div>
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#78847D]">GST Number:</span>
                          <span className="font-mono font-bold text-[#1B6B50] bg-[#1B6B50]/10 px-2 py-0.5 rounded text-[11px]">
                            {gstNumber}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Referring Manager & ERP Conversion Action */}
                    <div className="h-full bg-[#F7F5EF] p-5 rounded-xl border border-[#E2E9E3] flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex items-center justify-between pb-2.5 border-b border-[#E2E9E3] mb-3">
                          <span className="text-[10px] text-[#78847D] uppercase font-bold tracking-wider flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-[#D5AE62]" /> Referring Manager
                          </span>
                          <span className="font-mono font-bold text-[#1B6B50] bg-[#1B6B50]/10 px-2 py-0.5 rounded text-[11px]">
                            {mgrCode}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-xs gap-2">
                          <span className="text-[#78847D]">Manager Name:</span>
                          <span className="font-bold text-[#123C32] text-right">{mgrName}</span>
                        </div>
                      </div>

                      {/* Convert to Purit Customer Banner in Expanded View */}
                      {role === 'admin' && linkedRestaurant && !isApproved && !isRejected && (
                        <div className="pt-3 border-t border-[#E2E9E3]">
                          <div className="bg-[#1B6B50]/5 border border-[#1B6B50]/20 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5">
                              <Building2 className="w-5 h-5 text-[#1B6B50] shrink-0 mt-0.5" />
                              <div>
                                <h4 className="text-xs font-bold text-[#123C32]">Ready for Official Purit ERP?</h4>
                                <p className="text-[11px] text-[#78847D]">
                                  Convert "{restName}" to an active Purit Customer so it immediately syncs with the main Purit website.
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const targetId = linkedRestaurant?.id || notif.restaurantId || notif.id;
                                const existingPuritId = linkedRestaurant?.mappedPurityId || linkedRestaurant?.existingPurityCustomerId;
                                openConvertModal(targetId, restName, mgrName, mgrCode, existingPuritId);
                              }}
                              className="px-3.5 py-2 bg-[#1B6B50] hover:bg-[#123C32] text-white rounded-xl text-xs font-bold shadow-xs flex items-center justify-center gap-1.5 transition-all shrink-0"
                            >
                              <Building2 className="w-4 h-4" /> Convert to Purit Customer
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            // Manager Referral Notification Card (Step 1 & Step 2: Referred Manager Added a Restaurant -> Send to Admin)
            if (role === 'manager' && notif.kind === 'referral_restaurant_added') {
              const linkedRestaurant = restaurants.find(r => r.id === notif.restaurantId);
              const targetId = linkedRestaurant?.id || notif.restaurantId || notif.id;
              const isForwarded = Boolean(notif.forwardedByReferrer || linkedRestaurant?.forwardedByReferrer);
              const isApproved =
                linkedRestaurant?.status === 'active' ||
                linkedRestaurant?.status === 'approved' ||
                notif.status === 'approved';
              const isRejected = linkedRestaurant?.status === 'rejected' || notif.status === 'rejected';
              const isBonusCredited = Boolean(
                notif.referralBonusCredited || linkedRestaurant?.referralBonusCredited
              );
              const isRowBusy = processingId === targetId;
              const isUnread = !notif.isRead;
              const restName = linkedRestaurant?.restaurantName || notif.verificationData?.restaurantName || 'Restaurant';
              const downlineMgr = allManagers.find(
                m => m.id === (linkedRestaurant?.managerId || notif.downlineManagerId)
              );
              const downlineName = downlineMgr?.name || linkedRestaurant?.managerName || notif.verificationData?.managerName || 'Referred Manager';
              const downlineCode = downlineMgr?.referralCode || linkedRestaurant?.managerReferralCode || notif.verificationData?.managerReferralCode || '';
              const phone = linkedRestaurant?.mobile || notif.verificationData?.phone || '';
              const city = linkedRestaurant?.city || notif.verificationData?.city || '';

              return (
                <div
                  key={notif.id}
                  onClick={() => {
                    if (isUnread) markNotificationRead(notif.id);
                  }}
                  className={`p-4 sm:p-5 rounded-2xl border transition-all ${
                    isUnread
                      ? 'bg-[#FFFFFF] border-[#0E3B2E]/30 border-l-4 border-l-[#D5AE62] shadow-subtle'
                      : 'bg-[#FFFFFF] border-[#E2E9E3] shadow-2xs'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#D5AE62]/20 text-[#123C32] flex items-center justify-center shrink-0 mt-0.5">
                        <Store className="w-4 h-4 text-[#1B6B50]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-xs font-bold text-[#123C32]">{notif.title}</h4>
                          {downlineCode && (
                            <span className="font-mono text-[10px] font-bold bg-[#1B6B50]/10 text-[#1B6B50] px-2 py-0.5 rounded">
                              {downlineName} ({downlineCode})
                            </span>
                          )}
                          {isBonusCredited ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-2 py-0.5 rounded-full">
                              <Sparkles className="w-3 h-3" /> Bonus Credited ✓
                            </span>
                          ) : isApproved ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 px-2 py-0.5 rounded-full">
                              <CheckCircle2 className="w-3 h-3" /> Approved
                            </span>
                          ) : isRejected ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#D9534F]/15 text-[#D9534F] border border-[#D9534F]/30 px-2 py-0.5 rounded-full">
                              <XCircle className="w-3 h-3" /> Rejected
                            </span>
                          ) : isForwarded ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#1B6B50]/10 text-[#1B6B50] border border-[#1B6B50]/30 px-2 py-0.5 rounded-full">
                              <CheckCircle2 className="w-3 h-3" /> Sent to Admin
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2 py-0.5 rounded-full">
                              Action Required
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#202B27] mt-1 font-medium">{notif.message}</p>
                        {(phone || city) && (
                          <p className="text-[11px] text-[#78847D] mt-1 flex items-center gap-2 flex-wrap">
                            {phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="w-3 h-3 text-[#1B6B50]" /> {phone}
                              </span>
                            )}
                            {city && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-[#1B6B50]" /> {city}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end shrink-0">
                      {isForwarded || isApproved ? (
                        <button
                          type="button"
                          disabled
                          className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#21865A]/15 text-[#21865A] border border-[#21865A]/30 flex items-center gap-1.5 cursor-default"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Sent to Admin ✓</span>
                        </button>
                      ) : !isRejected ? (
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isUnread) markNotificationRead(notif.id);
                            handleForwardToAdmin(targetId);
                          }}
                          className="px-3.5 py-2 bg-[#123C32] hover:bg-[#1B6B50] disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5 text-[#D5AE62]" />
                          <span>{isRowBusy ? 'Sending...' : 'Send to Admin for Approval'}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            }

            // Standard System / Activity Notification Row (including Reward Claim Alerts)
            const isUnread = !notif.isRead;
            const isRewardClaimNotif =
              role === 'admin' &&
              (notif.linkAction === 'claims' ||
                notif.title.toLowerCase().includes('reward claim') ||
                notif.title.toLowerCase().includes('reward redemption'));

            const handleStandardCardClick = () => {
              if (isUnread) {
                markNotificationRead(notif.id);
              }
              if (isRewardClaimNotif) {
                setClaimsViewMode('pending-view');
                setAdminSubView('claims');
              }
            };

            return (
              <div 
                key={notif.id}
                role="button"
                tabIndex={0}
                onClick={handleStandardCardClick}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleStandardCardClick();
                  }
                }}
                className={`group p-4 rounded-2xl border flex items-start gap-4 transition-all cursor-pointer ${
                  isUnread
                    ? 'bg-[#FFFFFF] border-[#0E3B2E]/30 border-l-4 border-l-[#0E3B2E] hover:border-[#0E3B2E]/60 hover:border-l-[#0E3B2E] shadow-subtle'
                    : 'bg-[#EAE5D9] border-[#C8C2B4] text-[#111827]'
                }`}
              >
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                  notif.type === 'success' ? 'bg-[#21865A]/10 text-[#21865A]' :
                  notif.type === 'warning' ? 'bg-[#D99A32]/10 text-[#D99A32]' :
                  'bg-[#123C32]/10 text-[#123C32]'
                }`}>
                  {notif.type === 'success' && <CheckCircle2 className="w-4 h-4" />}
                  {notif.type === 'warning' && <AlertCircle className="w-4 h-4" />}
                  {notif.type === 'info' && <Info className="w-4 h-4" />}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <h4 className={`text-xs truncate ${isUnread ? 'font-bold text-[#123C32]' : 'font-normal text-[#111827]'}`}>
                        {notif.title}
                      </h4>
                      {isRewardClaimNotif && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-[#D99A32]/10 text-[#D99A32] border border-[#D99A32]/30 px-2 py-0.5 rounded-full shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#D99A32]" />
                          Pending
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] ${isUnread ? 'text-[#78847D]' : 'text-[#111827]'}`}>{notif.timestamp}</span>
                      {isRewardClaimNotif && (
                        <ChevronRight className={`w-4 h-4 group-hover:text-[#0E3B2E] group-hover:translate-x-0.5 transition-all ${isUnread ? 'text-[#78847D]' : 'text-[#111827]'}`} />
                      )}
                    </div>
                  </div>
                  <p className={`text-xs mt-1 leading-relaxed ${isUnread ? 'text-[#78847D]' : 'text-[#111827]'}`}>
                    {notif.message}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal: Convert to Purit Customer */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl relative space-y-5 animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="convert-modal-title"
          >
            {/* Close Button */}
            <button
              type="button"
              onClick={() => !isConverting && setConvertTarget(null)}
              disabled={isConverting}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-[#78847D] hover:text-[#123C32] hover:bg-[#F7F5EF] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Header */}
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl shrink-0 bg-[#1B6B50]/10 text-[#1B6B50]">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h3 id="convert-modal-title" className="text-base font-bold text-[#123C32]">
                  Convert to Purit Customer
                </h3>
                <p className="text-xs text-[#78847D] mt-0.5">
                  Register this restaurant directly on the main Purit website (Purit ERP) as an official active customer.
                </p>
              </div>
            </div>

            {/* Restaurant Info Summary */}
            <div className="bg-[#F7F5EF] border border-[#E2E9E3] rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-[#78847D] uppercase font-bold tracking-wider block">
                    Restaurant
                  </span>
                  <span className="font-bold text-sm text-[#123C32]">{convertTarget.name}</span>
                </div>
                <span className="text-xs font-semibold bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/20 px-2 py-0.5 rounded-full">
                  Verified Referral
                </span>
              </div>
              <div className="pt-2 border-t border-[#E2E9E3] flex items-center justify-between text-xs">
                <span className="text-[#78847D]">Referring Manager:</span>
                <span className="font-medium text-[#123C32]">
                  {convertTarget.managerName} ({convertTarget.managerCode})
                </span>
              </div>
            </div>

            {/* Form */}
            <form onSubmit={handleConfirmConversion} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#123C32] mb-1">
                  Purit ERP Customer ID (Org ID)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={purityCustomerId}
                    onChange={(e) => setPurityCustomerId(e.target.value.toUpperCase())}
                    placeholder="e.g. PUR-BLR-4441"
                    className="w-full px-3.5 py-2.5 text-xs font-mono font-bold bg-[#F7F5EF] border border-[#D5DDD7] rounded-xl focus:outline-none focus:border-[#1B6B50] focus:ring-1 focus:ring-[#1B6B50] text-[#123C32]"
                  />
                  <button
                    type="button"
                    onClick={() => setPurityCustomerId(`PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-[10px] font-semibold text-[#1B6B50] bg-[#1B6B50]/10 hover:bg-[#1B6B50]/20 rounded-lg transition-colors"
                  >
                    Auto Generate
                  </button>
                </div>
                <p className="text-[10px] text-[#78847D] mt-1">
                  This unique ID is synced to the Supabase customer registry (<code className="text-[#1B6B50]">orgId</code>) and mapped for sales tracking.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#123C32] mb-1">
                  Personal Commission Percentage (%)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    required
                    value={convertPersonalPct}
                    onChange={(e) => setConvertPersonalPct(e.target.value)}
                    className="w-full px-3.5 py-2.5 pr-8 text-xs font-bold bg-[#F7F5EF] border border-[#D5DDD7] rounded-xl focus:outline-none focus:border-[#1B6B50] focus:ring-1 focus:ring-[#1B6B50] text-[#123C32]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[#78847D]">%</span>
                </div>
                <p className="text-[10px] text-[#78847D] mt-1">
                  Pre-filled with default ({defaultCommissionRate}%). Applies to this restaurant&apos;s sales and is logged with an effective timestamp.
                </p>
              </div>

              <RestaurantProductRatesEditor
                catalog={productCatalog}
                baseRate={Number(convertPersonalPct) || defaultCommissionRate || 10}
                ratesDraft={convertProductRates}
                onChangeRate={(name, val) => setConvertProductRates(prev => ({ ...prev, [name]: val }))}
                onApplyBaseToAll={() => {
                  const base = Number(convertPersonalPct) || defaultCommissionRate || 10;
                  setConvertProductRates(buildInitialProductRatesDraft(productCatalog, undefined, base));
                }}
                defaultExpanded={false}
                label="Per-Product Commission Rates for Restaurant"
              />

              {/* Benefits Banner */}
              <div className="bg-[#21865A]/5 border border-[#21865A]/20 rounded-xl p-3 text-[11px] text-[#1B6B50] space-y-1">
                <div className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#21865A] shrink-0" />
                  <span>Added as active customer to original Purit ERP database</span>
                </div>
                <div className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#21865A] shrink-0" />
                  <span>Referring manager receives instant confirmation</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setConvertTarget(null)}
                  disabled={isConverting}
                  className="px-4 py-2 border border-[#D5DDD7] text-[#78847D] hover:text-[#123C32] rounded-xl text-xs font-semibold hover:bg-[#F7F5EF] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isConverting || !purityCustomerId.trim()}
                  className="px-5 py-2 bg-gradient-to-r from-[#1B6B50] to-[#0E3B2E] hover:from-[#165640] hover:to-[#0A2B21] text-white rounded-xl text-xs font-bold shadow-sm flex items-center gap-2 transition-all disabled:opacity-50"
                >
                  {isConverting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Converting to Purit...</span>
                    </>
                  ) : (
                    <>
                      <Building2 className="w-4 h-4" />
                      <span>Confirm & Convert</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Approve & Set Personal Commission Percentage */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl relative space-y-4 animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            <button
              type="button"
              onClick={() => !processingId && setApproveTarget(null)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-[#78847D] hover:text-[#123C32] hover:bg-[#F7F5EF] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div>
              <h3 className="text-base font-bold text-[#123C32]">Approve Restaurant</h3>
              <p className="text-xs text-[#78847D] mt-0.5">
                Set the active Personal Commission Percentage for <strong className="text-[#123C32]">{approveTarget.name}</strong> before approving.
              </p>
            </div>

            <form onSubmit={handleConfirmApproveWithRate} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#123C32] mb-1">
                  Personal Commission Percentage (%)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    required
                    value={approvePersonalPct}
                    onChange={(e) => setApprovePersonalPct(e.target.value)}
                    className="w-full px-3.5 py-2.5 pr-8 text-xs font-bold bg-[#F7F5EF] border border-[#D5DDD7] rounded-xl focus:outline-none focus:border-[#1B6B50] focus:ring-1 focus:ring-[#1B6B50] text-[#123C32]"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[#78847D]">%</span>
                </div>
                <p className="text-[10px] text-[#78847D] mt-1">
                  Default rate: {defaultCommissionRate}%. Future edits only affect new sales from that timestamp onward.
                </p>
              </div>

              <RestaurantProductRatesEditor
                catalog={productCatalog}
                baseRate={Number(approvePersonalPct) || defaultCommissionRate || 10}
                ratesDraft={approveProductRates}
                onChangeRate={(name, val) => setApproveProductRates(prev => ({ ...prev, [name]: val }))}
                onApplyBaseToAll={() => {
                  const base = Number(approvePersonalPct) || defaultCommissionRate || 10;
                  setApproveProductRates(buildInitialProductRatesDraft(productCatalog, undefined, base));
                }}
                defaultExpanded={false}
                label="Per-Product Commission Rates for Restaurant"
              />

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E9E3]">
                <button
                  type="button"
                  onClick={() => setApproveTarget(null)}
                  disabled={Boolean(processingId)}
                  className="px-4 py-2 border border-[#D5DDD7] text-[#78847D] hover:text-[#123C32] rounded-xl text-xs font-semibold hover:bg-[#F7F5EF] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(processingId)}
                  className="px-5 py-2 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-xl text-xs font-bold shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{processingId ? 'Approving...' : 'Confirm Approval'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

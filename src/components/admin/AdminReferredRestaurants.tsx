import React, { useMemo, useState } from 'react';
import { useApp, resolveRestaurantProductPercent } from '../../context/AppContext';
import {
  Store,
  Search,
  CheckCircle2,
  MapPin,
  X,
  AlertTriangle,
  Menu,
  Percent,
  Edit3,
  Plus,
  History,
  Sparkles
} from 'lucide-react';
import { Badge } from '../common/Badge';
import { RestaurantReferral, RestaurantRateHistoryEntry } from '../../types';
import {
  RestaurantProductRatesEditor,
  buildRestaurantProductCatalog,
  buildInitialProductRatesDraft,
  parseProductRatesDraft,
} from '../shared/RestaurantProductRatesEditor';

interface AdminReferredRestaurantsProps {
  onToggleSidebar?: () => void;
}

export const AdminReferredRestaurants: React.FC<AdminReferredRestaurantsProps> = ({ onToggleSidebar }) => {
  const {
    restaurants,
    allManagers,
    salesTransactions,
    defaultCommissionRate,
    erpProducts,
    productCommissions,
    approveRestaurant,
    addRestaurantAsAdmin,
    updateRestaurantPersonalPercentage,
    fetchRestaurantRateHistory,
    rejectRestaurant,
  } = useApp();

  const productCatalog = useMemo(
    () => buildRestaurantProductCatalog(erpProducts, productCommissions),
    [erpProducts, productCommissions]
  );

  const [search, setSearch] = useState('');
  const [tabFilter, setTabFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Mapping + Personal Percentage approval modal state
  const [mappingTarget, setMappingTarget] = useState<RestaurantReferral | null>(null);
  const [purityCustomerId, setPurityCustomerId] = useState('');
  const [approvalPersonalPct, setApprovalPersonalPct] = useState(String(defaultCommissionRate ?? 10));
  const [approvalProductRates, setApprovalProductRates] = useState<Record<string, string>>({});
  const [isApproving, setIsApproving] = useState(false);

  // Edit Personal Percentage modal state
  const [editRateTarget, setEditRateTarget] = useState<RestaurantReferral | null>(null);
  const [editPersonalPct, setEditPersonalPct] = useState('');
  const [editProductRates, setEditProductRates] = useState<Record<string, string>>({});
  const [editRateNote, setEditRateNote] = useState('');
  const [isSavingRate, setIsSavingRate] = useState(false);

  // Admin Restaurant Details + Rate History modal state
  const [detailTarget, setDetailTarget] = useState<RestaurantReferral | null>(null);
  const [detailHistory, setDetailHistory] = useState<RestaurantRateHistoryEntry[]>([]);

  // Admin Direct Add Restaurant modal state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newRestName, setNewRestName] = useState('');
  const [newRestContact, setNewRestContact] = useState('');
  const [newRestPhone, setNewRestPhone] = useState('');
  const [newRestCity, setNewRestCity] = useState('Kochi');
  const [newRestManagerId, setNewRestManagerId] = useState('');
  const [newRestPurityId, setNewRestPurityId] = useState('');
  const [newRestPersonalPct, setNewRestPersonalPct] = useState(String(defaultCommissionRate ?? 10));
  const [newRestProductRates, setNewRestProductRates] = useState<Record<string, string>>({});
  const [isAddingRest, setIsAddingRest] = useState(false);

  // Rejection modal state
  const [rejectTarget, setRejectTarget] = useState<RestaurantReferral | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const showNotice = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 5000);
  };

  const getReferringManagerDisplay = (rest: RestaurantReferral) => {
    const mgr = allManagers.find(m => m.id === rest.managerId);
    return {
      name: mgr?.name || rest.managerName || 'Manager',
      code: mgr?.referralCode || rest.managerReferralCode || '—',
    };
  };

  const getActiveRateDisplay = (rest: RestaurantReferral) => {
    if (rest.personalPercentage !== null && rest.personalPercentage !== undefined) {
      return {
        label: `${rest.personalPercentage}% Personal`,
        isPersonal: true,
        value: rest.personalPercentage,
      };
    }
    const mgrRate = allManagers.find(m => m.id === rest.managerId)?.commissionRate;
    const fallback = mgrRate ?? defaultCommissionRate ?? 10;
    return {
      label: `Default (${fallback}%)`,
      isPersonal: false,
      value: fallback,
    };
  };

  const filtered = restaurants
    .filter(r => {
      const refMgr = getReferringManagerDisplay(r);
      const matchesSearch =
        r.restaurantName.toLowerCase().includes(search.toLowerCase()) ||
        refMgr.name.toLowerCase().includes(search.toLowerCase()) ||
        refMgr.code.toLowerCase().includes(search.toLowerCase()) ||
        r.city.toLowerCase().includes(search.toLowerCase()) ||
        (r.mappedPurityId && r.mappedPurityId.toLowerCase().includes(search.toLowerCase()));
      const matchesTab =
        tabFilter === 'all' ||
        (tabFilter === 'pending' && r.status === 'pending') ||
        (tabFilter === 'approved' && (r.status === 'active' || r.status === 'inactive' || r.status === 'deactivated')) ||
        (tabFilter === 'rejected' && r.status === 'rejected');
      return matchesSearch && matchesTab;
    })
    .sort((a, b) => {
      const timeA = parseInt(a.id?.match(/(?:cust|req)_(\d+)_/)?.[1] || '0', 10) || Date.parse(a.submissionDate || '') || 0;
      const timeB = parseInt(b.id?.match(/(?:cust|req)_(\d+)_/)?.[1] || '0', 10) || Date.parse(b.submissionDate || '') || 0;
      return timeB - timeA;
    });

  const openApproveModal = (rest: RestaurantReferral) => {
    setMappingTarget(rest);
    setPurityCustomerId(rest.mappedPurityId || rest.existingPurityCustomerId || `PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`);
    const defaultPct =
      rest.personalPercentage !== null && rest.personalPercentage !== undefined
        ? rest.personalPercentage
        : (defaultCommissionRate ?? 10);
    setApprovalPersonalPct(String(defaultPct));
    setApprovalProductRates(
      buildInitialProductRatesDraft(productCatalog, rest.productPercentages, defaultPct)
    );
  };

  const handleApproveAndMap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mappingTarget || isApproving) return;
    const parsedPct = approvalPersonalPct.trim() === '' ? null : Number(approvalPersonalPct);
    const validPct = parsedPct !== null && Number.isFinite(parsedPct)
      ? Math.max(0, Math.min(100, parsedPct))
      : (defaultCommissionRate ?? 10);
    const productPcts = parseProductRatesDraft(approvalProductRates, productCatalog, validPct);

    setIsApproving(true);
    const res = await approveRestaurant(
      mappingTarget.id,
      purityCustomerId || mappingTarget.existingPurityCustomerId || 'PUR-MAN-1092',
      validPct,
      productPcts
    );
    setIsApproving(false);
    setMappingTarget(null);
    setPurityCustomerId('');
    showNotice(res.success ? 'success' : 'error', res.message);
  };

  const openEditPercentageModal = (rest: RestaurantReferral) => {
    setEditRateTarget(rest);
    const currentPct =
      rest.personalPercentage !== null && rest.personalPercentage !== undefined
        ? rest.personalPercentage
        : (defaultCommissionRate ?? 10);
    setEditPersonalPct(String(currentPct));
    setEditProductRates(
      buildInitialProductRatesDraft(productCatalog, rest.productPercentages, currentPct)
    );
    setEditRateNote('');
  };

  const handleSavePersonalPercentage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRateTarget || isSavingRate) return;
    const parsedPct = editPersonalPct.trim() === '' ? null : Number(editPersonalPct);
    const validPct = parsedPct !== null && Number.isFinite(parsedPct)
      ? Math.max(0, Math.min(100, parsedPct))
      : null;
    const productPcts = parseProductRatesDraft(
      editProductRates,
      productCatalog,
      validPct ?? (defaultCommissionRate ?? 10)
    );

    setIsSavingRate(true);
    const res = await updateRestaurantPersonalPercentage(
      editRateTarget.id,
      validPct,
      editRateNote.trim() || undefined,
      productPcts
    );
    setIsSavingRate(false);

    if (detailTarget?.id === editRateTarget.id) {
      setDetailTarget(prev =>
        prev ? { ...prev, personalPercentage: validPct, productPercentages: productPcts } : prev
      );
      const updatedHist = await fetchRestaurantRateHistory(editRateTarget.id);
      setDetailHistory(updatedHist);
    }

    setEditRateTarget(null);
    showNotice(res.success ? 'success' : 'error', res.message);
  };

  const openDetailModal = async (rest: RestaurantReferral) => {
    setDetailTarget(rest);
    const hist = await fetchRestaurantRateHistory(rest.id);
    setDetailHistory(hist);
  };

  const openAdminAddModal = () => {
    setNewRestName('');
    setNewRestContact('');
    setNewRestPhone('');
    setNewRestCity('Kochi');
    setNewRestManagerId(allManagers[0]?.id || '');
    setNewRestPurityId(`PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`);
    const basePct = defaultCommissionRate ?? 10;
    setNewRestPersonalPct(String(basePct));
    setNewRestProductRates(buildInitialProductRatesDraft(productCatalog, undefined, basePct));
    setIsAddModalOpen(true);
  };

  const handleAdminAddRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAddingRest || !newRestName.trim()) return;
    const parsedPct = newRestPersonalPct.trim() === '' ? null : Number(newRestPersonalPct);
    const validPct = parsedPct !== null && Number.isFinite(parsedPct)
      ? Math.max(0, Math.min(100, parsedPct))
      : (defaultCommissionRate ?? 10);
    const productPcts = parseProductRatesDraft(newRestProductRates, productCatalog, validPct);

    setIsAddingRest(true);
    const res = await addRestaurantAsAdmin({
      restaurantName: newRestName.trim(),
      contactPerson: newRestContact.trim() || newRestName.trim(),
      ownerName: newRestContact.trim() || newRestName.trim(),
      mobile: newRestPhone.trim(),
      city: newRestCity.trim() || 'Kochi',
      managerId: newRestManagerId,
      mappedPurityId: newRestPurityId.trim(),
      personalPercentage: validPct,
      productPercentages: productPcts,
    });
    setIsAddingRest(false);
    setIsAddModalOpen(false);
    showNotice(res.success ? 'success' : 'error', res.message);
  };

  const handleReject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;

    rejectRestaurant(rejectTarget.id, rejectionReason || 'Duplicate or non-qualifying business.');
    setRejectTarget(null);
    setRejectionReason('');
  };

  const detailSales = detailTarget
    ? salesTransactions.filter(
        tx =>
          tx.restaurantId === detailTarget.id ||
          (detailTarget.customerId && tx.restaurantId === detailTarget.customerId) ||
          (detailTarget.mappedPurityId && tx.restaurantId === detailTarget.mappedPurityId)
      )
    : [];

  return (
    <div className="space-y-6">

      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onToggleSidebar && (
            <button
              onClick={onToggleSidebar}
              className="hidden md:inline-flex lg:hidden p-2 text-[#78847D] hover:text-[#123C32] bg-[#FFFFFF] border border-[#E2E9E3] rounded-xl hover:bg-[#F7F5EF] transition-colors shadow-xs shrink-0 cursor-pointer"
              aria-label="Toggle navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <div>
            <h1 className="text-xl font-bold text-[#123C32] flex items-center gap-2">
              <Store className="w-6 h-6 text-[#1B6B50]" />
              <span>Referred Restaurants</span>
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={openAdminAddModal}
          className="btn-primary text-xs flex items-center gap-1.5 px-3.5 py-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Restaurant</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-[#21865A]/10 border-[#21865A]/30 text-[#21865A]'
              : 'bg-[#D9534F]/10 border-[#D9534F]/30 text-[#D9534F]'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.message}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="p-0.5 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search (Left - Longer/Flex) & Tabs (Right) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[#FFFFFF] border border-[#E2E9E3] rounded-xl p-3 shadow-xs">
        <div className="relative flex-1 min-w-0 max-w-2xl">
          <Search className="w-4 h-4 text-[#78847D] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search restaurant or manager..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-[#E2E9E3] focus:outline-none focus:border-[#123C32] bg-[#F7F5EF]/40"
          />
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1 bg-[#F7F5EF] p-1 rounded-lg border border-[#E2E9E3] text-xs w-full sm:w-auto">
          {[
            { id: 'all', label: `All (${restaurants.length})` },
            { id: 'pending', label: `Pending Approvals (${restaurants.filter(r => r.status === 'pending').length})` },
            { id: 'approved', label: 'Approved & Mapped' },
            { id: 'rejected', label: 'Rejected' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setTabFilter(tab.id as any)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-md font-medium transition-colors text-center truncate ${
                tabFilter === tab.id
                  ? 'bg-[#123C32] text-white shadow-xs font-semibold'
                  : 'text-[#78847D] hover:text-[#123C32]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Verification Notice Banner if pending items exist */}
      {restaurants.filter(r => r.status === 'pending').length > 0 && tabFilter !== 'pending' && (
        <div className="bg-[#D99A32]/10 border border-[#D99A32]/30 rounded-xl p-3 flex items-center justify-between text-xs text-[#123C32]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D99A32] shrink-0" />
            <span>
              <strong>{restaurants.filter(r => r.status === 'pending').length} restaurant leads</strong> require admin verification & mapping to official Purity IDs.
            </span>
          </div>
          <button
            onClick={() => setTabFilter('pending')}
            className="text-[11px] font-bold text-[#1B6B50] hover:underline shrink-0"
          >
            Review Pending →
          </button>
        </div>
      )}

      {/* Table / Mobile Cards */}
      <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl shadow-subtle overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-[#E2E9E3]">
          {filtered.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#78847D]">
              No restaurants found matching your criteria.
            </div>
          ) : (
            filtered.map(rest => {
              const refMgr = getReferringManagerDisplay(rest);
              const rateInfo = getActiveRateDisplay(rest);
              return (
                <div
                  key={rest.id}
                  onClick={() => openDetailModal(rest)}
                  className="p-3.5 space-y-2.5 text-xs min-w-0 hover:bg-[#F7F5EF]/60 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-[#123C32] break-words">{rest.restaurantName}</div>
                      <div className="text-[11px] text-[#78847D] flex items-start gap-1 mt-0.5 break-words">
                        <MapPin className="w-3 h-3 text-[#1B6B50] shrink-0 mt-0.5" />
                        <span className="break-words">{rest.address ? `${rest.address}, ${rest.city}` : (rest.city || rest.mobile || '—')}</span>
                      </div>
                      <div className="text-[10px] text-[#78847D] mt-0.5 break-words">
                        {rest.contactPerson} ({rest.mobile}) • {rest.submissionDate}
                      </div>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <Badge status={rest.status} size="sm" />
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          rateInfo.isPersonal
                            ? 'bg-[#D5AE62]/20 text-[#123C32] border-[#D5AE62]/50'
                            : 'bg-[#F7F5EF] text-[#78847D] border-[#E2E9E3]'
                        }`}
                      >
                        {rateInfo.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E9E3]/60">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#123C32] mr-1.5">{refMgr.name}</span>
                      <span className="text-[10px] font-mono text-[#1B6B50] font-semibold bg-[#1B6B50]/10 px-1.5 py-0.5 rounded">
                        Code: {refMgr.code}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-[#123C32]">₹{(rest.totalSales || 0).toLocaleString('en-IN')}</span>
                      {rest.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openApproveModal(rest);
                          }}
                          className="px-2.5 py-1 bg-[#21865A] text-white rounded-lg text-[10px] font-bold"
                        >
                          Approve
                        </button>
                      ) : rest.status !== 'rejected' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditPercentageModal(rest);
                          }}
                          className="px-2.5 py-1 bg-[#123C32]/10 text-[#123C32] hover:bg-[#123C32]/20 rounded-lg text-[10px] font-bold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit %
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {rest.status === 'rejected' && rest.rejectionReason && (
                    <div className="text-[10px] text-[#D9534F] break-words">
                      {rest.rejectionReason}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-[#123C32]/5 border-b border-[#E2E9E3] text-[#78847D] text-[11px] font-semibold uppercase">
                <th className="py-3 px-4">Restaurant Details</th>
                <th className="py-3 px-4">Referring Manager</th>
                <th className="py-3 px-4">Lifetime Sales</th>
                <th className="py-3 px-4 text-center">Commission %</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E9E3]">
              {filtered.map(rest => {
                const refMgr = getReferringManagerDisplay(rest);
                const rateInfo = getActiveRateDisplay(rest);
                return (
                  <tr
                    key={rest.id}
                    onClick={() => openDetailModal(rest)}
                    className="hover:bg-[#F7F5EF] transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#123C32]">{rest.restaurantName}</div>
                      <div className="text-[11px] text-[#78847D] flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3 h-3 text-[#1B6B50] shrink-0" />
                        <span>{rest.address ? `${rest.address}, ${rest.city}` : (rest.city || rest.mobile || '—')}</span>
                      </div>
                      <div className="text-[10px] text-[#78847D] mt-0.5">
                        Contact: {rest.contactPerson} ({rest.mobile}) • Submitted {rest.submissionDate}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <span className="font-semibold text-[#123C32] block">{refMgr.name}</span>
                      <span className="text-[10px] font-mono text-[#1B6B50] font-semibold bg-[#1B6B50]/10 px-1.5 py-0.5 rounded">
                        Code: {refMgr.code}
                      </span>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-bold text-[#123C32]">₹{(rest.totalSales || 0).toLocaleString('en-IN')}</div>
                      <div className="text-[10px] text-[#21865A] font-semibold">
                        Rewards: ₹{(rest.totalRewardsGenerated || 0).toLocaleString('en-IN')}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-center">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                          rateInfo.isPersonal
                            ? 'bg-[#D5AE62]/20 text-[#123C32] border-[#D5AE62]/50'
                            : 'bg-[#F7F5EF] text-[#78847D] border-[#E2E9E3]'
                        }`}
                      >
                        <Percent className="w-3 h-3" /> {rateInfo.label}
                      </span>
                    </td>

                    <td className="py-3 px-4">
                      <Badge status={rest.status} size="sm" />
                      {rest.status === 'rejected' && rest.rejectionReason && (
                        <span className="text-[10px] text-[#D9534F] block mt-0.5 truncate max-w-xs">
                          {rest.rejectionReason}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-center">
                      {rest.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openApproveModal(rest);
                          }}
                          className="px-2.5 py-1.5 bg-[#21865A] hover:bg-[#1B6B50] text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Set %
                        </button>
                      ) : rest.status !== 'rejected' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditPercentageModal(rest);
                          }}
                          className="px-2.5 py-1.5 bg-[#123C32]/10 hover:bg-[#123C32]/20 text-[#123C32] rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit Percentage
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#78847D]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* APPROVAL & PURITY MAPPING MODAL (with Personal & Per-Product Commission Percentages) */}
      {mappingTarget && (
        <div className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-elevated relative">
            <button
              onClick={() => setMappingTarget(null)}
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="text-base font-bold text-[#123C32] mb-1">
              Approve &amp; Map to Purity Core
            </h3>
            <p className="text-xs text-[#78847D] mb-4">
              Connecting <span className="font-bold text-[#123C32]">{mappingTarget.restaurantName}</span> with official Purity Customer Account.
            </p>

            <form onSubmit={handleApproveAndMap} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Purity Customer ID / External Key:
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. PUR-BLR-0492"
                  value={purityCustomerId}
                  onChange={e => setPurityCustomerId(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none uppercase font-mono"
                />
                <span className="text-[10px] text-[#78847D] mt-1 block">
                  Once mapped, incoming orders for this Customer ID will attribute rewards to {mappingTarget.managerName}.
                </span>
              </div>

              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Personal Base Commission Percentage (%):
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    required
                    value={approvalPersonalPct}
                    onChange={e => setApprovalPersonalPct(e.target.value)}
                    className="w-full px-3 py-2 pr-8 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 font-bold text-[#78847D]">%</span>
                </div>
                <span className="text-[10px] text-[#78847D] mt-1 block">
                  Pre-filled with default ({defaultCommissionRate}%). Saved with an effective timestamp for this restaurant.
                </span>
              </div>

              <RestaurantProductRatesEditor
                catalog={productCatalog}
                baseRate={Number(approvalPersonalPct) || defaultCommissionRate || 10}
                ratesDraft={approvalProductRates}
                onChangeRate={(name, val) => setApprovalProductRates(prev => ({ ...prev, [name]: val }))}
                onApplyBaseToAll={() => {
                  const base = Number(approvalPersonalPct) || defaultCommissionRate || 10;
                  setApprovalProductRates(buildInitialProductRatesDraft(productCatalog, undefined, base));
                }}
                defaultExpanded={true}
                label="Per-Product Commission Rates for Restaurant"
              />

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E9E3]">
                <button
                  type="button"
                  onClick={() => setMappingTarget(null)}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isApproving}
                  className="btn-primary text-xs"
                >
                  {isApproving ? 'Approving...' : 'Confirm Approval & Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT PERSONAL & PRODUCT PERCENTAGES MODAL (Future Sales Only) */}
      {editRateTarget && (
        <div className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-elevated relative">
            <button
              onClick={() => setEditRateTarget(null)}
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="text-base font-bold text-[#123C32] mb-1">
              Edit Restaurant Commission Rates
            </h3>
            <p className="text-xs text-[#78847D] mb-4">
              Update base &amp; per-product percentages for <strong className="text-[#123C32]">{editRateTarget.restaurantName}</strong>.
            </p>

            <form onSubmit={handleSavePersonalPercentage} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Personal Base Commission Percentage (%):
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    required
                    value={editPersonalPct}
                    onChange={e => setEditPersonalPct(e.target.value)}
                    className="w-full px-3 py-2 pr-8 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 font-bold text-[#78847D]">%</span>
                </div>
              </div>

              <RestaurantProductRatesEditor
                catalog={productCatalog}
                baseRate={Number(editPersonalPct) || defaultCommissionRate || 10}
                ratesDraft={editProductRates}
                onChangeRate={(name, val) => setEditProductRates(prev => ({ ...prev, [name]: val }))}
                onApplyBaseToAll={() => {
                  const base = Number(editPersonalPct) || defaultCommissionRate || 10;
                  setEditProductRates(buildInitialProductRatesDraft(productCatalog, undefined, base));
                }}
                defaultExpanded={true}
                label="Per-Product Commission Rates (Future Sales)"
              />

              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Reason / Audit Note (Optional):
                </label>
                <input
                  type="text"
                  placeholder="e.g. Negotiated tier increase for future orders"
                  value={editRateNote}
                  onChange={e => setEditRateNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                />
              </div>

              <div className="p-3 rounded-xl bg-[#D5AE62]/15 border border-[#D5AE62]/40 text-[11px] text-[#123C32] leading-relaxed">
                <strong>Immutable Historical Rates:</strong> Updating this percentage applies to <strong>future sales only</strong> from now onward. All previous sales and earned rewards stay locked at their original rate.
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E9E3]">
                <button
                  type="button"
                  onClick={() => setEditRateTarget(null)}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingRate}
                  className="btn-primary text-xs"
                >
                  {isSavingRate ? 'Saving...' : 'Save Future Rate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADMIN DIRECT ADD RESTAURANT MODAL */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-elevated relative">
            <button
              onClick={() => setIsAddModalOpen(false)}
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="text-base font-bold text-[#123C32] mb-1">
              Add Restaurant (Admin Direct)
            </h3>
            <p className="text-xs text-[#78847D] mb-4">
              Onboard an approved Purit Customer directly with its Personal Commission Percentage.
            </p>

            <form onSubmit={handleAdminAddRestaurant} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-[#202B27] block mb-1">Restaurant Name *</label>
                <input
                  type="text"
                  required
                  value={newRestName}
                  onChange={e => setNewRestName(e.target.value)}
                  placeholder="e.g. Spice Garden Kitchen"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[#202B27] block mb-1">Contact Person</label>
                  <input
                    type="text"
                    value={newRestContact}
                    onChange={e => setNewRestContact(e.target.value)}
                    placeholder="Owner / Manager"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#202B27] block mb-1">Phone</label>
                  <input
                    type="tel"
                    value={newRestPhone}
                    onChange={e => setNewRestPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[#202B27] block mb-1">City</label>
                  <input
                    type="text"
                    value={newRestCity}
                    onChange={e => setNewRestCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#202B27] block mb-1">Purity Customer ID</label>
                  <input
                    type="text"
                    required
                    value={newRestPurityId}
                    onChange={e => setNewRestPurityId(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-mono uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#202B27] block mb-1">Referring Manager</label>
                <select
                  value={newRestManagerId}
                  onChange={e => setNewRestManagerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none bg-white"
                >
                  {allManagers.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.referralCode})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Personal Base Commission Percentage (%) *
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    required
                    value={newRestPersonalPct}
                    onChange={e => setNewRestPersonalPct(e.target.value)}
                    className="w-full px-3 py-2 pr-8 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 font-bold text-[#78847D]">%</span>
                </div>
              </div>

              <RestaurantProductRatesEditor
                catalog={productCatalog}
                baseRate={Number(newRestPersonalPct) || defaultCommissionRate || 10}
                ratesDraft={newRestProductRates}
                onChangeRate={(name, val) => setNewRestProductRates(prev => ({ ...prev, [name]: val }))}
                onApplyBaseToAll={() => {
                  const base = Number(newRestPersonalPct) || defaultCommissionRate || 10;
                  setNewRestProductRates(buildInitialProductRatesDraft(productCatalog, undefined, base));
                }}
                defaultExpanded={false}
                label="Per-Product Commission Rates"
              />

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E9E3]">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAddingRest}
                  className="btn-primary text-xs"
                >
                  {isAddingRest ? 'Adding...' : 'Add & Approve Restaurant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADMIN RESTAURANT DETAILS & RATE HISTORY MODAL */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-xl w-full max-h-[88vh] flex flex-col shadow-elevated relative overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E9E3] flex items-center justify-between bg-white">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold text-[#123C32]">{detailTarget.restaurantName}</h3>
                <Badge status={detailTarget.status} size="sm" />
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 bg-gradient-to-br from-[#123C32] to-[#1B6B50] text-white p-4 rounded-xl border border-[#D5AE62]/60 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] uppercase font-bold tracking-wider text-[#D5AE62] inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> Earned Rewards
                    </span>
                    <div className="text-2xl font-black mt-1">
                      ₹{(detailTarget.totalRewardsGenerated || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-white/75 block">Active Rate</span>
                    <span className="text-sm font-black text-[#D5AE62]">
                      {getActiveRateDisplay(detailTarget).label}
                    </span>
                  </div>
                </div>

                <div className="bg-[#F7F5EF] p-4 rounded-xl border border-[#E2E9E3] flex flex-col justify-center">
                  <span className="text-[10px] text-[#78847D] uppercase font-bold tracking-wider">Total Sales</span>
                  <div className="text-lg font-black text-[#123C32] mt-1">
                    ₹{(detailTarget.totalSales || 0).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              {detailTarget.status !== 'rejected' && detailTarget.status !== 'pending' && (
                <div className="p-3.5 rounded-xl bg-[#F7F5EF] border border-[#E2E9E3] flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-[#123C32]">Personal &amp; Product Commission Rates</div>
                    <div className="text-[11px] text-[#78847D]">
                      Editing applies only to future sales; past {detailSales.length} order(s) keep their original rate.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditPercentageModal(detailTarget)}
                    className="btn-primary text-xs px-3.5 py-2 shrink-0 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit Rates
                  </button>
                </div>
              )}

              <div>
                <h4 className="text-xs font-bold text-[#123C32] mb-2 flex items-center gap-1.5">
                  <Percent className="w-3.5 h-3.5 text-[#1B6B50]" />
                  <span>Assigned Per-Product Commission Rates ({productCatalog.length})</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-2 rounded-xl border border-[#E2E9E3] bg-[#FAF8F4]">
                  {productCatalog.map(prod => {
                    const effectivePct = resolveRestaurantProductPercent(
                      detailTarget,
                      prod.productId,
                      prod.productName,
                      defaultCommissionRate ?? 10
                    );
                    return (
                      <div
                        key={prod.productName}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-[#EDEAE0] text-[11px]"
                      >
                        <span className="font-medium text-[#123C32] truncate pr-2">{prod.productName}</span>
                        <span className="font-bold text-[#1B6B50] shrink-0">{effectivePct}%</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-[#123C32] mb-2 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#1B6B50]" />
                  <span>Rate Audit History</span>
                </h4>
                {detailHistory.length === 0 ? (
                  <div className="p-3 rounded-xl bg-[#F7F5EF]/60 border border-[#E2E9E3] text-[11px] text-[#78847D]">
                    No rate change log recorded yet for this restaurant.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {detailHistory.map(h => (
                      <div
                        key={h.id}
                        className="p-2.5 rounded-xl border border-[#E2E9E3] bg-white flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div>
                          <span className="font-bold text-[#123C32]">
                            {h.previousPercentage !== null ? `${h.previousPercentage}%` : 'Default'} →{' '}
                            {h.newPercentage !== null ? `${h.newPercentage}%` : 'Default'}
                          </span>
                          {h.note && <span className="text-[#78847D] block text-[10px]">{h.note}</span>}
                        </div>
                        <span className="text-[10px] font-mono text-[#78847D] shrink-0">
                          {new Date(h.effectiveFrom).toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 bg-[#F7F5EF] border-t border-[#E2E9E3] flex justify-end">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="btn-secondary text-xs px-4 py-2"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REJECTION MODAL */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-md w-full p-6 shadow-elevated relative">
            <button
              onClick={() => setRejectTarget(null)}
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="text-base font-bold text-[#D9534F] mb-1">
              Decline Restaurant Referral
            </h3>
            <p className="text-xs text-[#78847D] mb-4">
              State the reason for rejecting <span className="font-bold text-[#123C32]">{rejectTarget.restaurantName}</span>.
            </p>

            <form onSubmit={handleReject} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-[#202B27] block mb-1">
                  Rejection Reason:
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="e.g. Duplicate registration detected; direct corporate account already established."
                  value={rejectionReason}
                  onChange={e => setRejectionReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E2E9E3]">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bg-[#D9534F] text-white font-semibold px-4 py-2 rounded-lg hover:bg-[#c94541] transition-colors"
                >
                  Decline Lead
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

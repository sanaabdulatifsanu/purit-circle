import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Settings,
  Lock,
  Percent,
  Sparkles,
  Check,
  Eye,
  EyeOff,
  ShieldAlert,
  X,
  Package,
  Search,
  RefreshCw,
  Plus,
  Save,
  LogOut
} from 'lucide-react';
import { ProductCommission } from '../../types';

type CommissionApplyMode = 'preserve' | 'overwrite';
type ReferralApplyMode = 'upcoming' | 'all';

export const AdminSettings: React.FC = () => {
  const {
    adminPasscode,
    updateAdminPasscode,
    defaultCommissionRate,
    minRedemptionThreshold,
    updateGlobalCommissionSettings,
    directReferralBonus,
    directReferralThreshold,
    updateDirectReferralSettings,
    allManagers,
    erpProducts,
    refreshProductCommissions,
    saveProductCommission,
    addCustomProductCommission,
    logout
  } = useApp();

  // 1. Admin Access Passcode
  const [passcodeInput, setPasscodeInput] = useState(adminPasscode);
  const [showPasscode, setShowPasscode] = useState(true);
  const [passcodeSaved, setPasscodeSaved] = useState(false);

  // 2. Global Default Commission Rate & Optional Minimum Redemption Threshold
  const [rateInput, setRateInput] = useState(String(defaultCommissionRate));
  const [minRedemptionInput, setMinRedemptionInput] = useState(
    minRedemptionThreshold !== null ? String(minRedemptionThreshold) : ''
  );
  const [commissionSavedLabel, setCommissionSavedLabel] = useState<string | null>(null);

  // 3. Direct Manager Referral Bonus
  const [referralBonusInput, setReferralBonusInput] = useState(String(directReferralBonus));
  const [referralThresholdInput, setReferralThresholdInput] = useState(String(directReferralThreshold));
  const [referralSavedLabel, setReferralSavedLabel] = useState<string | null>(null);

  useEffect(() => {
    setReferralBonusInput(String(directReferralBonus));
  }, [directReferralBonus]);

  useEffect(() => {
    setReferralThresholdInput(String(directReferralThreshold));
  }, [directReferralThreshold]);

  // 4. Product-Wise Commission Percentages
  const [productSearch, setProductSearch] = useState('');
  const [productFilter, setProductFilter] = useState<'all' | 'configured' | 'default'>('all');
  const [editedRates, setEditedRates] = useState<Record<string, string>>({});
  const [savingProductKey, setSavingProductKey] = useState<string | null>(null);
  const [savedProductKey, setSavedProductKey] = useState<string | null>(null);
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [productToast, setProductToast] = useState<{ type: 'success' | 'info'; text: string } | null>(null);
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [newProductName, setNewProductName] = useState('');
  const [newProductCategory, setNewProductCategory] = useState('Hygiene Supplies');
  const [newProductSku, setNewProductSku] = useState('');
  const [newProductRate, setNewProductRate] = useState(String(defaultCommissionRate));

  useEffect(() => {
    setEditedRates(prev => {
      const next: Record<string, string> = {};
      erpProducts.forEach(p => {
        const key = p.productId || p.id || p.productName;
        next[key] = prev[key] !== undefined && prev[key] !== '' ? prev[key] : String(p.commissionPercent);
      });
      return next;
    });
  }, [erpProducts]);

  const showProductToastMsg = (text: string, type: 'success' | 'info' = 'success') => {
    setProductToast({ type, text });
    setTimeout(() => {
      setProductToast(current => (current?.text === text ? null : current));
    }, 3500);
  };

  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    return erpProducts.filter(p => {
      if (productFilter === 'configured' && !p.isConfigured) return false;
      if (productFilter === 'default' && p.isConfigured) return false;
      if (!query) return true;
      return (
        p.productName.toLowerCase().includes(query) ||
        (p.category || '').toLowerCase().includes(query) ||
        (p.sku || '').toLowerCase().includes(query)
      );
    });
  }, [erpProducts, productSearch, productFilter]);

  const handleSyncCatalog = async () => {
    setIsSyncingCatalog(true);
    try {
      const updated = await refreshProductCommissions();
      showProductToastMsg(`Synced ${updated.length} product(s) from Purit ERP.`, 'info');
    } finally {
      setIsSyncingCatalog(false);
    }
  };

  const handleSaveProductRate = async (product: ProductCommission) => {
    const key = product.productId || product.id || product.productName;
    const rawVal = editedRates[key] ?? String(product.commissionPercent);
    const parsed = parseFloat(rawVal);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 100) {
      showProductToastMsg('Enter a valid commission between 0% and 100%.', 'info');
      return;
    }

    setSavingProductKey(key);
    try {
      const res = await saveProductCommission(product, parsed, true);
      if (res.success) {
        setSavedProductKey(key);
        showProductToastMsg(res.message, 'success');
        setTimeout(() => {
          setSavedProductKey(current => (current === key ? null : current));
        }, 2500);
      } else {
        showProductToastMsg(res.message, 'info');
      }
    } finally {
      setSavingProductKey(null);
    }
  };

  const handleAddCustomProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newProductName.trim();
    const parsed = parseFloat(newProductRate);
    if (!cleanName || Number.isNaN(parsed) || parsed < 0 || parsed > 100) return;

    setSavingProductKey('__new__');
    try {
      const res = await addCustomProductCommission({
        productName: cleanName,
        category: newProductCategory.trim() || 'Hygiene Supplies',
        sku: newProductSku.trim() || undefined,
        commissionPercent: parsed,
      });
      if (res.success) {
        showProductToastMsg(res.message, 'success');
        setNewProductName('');
        setNewProductSku('');
        setNewProductRate(String(defaultCommissionRate));
        setIsAddProductOpen(false);
      } else {
        showProductToastMsg(res.message, 'info');
      }
    } finally {
      setSavingProductKey(null);
    }
  };

  // Confirmation modal safeguard when changing default commission rate
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [applyMode, setApplyMode] = useState<CommissionApplyMode>('preserve');

  // Confirmation modal safeguard when changing direct manager referral bonus
  const [isReferralModalOpen, setIsReferralModalOpen] = useState(false);
  const [referralApplyMode, setReferralApplyMode] = useState<ReferralApplyMode>('upcoming');

  const customRateManagersCount = allManagers.filter(
    m => m.customCommissionRate !== undefined
  ).length;

  const parsedRate = parseFloat(rateInput);
  const isRateValid = !Number.isNaN(parsedRate) && parsedRate >= 0 && parsedRate <= 100;
  const parsedThreshold =
    minRedemptionInput.trim() === ''
      ? null
      : Math.max(0, parseFloat(minRedemptionInput));

  const parsedBonus = parseFloat(referralBonusInput);
  const parsedReferralThreshold = parseFloat(referralThresholdInput);
  const isReferralValid =
    !Number.isNaN(parsedBonus) &&
    parsedBonus >= 0 &&
    !Number.isNaN(parsedReferralThreshold) &&
    parsedReferralThreshold >= 0;

  const handleReferralSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReferralValid) return;
    setReferralApplyMode('upcoming');
    setIsReferralModalOpen(true);
  };

  const handleConfirmReferralUpdate = () => {
    if (!isReferralValid) return;
    updateDirectReferralSettings(parsedBonus, parsedReferralThreshold);
    setIsReferralModalOpen(false);
    setReferralSavedLabel(
      referralApplyMode === 'all'
        ? 'Applied across active rules'
        : 'Saved (upcoming milestones)'
    );
    setTimeout(() => setReferralSavedLabel(null), 3000);
  };

  const showCommissionSavedToast = (label: string) => {
    setCommissionSavedLabel(label);
    setTimeout(() => setCommissionSavedLabel(null), 3000);
  };

  const handleSavePasscode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    updateAdminPasscode(passcodeInput.trim());
    setPasscodeSaved(true);
    setTimeout(() => setPasscodeSaved(false), 2500);
  };

  const handleCommissionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRateValid) return;

    // Safeguard: prompt before committing whenever the default rate itself changes
    if (parsedRate !== defaultCommissionRate) {
      setApplyMode('preserve');
      setIsConfirmModalOpen(true);
      return;
    }

    updateGlobalCommissionSettings(parsedRate, parsedThreshold, false);
    showCommissionSavedToast('Saved');
  };

  const handleConfirmCommissionUpdate = () => {
    if (!isRateValid) return;
    const shouldOverwrite = applyMode === 'overwrite';
    updateGlobalCommissionSettings(parsedRate, parsedThreshold, shouldOverwrite);
    setIsConfirmModalOpen(false);
    showCommissionSavedToast(
      shouldOverwrite ? 'Applied to all managers' : 'Saved (custom rates preserved)'
    );
  };

  return (
    <div className="space-y-6 w-full max-w-5xl overflow-x-hidden">
      {/* Instant Toast Notification */}
      {productToast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-[#123C32] text-white shadow-xl border border-[#D5AE62]/60 text-xs font-semibold"
        >
          <span className="w-6 h-6 rounded-full bg-[#21865A] flex items-center justify-center shrink-0">
            <Check className="w-3.5 h-3.5 text-white" />
          </span>
          <span className="break-words flex-1">{productToast.text}</span>
          <button
            type="button"
            onClick={() => setProductToast(null)}
            aria-label="Dismiss notification"
            className="p-1 text-white/70 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Page Header (heading rendered inline with menu toggle below lg) */}
      <div className="hidden sm:block">
        <h1 className="hidden lg:flex text-xl font-bold text-[#123C32] items-center gap-2">
          <Settings className="w-6 h-6 text-[#1B6B50]" /> System Settings
        </h1>
        <p className="text-xs text-[#78847D] lg:mt-1">
          Manage your admin access passcode, product-wise commission rates, and global fallback defaults.
        </p>
      </div>

      {/* Section 1: Admin Access Passcode */}
      <form onSubmit={handleSavePasscode} className="purity-card p-6 space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#123C32] flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-[#D5AE62]" /> Admin Access Passcode
            </h2>
            <p className="text-xs text-[#78847D] mt-0.5">
              Secret passcode used to unlock the Admin portal.
            </p>
          </div>
          {passcodeSaved && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/25 text-[11px] font-semibold shrink-0">
              <Check className="w-3.5 h-3.5" /> Saved
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1 max-w-sm">
            <label htmlFor="admin-passcode" className="font-semibold text-[#202B27] block mb-1.5">
              Passcode
            </label>
            <div className="relative">
              <input
                id="admin-passcode"
                type={showPasscode ? 'text' : 'password'}
                value={passcodeInput}
                onChange={e => setPasscodeInput(e.target.value)}
                placeholder="Enter admin passcode"
                className="w-full pl-3 pr-9 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-mono font-bold text-[#123C32]"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(prev => !prev)}
                aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#78847D] hover:text-[#123C32] transition-colors"
              >
                {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={!passcodeInput.trim()}
            className="btn-primary text-xs disabled:opacity-50 disabled:cursor-not-allowed sm:self-end"
          >
            Save
          </button>
        </div>
      </form>

      {/* Section 2: Global Default Commission Rate */}
      <form onSubmit={handleCommissionSubmit} className="purity-card p-6 space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#123C32] flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-[#1B6B50]" /> Global Default Commission Rate
            </h2>
            <p className="hidden sm:block text-xs text-[#78847D] mt-0.5">
              Fallback percentage applied automatically to any unconfigured products (when no product-specific commission % is set below).
            </p>
          </div>
          {commissionSavedLabel && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/25 text-[11px] font-semibold shrink-0">
              <Check className="w-3.5 h-3.5" /> {commissionSavedLabel}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="default-commission-rate" className="font-semibold text-[#202B27] block mb-1.5">
              Default Percentage Rate (%)
            </label>
            <div className="relative">
              <input
                id="default-commission-rate"
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={rateInput}
                onChange={e => setRateInput(e.target.value)}
                className="w-full pl-3 pr-8 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
              />
              <Percent className="w-3.5 h-3.5 text-[#78847D] absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label htmlFor="min-redemption-threshold" className="font-semibold text-[#202B27] block mb-1.5">
              Minimum Redemption Threshold (Optional)
            </label>
            <div className="relative">
              <span className="text-[#78847D] font-semibold absolute left-3 top-1/2 -translate-y-1/2">₹</span>
              <input
                id="min-redemption-threshold"
                type="number"
                step="100"
                min="0"
                value={minRedemptionInput}
                onChange={e => setMinRedemptionInput(e.target.value)}
                placeholder="No minimum (optional)"
                className="w-full pl-7 pr-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-semibold text-[#123C32]"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={!isRateValid}
            className="btn-primary text-xs disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Save
          </button>
        </div>
      </form>

      {/* Section 2B: Product-Wise Commission Percentages */}
      <div className="purity-card p-4 sm:p-6 space-y-4 text-xs overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[#123C32] flex items-center gap-1.5">
              <Package className="w-4 h-4 text-[#1B6B50] shrink-0" /> Product-Wise Commission Percentages
            </h2>
            <p className="text-xs text-[#78847D] mt-0.5 break-words">
              Set custom commission % per Purit ERP product (e.g., Tissue Roll = 5%, Hand Wash = 10%). Unconfigured items fall back to {defaultCommissionRate}%.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncCatalog}
              disabled={isSyncingCatalog}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E9E3] bg-[#F7F5EF] hover:bg-[#E2E9E3]/60 text-[#123C32] font-semibold text-xs transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCatalog ? 'animate-spin' : ''}`} />
              <span>Sync ERP Catalog</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAddProductOpen(prev => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#123C32] hover:bg-[#1B6B50] text-white font-semibold text-xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isAddProductOpen ? 'Close' : 'Add Product Rule'}</span>
            </button>
          </div>
        </div>

        {/* Add Custom Product Rule Form */}
        {isAddProductOpen && (
          <form
            onSubmit={handleAddCustomProduct}
            className="p-3.5 sm:p-4 rounded-xl bg-[#F7F5EF] border border-[#E2E9E3] space-y-3"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#123C32]">
              Add Custom Product Commission Rule
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#202B27] mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  value={newProductName}
                  onChange={e => setNewProductName(e.target.value)}
                  placeholder="e.g. Tissue Roll"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] bg-white focus:border-[#123C32] focus:outline-none text-xs font-semibold text-[#123C32]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#202B27] mb-1">
                  Category
                </label>
                <input
                  type="text"
                  value={newProductCategory}
                  onChange={e => setNewProductCategory(e.target.value)}
                  placeholder="Hygiene Supplies"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] bg-white focus:border-[#123C32] focus:outline-none text-xs text-[#202B27]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#202B27] mb-1">
                  SKU / Code (Optional)
                </label>
                <input
                  type="text"
                  value={newProductSku}
                  onChange={e => setNewProductSku(e.target.value)}
                  placeholder="PUR-TR-01"
                  className="w-full px-3 py-2 rounded-lg border border-[#E2E9E3] bg-white focus:border-[#123C32] focus:outline-none text-xs font-mono text-[#202B27]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#202B27] mb-1">
                  Commission % *
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      required
                      value={newProductRate}
                      onChange={e => setNewProductRate(e.target.value)}
                      className="w-full pl-3 pr-7 py-2 rounded-lg border border-[#E2E9E3] bg-white focus:border-[#123C32] focus:outline-none text-xs font-bold text-[#123C32]"
                    />
                    <Percent className="w-3 h-3 text-[#78847D] absolute right-2.5 top-1/2 -translate-y-1/2" />
                  </div>
                  <button
                    type="submit"
                    disabled={savingProductKey === '__new__' || !newProductName.trim()}
                    className="btn-primary text-xs px-3 py-2 shrink-0 disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}

        {/* Search & Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#78847D] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={productSearch}
              onChange={e => setProductSearch(e.target.value)}
              placeholder="Search products by name, category, or SKU..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#E2E9E3] bg-[#F7F5EF]/50 focus:bg-white focus:border-[#123C32] focus:outline-none text-xs text-[#202B27]"
            />
          </div>

          <div className="flex items-center gap-1 bg-[#F7F5EF] p-1 rounded-lg border border-[#E2E9E3] shrink-0">
            {([
              { id: 'all', label: `All (${erpProducts.length})` },
              { id: 'configured', label: `Custom (${erpProducts.filter(p => p.isConfigured).length})` },
              { id: 'default', label: `Default (${erpProducts.filter(p => !p.isConfigured).length})` },
            ] as const).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProductFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  productFilter === tab.id
                    ? 'bg-[#123C32] text-white shadow-2xs'
                    : 'text-[#78847D] hover:text-[#123C32]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Product List / Table (Zero Horizontal Overflow) */}
        {filteredProducts.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#F7F5EF]/60 border border-dashed border-[#E2E9E3] text-center space-y-2">
            <Package className="w-6 h-6 text-[#78847D] mx-auto opacity-70" />
            <p className="text-xs font-semibold text-[#123C32]">
              {erpProducts.length === 0
                ? 'No Purit ERP products synced yet.'
                : 'No products match your search or filter.'}
            </p>
            <p className="text-[11px] text-[#78847D]">
              Click "Sync ERP Catalog" to fetch items from Purit ERP or click "Add Product Rule" to create a custom rule.
            </p>
          </div>
        ) : (
          <div className="border border-[#E2E9E3] rounded-xl overflow-hidden bg-white">
            {/* Mobile Product Commission Cards */}
            <div className="sm:hidden divide-y divide-[#E2E9E3]">
              {filteredProducts.map(prod => {
                const key = prod.productId || prod.id || prod.productName;
                const val = editedRates[key] ?? String(prod.commissionPercent);
                const isSaving = savingProductKey === key;
                const isJustSaved = savedProductKey === key;
                const numericVal = parseFloat(val);
                const isDirty = !Number.isNaN(numericVal) && numericVal !== prod.commissionPercent;

                return (
                  <div key={key} className="p-3 space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#123C32] break-words text-xs">
                          {prod.productName}
                        </div>
                        <div className="text-[11px] text-[#78847D] mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{prod.category || 'Hygiene Supplies'}</span>
                          {prod.sku && (
                            <span className="font-mono text-[10px] bg-[#F7F5EF] px-1.5 py-0.5 rounded border border-[#E2E9E3]">
                              {prod.sku}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          prod.isConfigured
                            ? 'bg-[#D5AE62]/20 text-[#123C32] border border-[#D5AE62]/50'
                            : 'bg-[#F7F5EF] text-[#78847D] border border-[#E2E9E3]'
                        }`}
                      >
                        {prod.isConfigured ? 'Custom' : `Default ${defaultCommissionRate}%`}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="100"
                          aria-label={`Commission percentage for ${prod.productName}`}
                          value={val}
                          onChange={e => setEditedRates(prev => ({ ...prev, [key]: e.target.value }))}
                          className="w-full pl-3 pr-7 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32] text-xs"
                        />
                        <Percent className="w-3 h-3 text-[#78847D] absolute right-2.5 top-1/2 -translate-y-1/2" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSaveProductRate(prod)}
                        disabled={isSaving}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors shrink-0 ${
                          isJustSaved
                            ? 'bg-[#21865A] text-white'
                            : isDirty || !prod.isConfigured
                              ? 'bg-[#123C32] hover:bg-[#1B6B50] text-white'
                              : 'bg-[#F7F5EF] hover:bg-[#E2E9E3] text-[#123C32] border border-[#E2E9E3]'
                        }`}
                      >
                        {isJustSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                        <span>{isSaving ? 'Saving...' : isJustSaved ? 'Saved' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Full-Width Table */}
            <div className="hidden sm:block">
              <table className="w-full table-fixed text-left text-xs">
                <thead>
                  <tr className="bg-[#F7F5EF]/80 border-b border-[#E2E9E3] text-[10px] font-bold uppercase tracking-wider text-[#78847D]">
                    <th className="py-2.5 px-4 w-[38%]">Product Name</th>
                    <th className="py-2.5 px-3 w-[24%]">Category / SKU</th>
                    <th className="py-2.5 px-3 w-[18%]">Rule Status</th>
                    <th className="py-2.5 px-4 w-[20%] text-right">Commission %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E9E3]">
                  {filteredProducts.map(prod => {
                    const key = prod.productId || prod.id || prod.productName;
                    const val = editedRates[key] ?? String(prod.commissionPercent);
                    const isSaving = savingProductKey === key;
                    const isJustSaved = savedProductKey === key;
                    const numericVal = parseFloat(val);
                    const isDirty = !Number.isNaN(numericVal) && numericVal !== prod.commissionPercent;

                    return (
                      <tr key={key} className="hover:bg-[#F7F5EF]/50 transition-colors">
                        <td className="py-3 px-4 font-semibold text-[#123C32] break-words">
                          <div className="break-words">{prod.productName}</div>
                          {prod.unitPrice ? (
                            <span className="text-[10px] font-normal text-[#78847D]">
                              Base Price: ₹{prod.unitPrice.toLocaleString('en-IN')}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-3 text-[#78847D] break-words">
                          <div className="break-words">{prod.category || 'Hygiene Supplies'}</div>
                          {prod.sku && (
                            <span className="inline-block mt-0.5 text-[10px] font-mono bg-[#F7F5EF] px-1.5 py-0.5 rounded border border-[#E2E9E3]">
                              {prod.sku}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              prod.isConfigured
                                ? 'bg-[#D5AE62]/20 text-[#123C32] border border-[#D5AE62]/50'
                                : 'bg-[#F7F5EF] text-[#78847D] border border-[#E2E9E3]'
                            }`}
                          >
                            {prod.isConfigured ? 'Custom Rate' : `Default (${defaultCommissionRate}%)`}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <div className="relative w-20">
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                max="100"
                                aria-label={`Commission percentage for ${prod.productName}`}
                                value={val}
                                onChange={e => setEditedRates(prev => ({ ...prev, [key]: e.target.value }))}
                                className="w-full pl-2.5 pr-6 py-1.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32] text-xs text-right"
                              />
                              <Percent className="w-3 h-3 text-[#78847D] absolute right-2 top-1/2 -translate-y-1/2" />
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSaveProductRate(prod)}
                              disabled={isSaving}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors shrink-0 ${
                                isJustSaved
                                  ? 'bg-[#21865A] text-white'
                                  : isDirty || !prod.isConfigured
                                    ? 'bg-[#123C32] hover:bg-[#1B6B50] text-white'
                                    : 'bg-[#F7F5EF] hover:bg-[#E2E9E3] text-[#123C32] border border-[#E2E9E3]'
                              }`}
                            >
                              {isJustSaved ? <Check className="w-3 h-3" /> : <Save className="w-3 h-3" />}
                              <span>{isSaving ? '...' : isJustSaved ? 'Saved' : 'Save'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Section 3: Direct Manager Referral Bonus */}
      <form onSubmit={handleReferralSubmit} className="purity-card p-6 space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#123C32] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#D5AE62]" /> Direct Manager Referral Bonus
            </h2>
            <p className="hidden sm:block text-xs text-[#78847D] mt-0.5">
              Configure the one-time bonus awarded to an upline/initial manager when their referred manager reaches qualifying restaurant sales.
            </p>
          </div>
          {referralSavedLabel && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/25 text-[11px] font-semibold shrink-0">
              <Check className="w-3.5 h-3.5" /> {referralSavedLabel}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="direct-referral-bonus" className="font-semibold text-[#202B27] block mb-1.5">
              Direct Referral Bonus Amount (₹)
            </label>
            <div className="relative">
              <span className="text-[#78847D] font-semibold absolute left-3 top-1/2 -translate-y-1/2">₹</span>
              <input
                id="direct-referral-bonus"
                type="number"
                step="100"
                min="0"
                value={referralBonusInput}
                onChange={e => setReferralBonusInput(e.target.value)}
                placeholder="2000"
                className="w-full pl-7 pr-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="qualifying-sales-threshold" className="font-semibold text-[#202B27] block mb-1.5">
              Qualifying Restaurant Sales Threshold (₹)
            </label>
            <div className="relative">
              <span className="text-[#78847D] font-semibold absolute left-3 top-1/2 -translate-y-1/2">₹</span>
              <input
                id="qualifying-sales-threshold"
                type="number"
                step="500"
                min="0"
                value={referralThresholdInput}
                onChange={e => setReferralThresholdInput(e.target.value)}
                placeholder="25000"
                className="w-full pl-7 pr-3 py-2 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none font-bold text-[#123C32]"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={!isReferralValid}
            className="btn-primary text-xs disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Save
          </button>
        </div>
      </form>

      {/* Safeguard Confirmation Modal for Default Commission Rate Changes */}
      {isConfirmModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="commission-safeguard-title"
        >
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-md w-full p-6 shadow-elevated relative">
            <button
              type="button"
              onClick={() => setIsConfirmModalOpen(false)}
              aria-label="Close confirmation dialog"
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF]"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-[#D99A32]/15 text-[#D99A32] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 id="commission-safeguard-title" className="text-sm font-bold text-[#123C32]">
                  Update Global Default Commission Rate?
                </h3>
                <p className="text-xs text-[#78847D] mt-0.5">
                  Changing default rate from{' '}
                  <span className="font-semibold text-[#123C32]">{defaultCommissionRate}%</span> to{' '}
                  <span className="font-semibold text-[#123C32]">{parsedRate}%</span>.
                  {customRateManagersCount > 0 && (
                    <> ({customRateManagersCount} manager{customRateManagersCount === 1 ? ' has' : 's have'} a custom rate.)</>
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs mb-5">
              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  applyMode === 'preserve'
                    ? 'bg-[#0E3B2E]/5 border-[#0E3B2E] ring-1 ring-[#0E3B2E]/20'
                    : 'bg-[#F7F5EF]/60 border-[#E2E9E3] hover:border-[#C8C2B4]'
                }`}
              >
                <input
                  type="radio"
                  name="commission-apply-mode"
                  value="preserve"
                  checked={applyMode === 'preserve'}
                  onChange={() => setApplyMode('preserve')}
                  className="mt-0.5 accent-[#123C32]"
                />
                <div>
                  <div className="font-bold text-[#123C32] flex items-center gap-1.5 flex-wrap">
                    <span>Keep existing custom manager rates</span>
                    <span className="text-[10px] font-semibold bg-[#21865A]/15 text-[#21865A] px-2 py-0.5 rounded-full">
                      Recommended
                    </span>
                  </div>
                  <p className="text-[11px] text-[#78847D] mt-1 leading-relaxed">
                    Applies <span className="font-semibold text-[#202B27]">{parsedRate}%</span> only to managers using the default rate. Individual custom rates remain intact.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  applyMode === 'overwrite'
                    ? 'bg-[#D99A32]/10 border-[#D99A32] ring-1 ring-[#D99A32]/25'
                    : 'bg-[#F7F5EF]/60 border-[#E2E9E3] hover:border-[#C8C2B4]'
                }`}
              >
                <input
                  type="radio"
                  name="commission-apply-mode"
                  value="overwrite"
                  checked={applyMode === 'overwrite'}
                  onChange={() => setApplyMode('overwrite')}
                  className="mt-0.5 accent-[#D99A32]"
                />
                <div>
                  <div className="font-bold text-[#202B27]">
                    Apply to all managers (overwrite custom rates)
                  </div>
                  <p className="text-[11px] text-[#78847D] mt-1 leading-relaxed">
                    Replaces all individual custom rates so every manager uses the new{' '}
                    <span className="font-semibold text-[#202B27]">{parsedRate}%</span> global rate.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E9E3]">
              <button
                type="button"
                onClick={() => setIsConfirmModalOpen(false)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmCommissionUpdate}
                className={`text-xs font-semibold px-4 py-2 rounded-lg text-white transition-colors ${
                  applyMode === 'overwrite'
                    ? 'bg-[#D99A32] hover:bg-[#c28725]'
                    : 'bg-[#123C32] hover:bg-[#1B6B50]'
                }`}
              >
                Confirm & Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safeguard Confirmation Modal for Direct Manager Referral Bonus Changes */}
      {isReferralModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#202B27]/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="referral-safeguard-title"
        >
          <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-md w-full p-6 shadow-elevated relative animate-in fade-in zoom-in-95 duration-150">
            <button
              type="button"
              onClick={() => setIsReferralModalOpen(false)}
              aria-label="Close confirmation dialog"
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-start gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-[#D99A32]/15 text-[#D99A32] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 id="referral-safeguard-title" className="text-sm font-bold text-[#123C32]">
                  Update Direct Manager Referral Bonus?
                </h3>
                <p className="text-xs text-[#78847D] mt-0.5 leading-relaxed">
                  Bonus: <span className="font-semibold text-[#123C32]">₹{directReferralBonus.toLocaleString('en-IN')}</span> →{' '}
                  <span className="font-semibold text-[#123C32]">₹{parsedBonus.toLocaleString('en-IN')}</span>
                  {' • '}
                  Threshold: <span className="font-semibold text-[#123C32]">₹{directReferralThreshold.toLocaleString('en-IN')}</span> →{' '}
                  <span className="font-semibold text-[#123C32]">₹{parsedReferralThreshold.toLocaleString('en-IN')}</span>.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs mb-5">
              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  referralApplyMode === 'upcoming'
                    ? 'bg-[#0E3B2E]/5 border-[#0E3B2E] ring-1 ring-[#0E3B2E]/20'
                    : 'bg-[#F7F5EF]/60 border-[#E2E9E3] hover:border-[#C8C2B4]'
                }`}
              >
                <input
                  type="radio"
                  name="referral-apply-mode"
                  value="upcoming"
                  checked={referralApplyMode === 'upcoming'}
                  onChange={() => setReferralApplyMode('upcoming')}
                  className="mt-0.5 accent-[#123C32]"
                />
                <div>
                  <div className="font-bold text-[#123C32] flex items-center gap-1.5 flex-wrap">
                    <span>Apply to upcoming referral milestones only</span>
                    <span className="text-[10px] font-semibold bg-[#21865A]/15 text-[#21865A] px-2 py-0.5 rounded-full">
                      Recommended
                    </span>
                  </div>
                  <p className="text-[11px] text-[#78847D] mt-1 leading-relaxed">
                    Keeps already-credited referral bonuses intact and applies the new bonus/threshold to future qualifying referrals.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  referralApplyMode === 'all'
                    ? 'bg-[#D99A32]/10 border-[#D99A32] ring-1 ring-[#D99A32]/25'
                    : 'bg-[#F7F5EF]/60 border-[#E2E9E3] hover:border-[#C8C2B4]'
                }`}
              >
                <input
                  type="radio"
                  name="referral-apply-mode"
                  value="all"
                  checked={referralApplyMode === 'all'}
                  onChange={() => setReferralApplyMode('all')}
                  className="mt-0.5 accent-[#D99A32]"
                />
                <div>
                  <div className="font-bold text-[#202B27]">
                    Recalculate & apply across active referral rules
                  </div>
                  <p className="text-[11px] text-[#78847D] mt-1 leading-relaxed">
                    Updates the active referral bonus configuration across all managers and syncs the new ₹ value throughout the Rewards & Claims module.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E9E3]">
              <button
                type="button"
                onClick={() => setIsReferralModalOpen(false)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReferralUpdate}
                className="text-xs font-semibold px-4 py-2 rounded-lg text-white transition-colors bg-[#123C32] hover:bg-[#1B6B50]"
              >
                Confirm & Save
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Mobile Sign Out Action */}
      <div className="md:hidden purity-card p-4 flex items-center justify-between gap-3">
        <div>
          <span className="text-xs font-bold text-[#123C32] block">Admin Session</span>
          <span className="text-[11px] text-[#78847D]">Sign out to the login portal</span>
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

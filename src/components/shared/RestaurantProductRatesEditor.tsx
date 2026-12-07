import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Percent, Plus, Search, Trash2 } from 'lucide-react';
import { ProductCommission } from '../../types';

const normalizeCatalogKey = (val: unknown): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

export interface CatalogProductOption {
  productId: string;
  productName: string;
  category?: string;
  isCustom?: boolean;
}

const DEFAULT_FALLBACK_PRODUCTS: CatalogProductOption[] = [
  { productId: 'Hand Wash 5L', productName: 'Hand Wash 5L', category: 'Hygiene Supplies' },
  { productId: 'Foam Wash 5L', productName: 'Foam Wash 5L', category: 'Hygiene Supplies' },
  { productId: 'HRT Roll', productName: 'HRT Roll', category: 'Hygiene Supplies' },
];

export const buildRestaurantProductCatalog = (
  erpProducts: ProductCommission[],
  productCommissions: ProductCommission[],
  extraRates?: Record<string, number> | null
): CatalogProductOption[] => {
  const source = erpProducts.length > 0 ? erpProducts : productCommissions;
  const baseList = source.length > 0 ? source : [];

  const seenNames = new Set<string>();
  const catalog: CatalogProductOption[] = [];

  baseList.forEach(item => {
    const cleanName = String(item.productName || '').trim();
    if (!cleanName) return;
    const norm = normalizeCatalogKey(cleanName);
    if (seenNames.has(norm)) return;
    seenNames.add(norm);
    catalog.push({
      productId: String(item.productId || item.id || cleanName).trim(),
      productName: cleanName,
      category: item.category,
      isCustom: false,
    });
  });

  if (catalog.length === 0) {
    DEFAULT_FALLBACK_PRODUCTS.forEach(item => {
      seenNames.add(normalizeCatalogKey(item.productName));
      catalog.push({ ...item, isCustom: false });
    });
  }

  if (extraRates && typeof extraRates === 'object') {
    Object.keys(extraRates).forEach(rawName => {
      const cleanName = String(rawName || '').trim();
      if (!cleanName) return;
      const norm = normalizeCatalogKey(cleanName);
      if (seenNames.has(norm)) return;
      seenNames.add(norm);
      catalog.push({
        productId: cleanName,
        productName: cleanName,
        category: 'Custom Product',
        isCustom: true,
      });
    });
  }

  catalog.sort((a, b) => a.productName.localeCompare(b.productName));
  return catalog;
};

export const buildInitialProductRatesDraft = (
  catalog: CatalogProductOption[],
  existingMap: Record<string, number> | undefined | null,
  fallbackRate: number
): Record<string, string> => {
  const draft: Record<string, string> = {};
  const fallbackStr = String(Number.isFinite(fallbackRate) ? fallbackRate : 10);
  const matchedNormNames = new Set<string>();

  catalog.forEach(item => {
    let matchedVal: number | undefined;
    if (existingMap && typeof existingMap === 'object') {
      if (Object.prototype.hasOwnProperty.call(existingMap, item.productId)) {
        const v = Number(existingMap[item.productId]);
        if (Number.isFinite(v)) matchedVal = v;
      }
      if (matchedVal === undefined) {
        const normName = normalizeCatalogKey(item.productName);
        const normId = normalizeCatalogKey(item.productId);
        for (const [k, raw] of Object.entries(existingMap)) {
          const normKey = normalizeCatalogKey(k);
          if (normKey === normName || (normId && normKey === normId)) {
            const v = Number(raw);
            if (Number.isFinite(v)) {
              matchedVal = v;
              break;
            }
          }
        }
      }
    }
    matchedNormNames.add(normalizeCatalogKey(item.productName));
    draft[item.productName] = matchedVal !== undefined ? String(matchedVal) : fallbackStr;
  });

  // Preserve any custom-added products present in existingMap
  if (existingMap && typeof existingMap === 'object') {
    Object.entries(existingMap).forEach(([rawKey, rawVal]) => {
      const cleanKey = String(rawKey || '').trim();
      const numVal = Number(rawVal);
      if (!cleanKey || !Number.isFinite(numVal)) return;
      const normKey = normalizeCatalogKey(cleanKey);
      if (matchedNormNames.has(normKey)) return;
      matchedNormNames.add(normKey);
      draft[cleanKey] = String(numVal);
    });
  }

  return draft;
};

export const parseProductRatesDraft = (
  draft: Record<string, string>,
  catalog: CatalogProductOption[],
  fallbackRate: number
): Record<string, number> => {
  const result: Record<string, number> = {};
  const safeFallback = Math.max(0, Math.min(100, Math.round((Number(fallbackRate) || 10) * 100) / 100));
  const seenNorm = new Set<string>();

  catalog.forEach(item => {
    const raw = draft[item.productName];
    const parsed = raw !== undefined && raw.trim() !== '' ? Number(raw) : safeFallback;
    const clamped = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100, Math.round(parsed * 100) / 100))
      : safeFallback;
    result[item.productName] = clamped;
    seenNorm.add(normalizeCatalogKey(item.productName));
  });

  // Include all custom-added products in draft
  Object.entries(draft).forEach(([rawName, rawVal]) => {
    const cleanName = String(rawName || '').trim();
    const norm = normalizeCatalogKey(cleanName);
    if (!cleanName || seenNorm.has(norm)) return;
    const parsed = rawVal !== undefined && rawVal.trim() !== '' ? Number(rawVal) : safeFallback;
    const clamped = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100, Math.round(parsed * 100) / 100))
      : safeFallback;
    result[cleanName] = clamped;
    seenNorm.add(norm);
  });

  return result;
};

interface RestaurantProductRatesEditorProps {
  catalog: CatalogProductOption[];
  baseRate: number;
  ratesDraft: Record<string, string>;
  onChangeRate: (productName: string, value: string) => void;
  onRemoveRate?: (productName: string) => void;
  onApplyBaseToAll: () => void;
  defaultExpanded?: boolean;
  label?: string;
}

export const RestaurantProductRatesEditor: React.FC<RestaurantProductRatesEditorProps> = ({
  catalog,
  baseRate,
  ratesDraft,
  onChangeRate,
  onRemoveRate,
  onApplyBaseToAll,
  defaultExpanded = true,
  label = 'Per-Product Commission',
}) => {
  const [isOpen, setIsOpen] = useState(defaultExpanded);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPercent, setCustomPercent] = useState(String(baseRate));
  const [addError, setAddError] = useState<string | null>(null);

  const combinedItems = useMemo(() => {
    const baseSet = new Set(catalog.map(c => c.productName.toLowerCase()));
    const list: CatalogProductOption[] = [...catalog];

    Object.keys(ratesDraft).forEach(rawKey => {
      const cleanName = rawKey.trim();
      if (!cleanName) return;
      if (!baseSet.has(cleanName.toLowerCase())) {
        baseSet.add(cleanName.toLowerCase());
        list.push({
          productId: cleanName,
          productName: cleanName,
          category: 'Custom Product',
          isCustom: true,
        });
      }
    });

    list.sort((a, b) => {
      if (Boolean(a.isCustom) !== Boolean(b.isCustom)) {
        return a.isCustom ? -1 : 1;
      }
      return a.productName.localeCompare(b.productName);
    });
    return list;
  }, [catalog, ratesDraft]);

  const customCount = useMemo(() => {
    return combinedItems.filter(item => {
      if (item.isCustom) return true;
      const val = Number(ratesDraft[item.productName]);
      return Number.isFinite(val) && Math.abs(val - baseRate) > 0.001;
    }).length;
  }, [combinedItems, ratesDraft, baseRate]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return combinedItems;
    return combinedItems.filter(
      item =>
        item.productName.toLowerCase().includes(q) ||
        (item.category && item.category.toLowerCase().includes(q))
    );
  }, [combinedItems, searchQuery]);

  const handleAddCustomProduct = () => {
    const clean = customName.trim();
    if (!clean) {
      setAddError('Enter a product name.');
      return;
    }
    const existing = combinedItems.find(i => i.productName.toLowerCase() === clean.toLowerCase());
    if (existing) {
      setAddError(`"${existing.productName}" is already in the list.`);
      return;
    }
    const pctNum = customPercent.trim() === '' ? baseRate : Number(customPercent);
    if (!Number.isFinite(pctNum) || pctNum < 0 || pctNum > 100) {
      setAddError('Enter a valid % between 0 and 100.');
      return;
    }
    const sanitizedPct = Math.round(pctNum * 100) / 100;
    onChangeRate(clean, String(sanitizedPct));
    setCustomName('');
    setCustomPercent(String(baseRate));
    setAddError(null);
    setShowAddForm(false);
  };

  return (
    <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F4] overflow-hidden">
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#F3EFE6] transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Percent className="w-3.5 h-3.5 text-[#1A4D3E] shrink-0" />
          <span className="text-xs font-bold text-[#1A4D3E] truncate">{label}</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#1A4D3E]/10 text-[#1A4D3E] shrink-0">
            {combinedItems.length} Products{customCount > 0 ? ` • ${customCount} custom` : ''}
          </span>
        </div>
        {isOpen ? (
          <ChevronDown className="w-4 h-4 text-[#1A4D3E]/70 shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-[#1A4D3E]/70 shrink-0" />
        )}
      </button>

      {isOpen && (
        <div className="border-t border-[#E5E0D5] bg-white p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[140px]">
              <Search className="w-3.5 h-3.5 text-[#1A4D3E]/45 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filter products..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E5E0D5] bg-[#FAF8F4] text-xs text-[#1A4D3E] focus:outline-none focus:ring-1 focus:ring-[#1A4D3E]/25"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(prev => !prev);
                  setAddError(null);
                  setCustomPercent(String(baseRate));
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#123C32] text-white text-[10px] font-bold hover:bg-[#1B6B50] transition-colors inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3 h-3" /> Add Product
              </button>
              <button
                type="button"
                onClick={onApplyBaseToAll}
                className="px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E5E0D5] text-[10px] font-bold text-[#1A4D3E] hover:bg-[#EFECE4] transition-colors shrink-0"
              >
                Reset all to {baseRate}%
              </button>
            </div>
          </div>

          {showAddForm && (
            <div className="p-2.5 rounded-lg border border-[#1B6B50]/30 bg-[#F7F5EF] space-y-2">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={customName}
                  onChange={e => {
                    setCustomName(e.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder="Custom product name (e.g. Sanitizer 5L)"
                  className="flex-1 px-2.5 py-1.5 rounded-md border border-[#E5E0D5] bg-white text-xs text-[#123C32] focus:outline-none focus:ring-1 focus:ring-[#1B6B50]"
                />
                <div className="relative w-full sm:w-24 shrink-0">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={customPercent}
                    onChange={e => {
                      setCustomPercent(e.target.value);
                      if (addError) setAddError(null);
                    }}
                    className="w-full pl-2.5 pr-6 py-1.5 rounded-md border border-[#E5E0D5] bg-white text-right text-xs font-bold text-[#123C32] focus:outline-none focus:ring-1 focus:ring-[#1B6B50]"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#1A4D3E]/50">
                    %
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleAddCustomProduct}
                    className="px-3 py-1.5 rounded-md bg-[#21865A] hover:bg-[#1B6B50] text-white text-[11px] font-bold transition-colors"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddForm(false);
                      setAddError(null);
                    }}
                    className="px-2.5 py-1.5 rounded-md border border-[#E5E0D5] bg-white text-[11px] font-semibold text-[#78847D] hover:text-[#123C32]"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              {addError && <p className="text-[10px] font-semibold text-[#D9534F]">{addError}</p>}
            </div>
          )}

          <div className="max-h-52 overflow-y-auto divide-y divide-[#F0EDE6] border border-[#EDEAE0] rounded-lg">
            {filteredCatalog.length === 0 ? (
              <div className="p-3 text-center text-[11px] text-[#1A4D3E]/55">
                No matching products
              </div>
            ) : (
              filteredCatalog.map(item => (
                <div
                  key={item.productName}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[#FAF8F4]"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    <p className="font-semibold text-[#1A4D3E] truncate">{item.productName}</p>
                    {item.isCustom && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-[#D5AE62]/25 text-[#123C32] shrink-0">
                        Custom
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="relative w-24">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        value={ratesDraft[item.productName] ?? String(baseRate)}
                        onChange={e => onChangeRate(item.productName, e.target.value)}
                        className="w-full pl-2.5 pr-6 py-1 rounded-md border border-[#E5E0D5] bg-white text-right text-xs font-bold text-[#1A4D3E] focus:outline-none focus:ring-1 focus:ring-[#1A4D3E]/30"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#1A4D3E]/50">
                        %
                      </span>
                    </div>
                    {item.isCustom && onRemoveRate && (
                      <button
                        type="button"
                        onClick={() => onRemoveRate(item.productName)}
                        title={`Remove ${item.productName}`}
                        aria-label={`Remove ${item.productName}`}
                        className="p-1 rounded-md text-[#78847D] hover:text-[#D9534F] hover:bg-[#D9534F]/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

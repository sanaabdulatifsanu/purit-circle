import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Percent, Search } from 'lucide-react';
import { ProductCommission } from '../../types';

export interface CatalogProductOption {
  productId: string;
  productName: string;
  category?: string;
}

const DEFAULT_FALLBACK_PRODUCTS: CatalogProductOption[] = [
  { productId: 'Hand Wash 5L', productName: 'Hand Wash 5L', category: 'Hygiene Supplies' },
  { productId: 'Foam Wash 5L', productName: 'Foam Wash 5L', category: 'Hygiene Supplies' },
  { productId: 'HRT Roll', productName: 'HRT Roll', category: 'Hygiene Supplies' },
];

export const buildRestaurantProductCatalog = (
  erpProducts: ProductCommission[],
  productCommissions: ProductCommission[]
): CatalogProductOption[] => {
  const source = erpProducts.length > 0 ? erpProducts : productCommissions;
  if (source.length === 0) return DEFAULT_FALLBACK_PRODUCTS;

  const seenNames = new Set<string>();
  const catalog: CatalogProductOption[] = [];

  source.forEach(item => {
    const cleanName = String(item.productName || '').trim();
    if (!cleanName) return;
    const norm = cleanName.toLowerCase();
    if (seenNames.has(norm)) return;
    seenNames.add(norm);
    catalog.push({
      productId: String(item.productId || item.id || cleanName).trim(),
      productName: cleanName,
      category: item.category,
    });
  });

  catalog.sort((a, b) => a.productName.localeCompare(b.productName));
  return catalog.length > 0 ? catalog : DEFAULT_FALLBACK_PRODUCTS;
};

export const buildInitialProductRatesDraft = (
  catalog: CatalogProductOption[],
  existingMap: Record<string, number> | undefined | null,
  fallbackRate: number
): Record<string, string> => {
  const draft: Record<string, string> = {};
  const fallbackStr = String(Number.isFinite(fallbackRate) ? fallbackRate : 10);

  catalog.forEach(item => {
    let matchedVal: number | undefined;
    if (existingMap && typeof existingMap === 'object') {
      if (Object.prototype.hasOwnProperty.call(existingMap, item.productId)) {
        const v = Number(existingMap[item.productId]);
        if (Number.isFinite(v)) matchedVal = v;
      }
      if (matchedVal === undefined) {
        const normName = item.productName.toLowerCase();
        for (const [k, raw] of Object.entries(existingMap)) {
          if (k.trim().toLowerCase() === normName) {
            const v = Number(raw);
            if (Number.isFinite(v)) {
              matchedVal = v;
              break;
            }
          }
        }
      }
    }
    draft[item.productName] = matchedVal !== undefined ? String(matchedVal) : fallbackStr;
  });

  return draft;
};

export const parseProductRatesDraft = (
  draft: Record<string, string>,
  catalog: CatalogProductOption[],
  fallbackRate: number
): Record<string, number> => {
  const result: Record<string, number> = {};
  const safeFallback = Math.max(0, Math.min(100, Math.round((Number(fallbackRate) || 10) * 100) / 100));

  catalog.forEach(item => {
    const raw = draft[item.productName];
    const parsed = raw !== undefined && raw.trim() !== '' ? Number(raw) : safeFallback;
    const clamped = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100, Math.round(parsed * 100) / 100))
      : safeFallback;
    result[item.productName] = clamped;
  });

  return result;
};

interface RestaurantProductRatesEditorProps {
  catalog: CatalogProductOption[];
  baseRate: number;
  ratesDraft: Record<string, string>;
  onChangeRate: (productName: string, value: string) => void;
  onApplyBaseToAll: () => void;
  defaultExpanded?: boolean;
  label?: string;
}

export const RestaurantProductRatesEditor: React.FC<RestaurantProductRatesEditorProps> = ({
  catalog,
  baseRate,
  ratesDraft,
  onChangeRate,
  onApplyBaseToAll,
  defaultExpanded = false,
  label = 'Per-Product Commission Rates',
}) => {
  const [isOpen, setIsOpen] = useState(defaultExpanded);
  const [searchQuery, setSearchQuery] = useState('');

  const customCount = useMemo(() => {
    return catalog.filter(item => {
      const val = Number(ratesDraft[item.productName]);
      return Number.isFinite(val) && Math.abs(val - baseRate) > 0.001;
    }).length;
  }, [catalog, ratesDraft, baseRate]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      item =>
        item.productName.toLowerCase().includes(q) ||
        (item.category && item.category.toLowerCase().includes(q))
    );
  }, [catalog, searchQuery]);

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
            {catalog.length} Products{customCount > 0 ? ` • ${customCount} custom` : ''}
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
          <div className="flex items-center justify-between gap-2">
            {catalog.length > 5 ? (
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#1A4D3E]/45 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Filter products..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E5E0D5] bg-[#FAF8F4] text-xs text-[#1A4D3E] focus:outline-none focus:ring-1 focus:ring-[#1A4D3E]/25"
                />
              </div>
            ) : (
              <span className="text-[11px] text-[#1A4D3E]/65">
                Assign % commission per product for this restaurant
              </span>
            )}
            <button
              type="button"
              onClick={onApplyBaseToAll}
              className="px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E5E0D5] text-[10px] font-bold text-[#1A4D3E] hover:bg-[#EFECE4] transition-colors shrink-0"
            >
              Reset all to {baseRate}%
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-[#F0EDE6] border border-[#EDEAE0] rounded-lg">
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
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1A4D3E] truncate">{item.productName}</p>
                  </div>
                  <div className="relative w-24 shrink-0">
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
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

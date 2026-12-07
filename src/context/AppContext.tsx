import React, { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import { 
  Role, 
  ManagerSubView, 
  AdminSubView, 
  Manager, 
  ManagerStatus,
  RestaurantReferral, 
  RestaurantStatus,
  ProductSale,
  ProductCommission,
  SalesTransaction, 
  WalletTransaction, 
  RewardItem, 
  RewardClaim, 
  NotificationItem, 
  RewardRuleConfig,
  RestaurantRateHistoryEntry
} from '../types';
import { 
  REWARD_ITEMS, 
  REWARD_RULES 
} from '../data/mockData';
import { supabase } from '../supabaseClient';

const RATES_MARKER_PREFIX = '[[PURIT_RATES:';
const RATES_MARKER_SUFFIX = ']]';

const normalizeProductKey = (val: unknown): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const sanitizeProductPercentagesMap = (
  raw: Record<string, number | string> | undefined | null
): Record<string, number> | undefined => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const cleaned: Record<string, number> = {};
  Object.entries(raw).forEach(([k, v]) => {
    const cleanKey = String(k || '').trim();
    const num = Number(v);
    if (cleanKey && v !== '' && v !== null && v !== undefined && Number.isFinite(num)) {
      cleaned[cleanKey] = Math.max(0, Math.min(100, Math.round(num * 100) / 100));
    }
  });
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
};

const extractRatesFromRemarks = (
  rawRemarks?: string | null
): {
  cleanRemarks: string | undefined;
  personalPercentage?: number | null;
  productPercentages?: Record<string, number>;
} => {
  const raw = String(rawRemarks || '');
  const idx = raw.indexOf(RATES_MARKER_PREFIX);
  if (idx < 0) {
    const trimmed = raw.trim();
    return { cleanRemarks: trimmed || undefined };
  }
  const endIdx = raw.indexOf(RATES_MARKER_SUFFIX, idx + RATES_MARKER_PREFIX.length);
  const humanPart = (
    raw.slice(0, idx) + (endIdx >= 0 ? raw.slice(endIdx + RATES_MARKER_SUFFIX.length) : '')
  ).trim();
  const jsonSlice =
    endIdx >= 0
      ? raw.slice(idx + RATES_MARKER_PREFIX.length, endIdx)
      : raw.slice(idx + RATES_MARKER_PREFIX.length);
  try {
    const parsed = JSON.parse(jsonSlice);
    const personalPercentage =
      parsed && parsed.p !== null && parsed.p !== undefined && Number.isFinite(Number(parsed.p))
        ? Number(parsed.p)
        : undefined;
    const productPercentages = sanitizeProductPercentagesMap(parsed?.m ?? parsed);
    return {
      cleanRemarks: humanPart || undefined,
      personalPercentage,
      productPercentages,
    };
  } catch {
    return { cleanRemarks: humanPart || undefined };
  }
};

const encodeRemarksWithRates = (
  cleanRemarks: string | undefined | null,
  personalPercentage: number | null | undefined,
  productPercentages: Record<string, number> | undefined | null
): string | null => {
  const base = extractRatesFromRemarks(cleanRemarks).cleanRemarks || '';
  const cleanedMap = sanitizeProductPercentagesMap(productPercentages);
  const hasPersonal =
    personalPercentage !== null &&
    personalPercentage !== undefined &&
    Number.isFinite(Number(personalPercentage));
  if (!hasPersonal && !cleanedMap) {
    return base || null;
  }
  const payload = JSON.stringify({
    ...(hasPersonal ? { p: Number(personalPercentage) } : {}),
    ...(cleanedMap ? { m: cleanedMap } : {}),
  });
  return base
    ? `${base}\n${RATES_MARKER_PREFIX}${payload}${RATES_MARKER_SUFFIX}`
    : `${RATES_MARKER_PREFIX}${payload}${RATES_MARKER_SUFFIX}`;
};

const parseProductPercentageCandidate = (dbValue: any): Record<string, number> | undefined => {
  let candidate: any = dbValue;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      candidate = null;
    }
  }
  return sanitizeProductPercentagesMap(candidate);
};

const parseStoredProductPercentages = (
  dbValue: any,
  localIds: Array<string | undefined | null>
): Record<string, number> | undefined => {
  const candidates = Array.isArray(dbValue) ? dbValue : [dbValue];
  for (const item of candidates) {
    const parsed = parseProductPercentageCandidate(item);
    if (parsed) return parsed;
  }

  for (const id of localIds) {
    if (!id) continue;
    try {
      const raw = localStorage.getItem(`purit_rest_prod_pcts_${id}`);
      if (raw) {
        const parsed = sanitizeProductPercentagesMap(JSON.parse(raw));
        if (parsed) return parsed;
      }
    } catch {
      // Ignore storage error
    }
  }
  return undefined;
};

const persistLocalProductPercentages = (
  ids: Array<string | undefined | null>,
  map: Record<string, number> | undefined | null
) => {
  const uniqueIds = Array.from(new Set(ids.filter((x): x is string => Boolean(x && String(x).trim()))));
  uniqueIds.forEach(k => {
    try {
      if (map && Object.keys(map).length > 0) {
        localStorage.setItem(`purit_rest_prod_pcts_${k}`, JSON.stringify(map));
      } else {
        localStorage.removeItem(`purit_rest_prod_pcts_${k}`);
      }
    } catch {
      // Ignore storage error
    }
  });
};

export const resolveRestaurantProductPercent = (
  restaurant: Pick<RestaurantReferral, 'personalPercentage' | 'productPercentages'> | undefined | null,
  productId: string | undefined,
  productName: string | undefined,
  fallbackRate: number
): number => {
  const pctMap = restaurant?.productPercentages;
  if (pctMap && typeof pctMap === 'object') {
    const rawId = String(productId || '').trim();
    if (rawId && Object.prototype.hasOwnProperty.call(pctMap, rawId)) {
      const val = Number(pctMap[rawId]);
      if (Number.isFinite(val)) return val;
    }
    const rawName = String(productName || '').trim();
    if (rawName && Object.prototype.hasOwnProperty.call(pctMap, rawName)) {
      const val = Number(pctMap[rawName]);
      if (Number.isFinite(val)) return val;
    }
    const normName = normalizeProductKey(productName);
    const normId = normalizeProductKey(productId);
    for (const [key, rawVal] of Object.entries(pctMap)) {
      const normKey = normalizeProductKey(key);
      if ((normName && normKey === normName) || (normId && normKey === normId)) {
        const val = Number(rawVal);
        if (Number.isFinite(val)) return val;
      }
    }
  }

  if (
    restaurant?.personalPercentage !== null &&
    restaurant?.personalPercentage !== undefined &&
    Number.isFinite(Number(restaurant.personalPercentage))
  ) {
    return Number(restaurant.personalPercentage);
  }

  return Number.isFinite(Number(fallbackRate)) ? Number(fallbackRate) : 10;
};

interface AppContextType {
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  isRewardsReady: boolean;
  authNotice: string | null;
  clearAuthNotice: () => void;
  role: Role;
  setRole: (role: Role) => void;
  loginAsManager: (mobile?: string, password?: string) => Promise<{ success: boolean; message: string }>;
  loginAsAdmin: (code: string) => Promise<{ success: boolean; message: string }> | { success: boolean; message: string };
  logout: (options?: { clearAllPuritKeys?: boolean }) => Promise<void>;
  managerSubView: ManagerSubView;
  setManagerSubView: (view: ManagerSubView) => void;
  isAddRestaurantModalOpen: boolean;
  setIsAddRestaurantModalOpen: (open: boolean) => void;
  adminSubView: AdminSubView;
  setAdminSubView: (view: AdminSubView) => void;
  claimsViewMode: 'table' | 'pending-view';
  setClaimsViewMode: (mode: 'table' | 'pending-view') => void;
  
  // Data
  currentManager: Manager;
  allManagers: Manager[];
  restaurants: RestaurantReferral[];
  salesTransactions: SalesTransaction[];
  walletTransactions: WalletTransaction[];
  rewardItems: RewardItem[];
  rewardClaims: RewardClaim[];
  notifications: NotificationItem[];
  rewardRules: RewardRuleConfig[];
  
  // Actions
  addRestaurantReferral: (data: Partial<RestaurantReferral>) => Promise<{ success: boolean; message: string }>;
  addRestaurantAsAdmin: (data: Partial<RestaurantReferral> & { personalPercentage?: number | null; productPercentages?: Record<string, number> }) => Promise<{ success: boolean; purityId: string; message: string }>;
  forwardRestaurantToAdmin: (requestId: string) => Promise<{ success: boolean; message: string }>;
  approveRestaurant: (id: string, mappedPurityId?: string, personalPercentage?: number | null, productPercentages?: Record<string, number>) => Promise<{ success: boolean; purityId: string; message: string }>;
  convertToPuritCustomer: (id: string, mappedPurityId?: string, personalPercentage?: number | null, productPercentages?: Record<string, number>) => Promise<{ success: boolean; purityId: string; message: string }>;
  updateRestaurantPersonalPercentage: (restaurantId: string, newPercentage: number | null, note?: string, productPercentages?: Record<string, number> | null) => Promise<{ success: boolean; message: string }>;
  fetchRestaurantRateHistory: (restaurantId: string) => Promise<RestaurantRateHistoryEntry[]>;
  restaurantRateHistory: RestaurantRateHistoryEntry[];
  rejectRestaurant: (id: string, reason?: string) => Promise<void>;
  toggleRestaurantStatus: (id: string) => void;
  submitRewardClaim: (rewardId: string, notes?: string) => { success: boolean; message: string };
  updateClaimStatus: (claimId: string, status: RewardClaim['status'], notes?: string, payoutRef?: string) => void;
  toggleManagerStatus: (managerId: string) => void;
  updateManagerCommission: (managerId: string, commissionRate: number) => void;
  updateManagerPassword: (managerId: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
  approveReferralBonus: (downlineManagerId: string, downlineName?: string, uplineCode?: string, uplineManagerId?: string) => void;
  markNotificationRead: (id: string) => void;
  adminPasscode: string;
  updateAdminPasscode: (code: string) => void;
  defaultCommissionRate: number;
  minRedemptionThreshold: number | null;
  updateGlobalCommissionSettings: (rate: number, minThreshold: number | null, overwriteCustomRates: boolean) => void;
  directReferralBonus: number;
  directReferralThreshold: number;
  updateDirectReferralSettings: (bonus: number, threshold: number) => void;
  verifyAdminCode: (code: string) => boolean;
  registerManager: (data: { name: string; mobile: string; referralCode: string; password?: string }) => Promise<{ success: boolean; message: string }>;
  refreshData: () => Promise<void>;
  productCommissions: ProductCommission[];
  erpProducts: ProductCommission[];
  refreshProductCommissions: () => Promise<ProductCommission[]>;
  saveProductCommission: (
    product: Partial<ProductCommission> & { productName: string },
    commissionPercent: number,
    isActive?: boolean
  ) => Promise<{ success: boolean; persistedToDb: boolean; message: string }>;
  addCustomProductCommission: (input: {
    productName: string;
    sku?: string;
    category?: string;
    unitPrice?: number;
    commissionPercent: number;
  }) => Promise<{ success: boolean; persistedToDb: boolean; message: string }>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

// Main Purit tenant organization ID on purit-psi.vercel.app
export const PURIT_ORIGINAL_ORG_ID = 'dOMMflYkbkZ29fqsRYZd';

// Helper to generate a unique referral code (e.g. A1002, A1004) cleanly via RPC + fallback scan
export const generateUniqueReferralCode = async (): Promise<string> => {
  try {
    try {
      const { data: rpcCode, error: rpcErr } = await supabase.rpc('generate_unique_circle_referral_code');
      if (!rpcErr && typeof rpcCode === 'string' && rpcCode.trim()) {
        return rpcCode.trim().toUpperCase();
      }
    } catch {
      // Fallback to direct table scan when RPC is not yet deployed
    }

    const existingCodes = new Set<string>();
    let maxNum = 1000;

    // Check circle_managers in Supabase
    const { data } = await supabase
      .from('circle_managers')
      .select('referral_code');

    if (data && data.length > 0) {
      data.forEach((item: { referral_code: string | null }) => {
        if (item.referral_code) {
          const codeUpper = item.referral_code.toUpperCase();
          existingCodes.add(codeUpper);
          const match = codeUpper.match(/^A(\d+)$/);
          if (match) {
            const num = parseInt(match[1], 10);
            if (!isNaN(num) && num > maxNum) maxNum = num;
          }
        }
      });
    }

    existingCodes.add('A1001');

    let nextNum = Math.max(maxNum + 1, 1002);
    let candidate = `A${nextNum}`;
    while (existingCodes.has(candidate)) {
      nextNum++;
      candidate = `A${nextNum}`;
    }
    return candidate;
  } catch (err) {
    console.error('Error generating referral code:', err);
    return `A${Math.floor(1002 + Math.random() * 8998)}`;
  }
};

// Global strict relationship rule: matches only direct downlines whose sponsor code/ID equals the referrer's own code/ID (never self or shared sponsor)
export const isDirectlyReferredBy = (
  candidate: Pick<Manager, 'id' | 'referredByCode' | 'referredById'> | null | undefined,
  referrer: Pick<Manager, 'id' | 'referralCode'> | null | undefined
): boolean => {
  if (!candidate?.id || !referrer?.id) return false;
  if (candidate.id === referrer.id) return false;

  if (candidate.referredById && candidate.referredById === referrer.id) {
    return true;
  }

  const referrerCode = (referrer.referralCode || '').trim().toUpperCase();
  const candidateSponsorCode = (candidate.referredByCode || '').trim().toUpperCase();
  if (!referrerCode || !candidateSponsorCode) return false;

  return candidateSponsorCode === referrerCode;
};

export const getDirectlyReferredManagers = (
  managers: Manager[],
  referrer: Pick<Manager, 'id' | 'referralCode'> | null | undefined
): Manager[] => {
  if (!referrer?.id) return [];
  const seenIds = new Set<string>();
  return (managers || []).filter(m => {
    if (!isDirectlyReferredBy(m, referrer)) return false;
    if (seenIds.has(m.id)) return false;
    seenIds.add(m.id);
    return true;
  });
};

// Strictly scope visible notifications to the active viewer (never leak cross-manager or self-referral alerts)
export const getNotificationsForViewer = (
  notifications: NotificationItem[],
  role: Role,
  currentManager: Pick<Manager, 'id'> | null | undefined
): NotificationItem[] => {
  if (role === 'admin') {
    return notifications.filter(n => n.recipientRole === 'admin');
  }
  const activeId = currentManager?.id;
  if (!activeId) return [];
  return notifications.filter(n => {
    if (n.recipientRole !== 'manager') return false;
    if (!n.managerId || n.managerId !== activeId) return false;
    if (n.kind === 'referral_restaurant_added' && n.downlineManagerId === activeId) {
      return false;
    }
    return true;
  });
};

export const INITIAL_SYSTEM_REFERRER_CODE = '1001';
export const INITIAL_SYSTEM_REFERRER_NAME = 'Initial System Manager';

export const isInitialSystemReferralCode = (code?: string | null): boolean => {
  const clean = (code || '').trim().toUpperCase();
  return clean === '1001' || clean === 'ROOT' || clean === 'ADMIN';
};

const isPlaceholderReferrerName = (name?: string | null, code?: string): boolean => {
  const clean = (name || '').trim();
  if (!clean) return true;
  if (/^Manager(\s*\([^)]*\))?$/i.test(clean)) return true;
  if (code && clean.toUpperCase() === `MANAGER (${code.toUpperCase()})`) return true;
  return false;
};

// Strictly resolve referrer name and code without stripping 'A' or defaulting 1001 to Sana Abdulatif
export const resolveReferrerInfo = (
  referredByCode?: string | null,
  managers: Manager[] = [],
  storedReferredByName?: string | null
): { name: string; code: string } => {
  const cleanCode = (referredByCode || '').trim().toUpperCase();

  if (isInitialSystemReferralCode(cleanCode)) {
    return {
      name: INITIAL_SYSTEM_REFERRER_NAME,
      code: INITIAL_SYSTEM_REFERRER_CODE,
    };
  }

  if (cleanCode) {
    const exactMatch = managers.find(
      m => m.referralCode?.trim().toUpperCase() === cleanCode
    );
    if (exactMatch && !isPlaceholderReferrerName(exactMatch.name, cleanCode)) {
      return {
        name: exactMatch.name.trim(),
        code: exactMatch.referralCode,
      };
    }

    const strippedStored = (storedReferredByName || '')
      .replace(new RegExp(`\\s*\\(${cleanCode}\\)\\s*$`, 'i'), '')
      .trim();

    return {
      name: !isPlaceholderReferrerName(strippedStored, cleanCode) ? strippedStored : 'Manager',
      code: cleanCode,
    };
  }

  return {
    name: storedReferredByName?.trim() || 'Direct / Unassigned',
    code: '—',
  };
};

export interface DownlineReferralBonusStatus {
  mgrRestaurants: RestaurantReferral[];
  approvedRestaurants: RestaurantReferral[];
  pendingCount: number;
  approvedOutlets: number;
  totalOutlets: number;
  hasApprovedRestaurant: boolean;
  hasFirstSale: boolean;
  alreadyPersistedCredited: boolean;
  isCredited: boolean;
  firstApprovedRestaurant?: RestaurantReferral;
  firstSaleRestaurant?: RestaurantReferral;
}

export const getDownlineReferralBonusStatus = (
  downlineMgr: Manager,
  restaurantsList: RestaurantReferral[],
  transactionsList: SalesTransaction[] = []
): DownlineReferralBonusStatus => {
  const mgrRestaurants = restaurantsList.filter(
    r =>
      r.managerId === downlineMgr.id ||
      (downlineMgr.name &&
        r.managerName?.trim().toLowerCase() === downlineMgr.name.trim().toLowerCase())
  );
  const approvedRestaurants = mgrRestaurants.filter(
    r => r.status === 'active' || r.status === 'approved'
  );
  const pendingCount = mgrRestaurants.filter(r => r.status === 'pending').length;
  const approvedOutlets = Math.max(downlineMgr.referredRestaurantsCount || 0, approvedRestaurants.length);
  const totalOutlets = Math.max(approvedOutlets + pendingCount, downlineMgr.referredRestaurantsCount || 0);
  const hasApprovedRestaurant = approvedOutlets > 0;
  const firstApprovedRestaurant =
    approvedRestaurants.find(r => Boolean(r.referralBonusCredited)) || approvedRestaurants[0];

  const firstSaleRestaurant = approvedRestaurants.find(
    r =>
      (Number(r.totalOrders) || 0) > 0 ||
      (Number(r.totalSales) || 0) > 0 ||
      transactionsList.some(
        tx =>
          (Number(tx.amount) || 0) > 0 &&
          (r.id === tx.restaurantId ||
            (r.customerId && r.customerId === tx.restaurantId) ||
            (r.mappedPurityId && r.mappedPurityId === tx.restaurantId))
      )
  );
  const hasFirstSale = Boolean(firstSaleRestaurant);

  let localApproved = false;
  try {
    localApproved =
      typeof window !== 'undefined' &&
      localStorage.getItem(`purit_bonus_approved_${downlineMgr.id}`) === 'true';
  } catch {
    localApproved = false;
  }

  const alreadyPersistedCredited =
    Boolean(downlineMgr.firstOrderBonusClaimed) ||
    mgrRestaurants.some(r => Boolean(r.referralBonusCredited)) ||
    localApproved;

  return {
    mgrRestaurants,
    approvedRestaurants,
    pendingCount,
    approvedOutlets,
    totalOutlets,
    hasApprovedRestaurant,
    hasFirstSale,
    alreadyPersistedCredited,
    isCredited: alreadyPersistedCredited || hasApprovedRestaurant,
    firstApprovedRestaurant,
    firstSaleRestaurant,
  };
};

// Deduplicate direct referral bonuses by referred manager ID (or unique transaction reference)
export const getDeduplicatedReferralBonusEntries = (
  referrer: Manager,
  managersList: Manager[],
  restaurantsList: RestaurantReferral[],
  salesTransactionsList: SalesTransaction[],
  walletTransactionsList: WalletTransaction[],
  perReferralBonus: number
): Map<string, number> => {
  const bonusBySourceKey = new Map<string, number>();
  const cleanRefCode = referrer.referralCode?.trim().toUpperCase();

  // 1. Qualified downline managers (strictly direct downlines, deduplicated by manager.id)
  if (perReferralBonus > 0) {
    getDirectlyReferredManagers(managersList, referrer).forEach(m => {
      if (getDownlineReferralBonusStatus(m, restaurantsList, salesTransactionsList).isCredited) {
        bonusBySourceKey.set(`mgr:${m.id}`, perReferralBonus);
      }
    });
  }

  // 2. Wallet ledger DIRECT_REFERRAL_BONUS rows mapped to the same canonical downline manager key
  walletTransactionsList.forEach(tx => {
    if (tx.category !== 'DIRECT_REFERRAL_BONUS') return;
    const amount = Number(tx.amount) || 0;
    if (amount <= 0) return;

    const refId = String(tx.referenceId || '').trim();
    const descLower = (tx.description || '').toLowerCase();

    const matchedDownline = managersList.find(m => {
      if (!m?.id || m.id === referrer.id) return false;
      if (refId && m.id === refId) return true;
      if (
        refId &&
        restaurantsList.some(
          r =>
            r.managerId === m.id &&
            (r.id === refId || r.customerId === refId || r.mappedPurityId === refId)
        )
      ) {
        return true;
      }
      if (m.referralCode && descLower.includes(m.referralCode.toLowerCase())) return true;
      if (m.name && m.name.trim().length >= 3 && descLower.includes(m.name.trim().toLowerCase())) {
        return true;
      }
      return false;
    });

    const key = matchedDownline ? `mgr:${matchedDownline.id}` : `ref:${refId || tx.id}`;
    if (!bonusBySourceKey.has(key)) {
      bonusBySourceKey.set(key, amount);
    }
  });

  return bonusBySourceKey;
};

export const computeDeduplicatedReferralBonus = (
  referrer: Manager,
  managersList: Manager[],
  restaurantsList: RestaurantReferral[],
  salesTransactionsList: SalesTransaction[],
  walletTransactionsList: WalletTransaction[],
  perReferralBonus: number
): number => {
  const entries = getDeduplicatedReferralBonusEntries(
    referrer,
    managersList,
    restaurantsList,
    salesTransactionsList,
    walletTransactionsList,
    perReferralBonus
  );
  let total = 0;
  entries.forEach(val => {
    total += val;
  });
  return total;
};

export const DEACTIVATED_MANAGER_MESSAGE =
  'Your account has been deactivated by Admin. Please contact support.';

export const isManagerRecordDeactivated = (row: any): boolean => {
  if (!row) return false;
  if (row.is_active === false || row.isActive === false) return true;
  const rawStatus = String(row.status || '').trim().toLowerCase();
  if (['deactivated', 'inactive', 'suspended', 'disabled', 'blocked'].includes(rawStatus)) {
    return true;
  }
  const rowId = String(row.id || '').trim();
  if (rowId && typeof window !== 'undefined') {
    try {
      const localStatus = String(localStorage.getItem(`purit_manager_status_${rowId}`) || '').trim().toLowerCase();
      if (['deactivated', 'inactive'].includes(localStatus)) {
        return true;
      }
    } catch {
      // Ignore storage error
    }
  }
  return false;
};

const mapManagerRecordStatus = (row: any): ManagerStatus => {
  if (row?.is_active === false || row?.isActive === false) return 'deactivated';
  const rawStatus = String(row?.status || '').trim().toLowerCase();
  if (rawStatus === 'inactive') return 'inactive';
  if (['deactivated', 'suspended', 'disabled', 'blocked'].includes(rawStatus)) return 'deactivated';
  const rowId = String(row?.id || '').trim();
  if (rowId && typeof window !== 'undefined') {
    try {
      const localStatus = String(localStorage.getItem(`purit_manager_status_${rowId}`) || '').trim().toLowerCase();
      if (localStatus === 'inactive') return 'inactive';
      if (localStatus === 'deactivated') return 'deactivated';
    } catch {
      // Ignore storage error
    }
  }
  return 'active';
};

const persistLocalManagerStatus = (managerId: string, status: ManagerStatus, phone?: string) => {
  if (typeof window === 'undefined' || !managerId) return;
  try {
    if (status === 'active') {
      localStorage.removeItem(`purit_manager_status_${managerId}`);
      if (phone) localStorage.removeItem(`purit_manager_status_phone_${normalizePhoneNumber(phone)}`);
    } else {
      localStorage.setItem(`purit_manager_status_${managerId}`, status);
      if (phone) localStorage.setItem(`purit_manager_status_phone_${normalizePhoneNumber(phone)}`, status);
    }
  } catch {
    // Ignore storage error
  }
};

// Normalize phone numbers consistently (+91 / 0 / spaces -> 10-digit Indian mobile when applicable)
export const normalizePhoneNumber = (identifier: string): string => {
  const digits = identifier.trim().replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
};

// Build candidate Supabase Auth emails to support legacy +91 / 0 prefixed accounts alongside normalized 10-digit ones
export const getAuthEmailCandidates = (identifier: string): string[] => {
  const trimmed = identifier.trim();
  if (!trimmed) return [];
  if (trimmed.includes('@')) {
    return [trimmed.toLowerCase()];
  }
  const normalized = normalizePhoneNumber(trimmed);
  const rawDigits = trimmed.replace(/\D/g, '');
  const candidates = new Set<string>();
  if (normalized) {
    candidates.add(`${normalized}@puritcircle.com`);
    if (normalized.length === 10) {
      candidates.add(`91${normalized}@puritcircle.com`);
      candidates.add(`0${normalized}@puritcircle.com`);
    }
  }
  if (rawDigits && rawDigits !== normalized) {
    candidates.add(`${rawDigits}@puritcircle.com`);
  }
  return Array.from(candidates);
};

// Helper to convert phone or email input into valid Supabase Auth email format
export const formatAuthEmail = (identifier: string): string => {
  const trimmed = identifier.trim();
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const cleanPhone = normalizePhoneNumber(trimmed);
  return `${cleanPhone}@puritcircle.com`;
};

// Helper mapping paths to screens and vice-versa
export const getPathForView = (role: Role, subView: string, isAuthenticated: boolean): string => {
  if (!isAuthenticated) return '/';
  if (role === 'admin') {
    switch (subView) {
      case 'overview': return '/adminoverview';
      case 'managers':
      case 'referrals': return '/adminmanagers';
      case 'restaurants': return '/adminrestaurants';
      case 'rewards-claims':
      case 'reward-config':
      case 'referral-rewards':
      case 'wallet':
      case 'claims': return '/adminrewards';
      case 'notifications': return '/adminnotifications';
      case 'settings': return '/adminsettings';
      case 'sales': return '/adminsales';
      default: return '/adminoverview';
    }
  } else {
    switch (subView) {
      case 'overview': return '/overview';
      case 'restaurants': return '/restaurants';
      case 'claim': return '/claims';
      case 'referrals': return '/referrals';
      case 'profile': return '/profile';
      case 'sales': return '/sales';
      case 'earnings': return '/earnings';
      case 'notifications': return '/notifications';
      default: return '/overview';
    }
  }
};

export const getViewForPath = (path: string): { role: Role; view: ManagerSubView | AdminSubView } | null => {
  const clean = path.toLowerCase().replace(/\/+$/, '') || '/';
  if (clean === '/adminoverview' || clean === '/admin') return { role: 'admin', view: 'overview' };
  if (clean === '/adminmanagers') return { role: 'admin', view: 'managers' };
  if (clean === '/adminrestaurants') return { role: 'admin', view: 'restaurants' };
  if (clean === '/adminrewards' || clean === '/adminclaims') return { role: 'admin', view: 'rewards-claims' };
  if (clean === '/adminnotifications') return { role: 'admin', view: 'notifications' };
  if (clean === '/adminsettings') return { role: 'admin', view: 'settings' };
  if (clean === '/adminsales') return { role: 'admin', view: 'sales' };

  if (clean === '/overview') return { role: 'manager', view: 'overview' };
  if (clean === '/restaurants') return { role: 'manager', view: 'restaurants' };
  if (clean === '/claims' || clean === '/claim') return { role: 'manager', view: 'claim' };
  if (clean === '/referrals') return { role: 'manager', view: 'referrals' };
  if (clean === '/profile') return { role: 'manager', view: 'profile' };
  if (clean === '/sales') return { role: 'manager', view: 'sales' };
  if (clean === '/earnings') return { role: 'manager', view: 'earnings' };
  if (clean === '/notifications') return { role: 'manager', view: 'notifications' };

  return null;
};

const VALID_MANAGER_VIEWS: ManagerSubView[] = [
  'overview',
  'restaurants',
  'sales',
  'earnings',
  'claim',
  'referrals',
  'notifications',
  'profile',
];

const VALID_ADMIN_VIEWS: AdminSubView[] = [
  'overview',
  'managers',
  'referrals',
  'restaurants',
  'sales',
  'rewards-claims',
  'reward-config',
  'referral-rewards',
  'wallet',
  'claims',
  'payouts',
  'notifications',
  'reports',
  'settings',
];

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Parse initial route from browser URL; root (/) never auto-opens Admin dashboard
  const initialRoute = typeof window !== 'undefined' ? getViewForPath(window.location.pathname) : null;
  const initialAdminSaved = typeof window !== 'undefined' ? localStorage.getItem('purit_admin_authenticated') === 'true' : false;
  const initialAdminActive = initialAdminSaved && initialRoute?.role === 'admin';

  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const clearAuthNotice = () => setAuthNotice(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return initialAdminActive;
  });
  const [isRewardsReady, setIsRewardsReady] = useState<boolean>(() => {
    return initialAdminActive;
  });
  const [role, setRole] = useState<Role>(() => {
    if (initialAdminActive) return 'admin';
    return 'manager';
  });
  const [managerSubView, setManagerSubView] = useState<ManagerSubView>(() => {
    if (initialRoute?.role === 'manager') return initialRoute.view as ManagerSubView;
    try {
      const saved = localStorage.getItem('purit_manager_subview') as ManagerSubView | null;
      if (saved && VALID_MANAGER_VIEWS.includes(saved)) return saved;
    } catch {
      // Ignore storage error
    }
    return 'overview';
  });
  const [isAddRestaurantModalOpen, setIsAddRestaurantModalOpen] = useState<boolean>(false);
  const [adminSubView, setAdminSubView] = useState<AdminSubView>(() => {
    if (initialRoute?.role === 'admin') return initialRoute.view as AdminSubView;
    try {
      const saved = localStorage.getItem('purit_admin_subview') as AdminSubView | null;
      if (saved && VALID_ADMIN_VIEWS.includes(saved)) return saved;
    } catch {
      // Ignore storage error
    }
    return 'overview';
  });
  const [claimsViewMode, setClaimsViewMode] = useState<'table' | 'pending-view'>('table');
  
  const EMPTY_MANAGER: Manager = {
    id: '',
    name: '',
    mobile: '',
    referralCode: '',
    referredByCode: '',
    registeredDate: new Date().toISOString().split('T')[0],
    status: 'active',
    referredRestaurantsCount: 0,
    totalSalesGenerated: 0,
    walletBalance: 0,
    totalRewardsEarned: 0,
    commissionRate: 10,
    firstOrderBonusClaimed: false,
  };

  const [currentManager, setCurrentManager] = useState<Manager>(EMPTY_MANAGER);
  const [allManagers, setAllManagers] = useState<Manager[]>([]);
  const [restaurants, setRestaurants] = useState<RestaurantReferral[]>([]);
  const [salesTransactions, setSalesTransactions] = useState<SalesTransaction[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [rewardItems] = useState<RewardItem[]>(REWARD_ITEMS);
  const [rewardClaims, setRewardClaims] = useState<RewardClaim[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [rewardRules] = useState<RewardRuleConfig[]>(REWARD_RULES);
  const [adminPasscode, setAdminPasscode] = useState<string>('risasi123');
  const [defaultCommissionRate, setDefaultCommissionRate] = useState<number>(10);
  const [minRedemptionThreshold, setMinRedemptionThreshold] = useState<number | null>(null);

  const loadStoredProductCommissions = (): ProductCommission[] => {
    try {
      const raw = localStorage.getItem('purit_product_commissions');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const [productCommissions, setProductCommissions] = useState<ProductCommission[]>(loadStoredProductCommissions);
  const [erpProducts, setErpProducts] = useState<ProductCommission[]>(loadStoredProductCommissions);
  const [restaurantRateHistory, setRestaurantRateHistory] = useState<RestaurantRateHistoryEntry[]>([]);
  const productCommissionsRef = useRef<ProductCommission[]>(productCommissions);
  const defaultCommissionRateRef = useRef<number>(defaultCommissionRate);
  const salesTransactionsRef = useRef<SalesTransaction[]>(salesTransactions);
  const referralBonusSyncInFlightRef = useRef<Set<string>>(new Set());
  const inFlightProfileLoadRef = useRef<Map<string, Promise<void>>>(new Map());

  useEffect(() => {
    productCommissionsRef.current = productCommissions;
  }, [productCommissions]);

  useEffect(() => {
    defaultCommissionRateRef.current = defaultCommissionRate;
  }, [defaultCommissionRate]);

  useEffect(() => {
    salesTransactionsRef.current = salesTransactions;
  }, [salesTransactions]);
  const [directReferralBonus, setDirectReferralBonus] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('purit_direct_referral_bonus');
      return saved !== null && !isNaN(parseFloat(saved)) ? Math.max(0, parseFloat(saved)) : 2000;
    } catch {
      return 2000;
    }
  });
  const [directReferralThreshold, setDirectReferralThreshold] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('purit_direct_referral_threshold');
      return saved !== null && !isNaN(parseFloat(saved)) ? Math.max(0, parseFloat(saved)) : 25000;
    } catch {
      return 25000;
    }
  });

  const extractTimestampFromId = (id?: string, createdAt?: string): number => {
    if (createdAt) {
      const parsed = Date.parse(createdAt);
      if (!isNaN(parsed)) return parsed;
    }
    const match = id?.match(/(?:cust|req)_(\d+)_/);
    return match ? parseInt(match[1], 10) : 0;
  };

  const resolveManagerIdentity = (
    managerId: string,
    explicitName?: string | null,
    explicitCode?: string | null,
    gstin?: string | null,
    managersList: Manager[] = allManagers
  ): { name: string; referralCode: string } => {
    const mgr =
      managersList.find(m => m.id === managerId) ||
      (managerId === currentManager.id ? currentManager : undefined);

    // Always prefer the canonical referral_code from circle_managers (matching Manager Management)
    if (mgr?.referralCode) {
      return {
        name: mgr.name || explicitName || 'Manager',
        referralCode: mgr.referralCode,
      };
    }

    let parsedName = explicitName || '';
    let parsedCode = explicitCode || '';
    if (gstin && gstin.includes('MGR:')) {
      const parts = gstin.split('MGR:')[1]?.split(':') || [];
      if (!parsedName && parts[0]) parsedName = parts[0];
      if (!parsedCode && parts[1]) parsedCode = parts[1];
    }

    if (mgr?.name || parsedName) {
      return {
        name: mgr?.name || parsedName,
        referralCode: parsedCode || '—',
      };
    }

    return { name: 'Manager', referralCode: parsedCode || '—' };
  };

  const isErpCustomerActive = (customerRow: any): boolean => {
    if (!customerRow) return false;
    const routeVal = String(customerRow.route ?? '').trim().toLowerCase();
    const statusVal = String(customerRow.status ?? '').trim().toLowerCase();
    if (['rejected', 'inactive', 'deactivated', 'deleted'].includes(routeVal)) return false;
    if (['inactive', 'deactivated', 'deleted'].includes(statusVal)) return false;
    if (customerRow.is_active === false || customerRow.isActive === false || customerRow.active === false) {
      return false;
    }
    if (customerRow.deleted_at || customerRow.deletedAt || customerRow.is_deleted === true || customerRow.isDeleted === true) {
      return false;
    }
    return true;
  };

  const resolveErpCustomerName = (customerRow: any): string => {
    if (!customerRow) return '';
    return String(
      customerRow.shopName ||
      customerRow.shop_name ||
      customerRow.name ||
      ''
    ).trim();
  };

  const findMatchingErpCustomer = (req: any, validCustomers: any[]): any | undefined => {
    const reqPurityCode = String(
      req.purity_customer_id || localStorage.getItem(`purit_converted_customer_${req.id}`) || ''
    )
      .trim()
      .toUpperCase();
    const reqPhone = normalizePhoneNumber(req.phone || '');

    return validCustomers.find((c: any) => {
      if (
        (req.erp_customer_id && c.id === req.erp_customer_id) ||
        (req.customer_id && c.id === req.customer_id) ||
        c.id === req.id
      ) {
        return true;
      }
      if (reqPurityCode) {
        if (c.id === reqPurityCode) return true;
        if (String(c.orgId || '').trim().toUpperCase() === reqPurityCode) return true;
        if (String(c.gstin || '').toUpperCase().includes(reqPurityCode)) return true;
      }
      if (reqPhone.length === 10) {
        const custPhone = normalizePhoneNumber(c.phone || '');
        if (custPhone === reqPhone) return true;
      }
      return false;
    });
  };

  const fetchErpPresenceMap = async (
    requestsData: any[],
    custError: any
  ): Promise<{
    erpActiveMap: Map<string, boolean>;
    erpNameMap: Map<string, string>;
    hasErpSnapshot: boolean;
  }> => {
    const erpActiveMap = new Map<string, boolean>();
    const erpNameMap = new Map<string, string>();
    const targetIds = requestsData
      .filter((r: any) => ['approved', 'active', 'deactivated'].includes(String(r.status || '').toLowerCase()))
      .map((r: any) => r.id)
      .filter(Boolean);

    if (targetIds.length > 0) {
      try {
        const { data: nameRows, error: nameRpcErr } = await supabase.rpc(
          'get_erp_customer_names_for_requests',
          { request_ids: targetIds }
        );
        if (!nameRpcErr && Array.isArray(nameRows)) {
          nameRows.forEach((row: { request_id?: string; erp_name?: string | null; erp_active?: boolean }) => {
            if (row?.request_id) {
              erpActiveMap.set(row.request_id, Boolean(row.erp_active));
              if (row.erp_name && row.erp_name.trim()) {
                erpNameMap.set(row.request_id, row.erp_name.trim());
              }
            }
          });
          return { erpActiveMap, erpNameMap, hasErpSnapshot: true };
        }
      } catch {
        // Fall through to legacy presence RPC
      }

      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('get_erp_active_customers_for_requests', {
          request_ids: targetIds,
        });
        if (!rpcErr && Array.isArray(rpcRows)) {
          rpcRows.forEach((row: { request_id?: string; erp_active?: boolean }) => {
            if (row?.request_id) {
              erpActiveMap.set(row.request_id, Boolean(row.erp_active));
            }
          });
          return { erpActiveMap, erpNameMap, hasErpSnapshot: true };
        }
      } catch {
        // Fallback to direct public.customers cross-check when RPC is not yet deployed
      }
    }

    return { erpActiveMap, erpNameMap, hasErpSnapshot: !custError };
  };

  const persistDeactivatedRequestsIfAdmin = async (
    requestsData: any[],
    mappedRestaurants: RestaurantReferral[]
  ) => {
    const isAdminLocal =
      typeof window !== 'undefined' && localStorage.getItem('purit_admin_authenticated') === 'true';
    if (!isAdminLocal) return;

    const toDeactivate = mappedRestaurants
      .filter(r => {
        if (r.status !== 'deactivated') return false;
        const raw = requestsData.find((req: any) => req.id === r.id);
        const rawStatus = String(raw?.status || '').toLowerCase();
        return rawStatus === 'approved' || rawStatus === 'active';
      })
      .map(r => r.id);

    if (toDeactivate.length > 0) {
      await supabase
        .from('circle_restaurant_requests')
        .update({ status: 'deactivated' })
        .in('id', toDeactivate);
    }
  };

  const mapRequestsAndCustomers = (
    requestsData: any[],
    customersData: any[],
    managersList: Manager[] = allManagers,
    erpOptions?: {
      erpActiveMap?: Map<string, boolean>;
      erpNameMap?: Map<string, string>;
      hasErpSnapshot?: boolean;
      scopeManagerIds?: Set<string>;
    }
  ): RestaurantReferral[] => {
    const validCustomers = customersData.filter(
      (c: any) => c.route !== 'manager_account' && c.shopName !== '[MANAGER_CREDENTIALS]'
    );
    const customersById = new Map<string, any>();
    validCustomers.forEach((c: any) => customersById.set(c.id, c));

    const matchedCustomerIds = new Set<string>();
    const mapped: RestaurantReferral[] = [];

    requestsData.forEach((req: any) => {
      const linkedCustomer =
        (req.erp_customer_id ? customersById.get(req.erp_customer_id) : undefined) ||
        (req.customer_id ? customersById.get(req.customer_id) : undefined) ||
        customersById.get(req.id) ||
        findMatchingErpCustomer(req, validCustomers);

      if (linkedCustomer) {
        matchedCustomerIds.add(linkedCustomer.id);
      }

      const statusRaw = String(req.status || 'pending').toLowerCase();
      const isRejected = statusRaw === 'rejected';
      const isDbDeactivated = statusRaw === 'deactivated';
      const isDbApproved = statusRaw === 'approved' || statusRaw === 'active';

      const erpMapEntry = erpOptions?.erpActiveMap?.has(req.id)
        ? erpOptions.erpActiveMap.get(req.id)
        : undefined;
      const hasLinkedActiveCustomer =
        erpMapEntry !== undefined
          ? erpMapEntry
          : Boolean(linkedCustomer && isErpCustomerActive(linkedCustomer));

      let currentStatus: RestaurantStatus;
      if (isRejected) {
        currentStatus = 'rejected';
      } else if (isDbDeactivated) {
        currentStatus = erpOptions?.hasErpSnapshot && hasLinkedActiveCustomer ? 'active' : 'deactivated';
      } else if (isDbApproved) {
        if (erpOptions?.hasErpSnapshot && !hasLinkedActiveCustomer) {
          currentStatus = 'deactivated';
          try {
            localStorage.setItem(`purit_restaurant_status_${req.id}`, 'deactivated');
          } catch {
            // Ignore storage errors
          }
        } else {
          currentStatus = 'active';
        }
      } else {
        currentStatus = 'pending';
      }

      const isMappedOrApproved = currentStatus === 'active' || currentStatus === 'deactivated';

      const monthlySales = 0;
      const totalSales = 0;
      const totalRewardsGenerated = 0;

      const mgr = resolveManagerIdentity(
        req.manager_id,
        req.manager_name,
        req.manager_referral_code,
        linkedCustomer?.gstin,
        managersList
      );

      const puritIdFromGstin = linkedCustomer?.gstin?.match(/PUR-[A-Z0-9-]+/)?.[0];
      const resolvedPurityId =
        req.purity_customer_id ||
        puritIdFromGstin ||
        localStorage.getItem(`purit_converted_customer_${req.id}`) ||
        undefined;

      const ts = extractTimestampFromId(req.id, req.created_at);
      const dateStr = ts > 0
        ? new Date(ts).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      const erpResolvedName =
        resolveErpCustomerName(linkedCustomer) ||
        (erpOptions?.erpNameMap?.get(req.id) || '').trim();

      const {
        cleanRemarks,
        personalPercentage: remarksPersonalPct,
        productPercentages: remarksProductPcts,
      } = extractRatesFromRemarks(req.remarks);

      let storedPersonalPct: number | null = null;
      const dbPctRaw =
        req.personal_percentage ?? linkedCustomer?.personal_percentage ?? remarksPersonalPct;
      if (dbPctRaw !== null && dbPctRaw !== undefined && dbPctRaw !== '' && Number.isFinite(Number(dbPctRaw))) {
        storedPersonalPct = Number(dbPctRaw);
      } else {
        try {
          const localPct = localStorage.getItem(`purit_rest_pct_${req.id}`);
          if (localPct !== null && localPct !== '' && Number.isFinite(Number(localPct))) {
            storedPersonalPct = Number(localPct);
          }
        } catch {
          // Ignore storage error
        }
      }

      const storedProductPcts = parseStoredProductPercentages(
        [
          req.product_percentages,
          linkedCustomer?.product_percentages,
          req.product_rates,
          linkedCustomer?.product_rates,
          remarksProductPcts,
        ],
        [req.id, linkedCustomer?.id, req.customer_id]
      );

      mapped.push({
        id: req.id,
        managerId: req.manager_id,
        managerName: mgr.name,
        managerReferralCode: mgr.referralCode,
        restaurantName: erpResolvedName || req.shop_name || req.name || 'Unnamed Restaurant',
        ownerName: req.owner_name || req.contact_person || req.name || '',
        contactPerson: req.contact_person || req.owner_name || req.name || '',
        mobile: req.phone || linkedCustomer?.phone || '',
        email: req.email || linkedCustomer?.email || '',
        address: req.address || linkedCustomer?.address || '',
        city: req.city || 'Kochi',
        state: req.state || 'Kerala',
        pinCode: req.pin_code || '',
        gstNumber: req.gst_number || undefined,
        category: (req.category || 'Casual Dining') as RestaurantReferral['category'],
        remarks: cleanRemarks,
        rejectionReason: req.rejection_reason || undefined,
        status: currentStatus,
        monthlySales,
        totalSales,
        totalRewardsGenerated,
        totalOrders: 0,
        totalUnitsSold: 0,
        customerId: linkedCustomer?.id || req.customer_id || req.purity_customer_id || undefined,
        referrerManagerId: req.referrer_manager_id || undefined,
        referrerManagerName: req.referrer_manager_name || undefined,
        referrerReferralCode: req.referrer_referral_code || undefined,
        forwardedByReferrer: Boolean(req.forwarded_by_referrer),
        forwardedAt: req.forwarded_at || undefined,
        referralBonusCredited: Boolean(req.referral_bonus_credited),
        referralBonusAmount: Number(req.referral_bonus_amount) || 0,
        submissionDate: dateStr,
        mappedPurityId: isMappedOrApproved ? resolvedPurityId : undefined,
        personalPercentage: storedPersonalPct,
        productPercentages: storedProductPcts,
        personalPercentageUpdatedAt: req.personal_percentage_updated_at || undefined,
      });
    });

    // Include any pre-existing Purit customers directly in public.customers not linked to a request row
    validCustomers.forEach((c: any) => {
      if (matchedCustomerIds.has(c.id)) return;
      if (erpOptions?.scopeManagerIds && !erpOptions.scopeManagerIds.has(c.circle_manager_id)) return;
      if (!c.circle_manager_id && !c.gstin?.includes('MGR:')) return;

      const savedStatus = localStorage.getItem(`purit_restaurant_status_${c.id}`);
      const puritIdFromGstin = c.gstin?.match(/PUR-[A-Z0-9-]+/)?.[0];
      const savedPuritId = localStorage.getItem(`purit_converted_customer_${c.id}`);
      const resolvedPurityId = puritIdFromGstin || savedPuritId || (c.orgId?.startsWith('PUR-') ? c.orgId : undefined);

      const isErpActive = isErpCustomerActive(c);
      const isRejected = c.route === 'rejected' || savedStatus === 'rejected';
      const isPending = c.route === 'pending' && !resolvedPurityId && savedStatus !== 'active';
      const currentStatus: RestaurantStatus = !isErpActive
        ? 'deactivated'
        : isRejected
          ? 'rejected'
          : isPending
            ? 'pending'
            : 'active';
      const isMappedOrApproved = currentStatus === 'active' || currentStatus === 'deactivated';

      const monthlySales = 0;
      const totalSales = 0;
      const totalRewardsGenerated = 0;

      const mgr = resolveManagerIdentity(c.circle_manager_id, null, null, c.gstin, managersList);
      const ts = extractTimestampFromId(c.id, c.created_at);
      const dateStr = ts > 0
        ? new Date(ts).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      let custPersonalPct: number | null = null;
      if (c.personal_percentage !== null && c.personal_percentage !== undefined && c.personal_percentage !== '' && Number.isFinite(Number(c.personal_percentage))) {
        custPersonalPct = Number(c.personal_percentage);
      } else {
        try {
          const localPct = localStorage.getItem(`purit_rest_pct_${c.id}`);
          if (localPct !== null && localPct !== '' && Number.isFinite(Number(localPct))) {
            custPersonalPct = Number(localPct);
          }
        } catch {
          // Ignore storage error
        }
      }

      const custProductPcts = parseStoredProductPercentages(
        [c.product_percentages, c.product_rates],
        [c.id]
      );

      mapped.push({
        id: c.id,
        managerId: c.circle_manager_id,
        managerName: mgr.name,
        managerReferralCode: mgr.referralCode,
        restaurantName: c.shopName || c.name || 'Unnamed Restaurant',
        ownerName: c.name || '',
        contactPerson: c.name || '',
        mobile: c.phone || '',
        email: c.email || '',
        address: c.address || '',
        city: 'Kochi',
        state: 'Kerala',
        pinCode: '',
        category: 'Casual Dining',
        status: currentStatus,
        monthlySales,
        totalSales,
        totalRewardsGenerated,
        totalOrders: 0,
        totalUnitsSold: 0,
        customerId: c.id,
        submissionDate: dateStr,
        mappedPurityId: isMappedOrApproved ? resolvedPurityId : undefined,
        personalPercentage: custPersonalPct,
        productPercentages: custProductPcts,
      });
    });

    mapped.sort((a, b) => extractTimestampFromId(b.id, b.submissionDate) - extractTimestampFromId(a.id, a.submissionDate));
    return mapped;
  };

  // Parse raw line items from a public.sales record resiliently across Purit ERP shapes
  const extractRawSaleItems = (sale: any): any[] => {
    const candidate = sale.items ?? sale.lineItems ?? sale.products ?? sale.orderItems ?? sale.cart;
    if (Array.isArray(candidate)) return candidate;
    if (typeof candidate === 'string') {
      try {
        const parsed = JSON.parse(candidate);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Ignore malformed JSON
      }
    }
    if (sale.itemId || sale.productId || sale.itemName || sale.productName) {
      return [
        {
          itemId: sale.itemId || sale.productId,
          name: sale.itemName || sale.productName,
          quantity: sale.quantity ?? sale.qty ?? 1,
          price: sale.unitPrice ?? sale.price ?? sale.rate,
          total: sale.totalAmount ?? sale.total ?? sale.amount,
        },
      ];
    }
    return [];
  };

  const resolveProductCommissionPercent = (
    productId: string | undefined,
    productName: string | undefined,
    fallbackRate: number,
    rulesList: ProductCommission[] = productCommissionsRef.current
  ): number => {
    const normId = String(productId || '').trim();
    const normName = String(productName || '').trim().toLowerCase();
    const activeRules = (rulesList || []).filter(r => r.isActive !== false);

    if (normId) {
      const byId = activeRules.find(r => r.productId && r.productId.trim() === normId);
      if (byId && Number.isFinite(Number(byId.commissionPercent))) {
        return Number(byId.commissionPercent);
      }
    }

    if (normName) {
      const byName = activeRules.find(
        r => r.productName && r.productName.trim().toLowerCase() === normName
      );
      if (byName && Number.isFinite(Number(byName.commissionPercent))) {
        return Number(byName.commissionPercent);
      }
    }

    return Number.isFinite(fallbackRate) ? fallbackRate : 10;
  };

  const recalculateTransactionWithRules = (
    tx: SalesTransaction,
    fallbackRate: number,
    rulesList: ProductCommission[] = productCommissionsRef.current
  ): SalesTransaction => {
    // Immutable historical rate snapshots: never recalculate past snapshotted sales/rewards
    if (tx.isRateSnapshotted) {
      return tx;
    }

    const items = (tx.items || []).map(item => {
      const pct = resolveProductCommissionPercent(
        item.productId,
        item.productName,
        fallbackRate,
        rulesList
      );
      const rewardAmount = Math.round((Number(item.totalAmount) || 0) * (pct / 100));
      return {
        ...item,
        commissionPercent: pct,
        rewardAmount,
      };
    });

    const itemsTotal = items.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
    const itemsRewardSum = items.reduce((sum, it) => sum + (it.rewardAmount ?? 0), 0);
    const txReward =
      items.length > 0 && itemsTotal > 0
        ? itemsRewardSum
        : Math.round((Number(tx.amount) || 0) * (fallbackRate / 100));

    return {
      ...tx,
      items,
      rewardAmount: txReward,
    };
  };

  const persistProductCommissionsLocal = (rules: ProductCommission[]) => {
    try {
      localStorage.setItem('purit_product_commissions', JSON.stringify(rules));
    } catch {
      // Ignore storage quota errors
    }
  };

  const mapDbProductCommissionRow = (row: any): ProductCommission => ({
    id: String(row.id || `pcomm_${row.product_id || Date.now()}`),
    productId: String(row.product_id || row.id || ''),
    productName: String(row.product_name || 'Purit Product'),
    sku: row.sku ? String(row.sku) : undefined,
    category: row.category ? String(row.category) : 'Hygiene Supplies',
    unitPrice: Number(row.unit_price) || 0,
    commissionPercent: Number.isFinite(Number(row.commission_percent))
      ? Number(row.commission_percent)
      : defaultCommissionRateRef.current ?? 10,
    isActive: row.is_active !== false,
    isConfigured: true,
    isCustom: String(row.product_id || '').startsWith('custom_'),
    updatedAt: row.updated_at || undefined,
  });

  const buildMergedErpCatalog = (
    erpItemsRows: any[],
    configuredRules: ProductCommission[],
    fallbackRate: number
  ): ProductCommission[] => {
    const ruleById = new Map<string, ProductCommission>();
    const ruleByName = new Map<string, ProductCommission>();
    configuredRules.forEach(rule => {
      if (rule.productId) ruleById.set(rule.productId.trim(), rule);
      if (rule.productName) ruleByName.set(rule.productName.trim().toLowerCase(), rule);
    });

    const matchedRuleIds = new Set<string>();
    const merged: ProductCommission[] = erpItemsRows
      .filter(item => item && (item.name || item.itemName || item.item_name || item.title))
      .map((item: any) => {
        const productId = String(item.id || '');
        const productName = String(
          item.name || item.itemName || item.item_name || item.title || 'Purit Product'
        ).trim();
        const matchedRule =
          (productId ? ruleById.get(productId) : undefined) ||
          ruleByName.get(productName.toLowerCase());
        if (matchedRule) {
          matchedRuleIds.add(matchedRule.id);
        }

        const sku = item.sku || item.itemCode || item.item_code || item.code || matchedRule?.sku || undefined;
        const category = item.category || item.itemCategory || matchedRule?.category || 'Hygiene Supplies';
        const unitPrice =
          Number(item.price ?? item.sellingPrice ?? item.selling_price ?? item.rate ?? matchedRule?.unitPrice ?? 0) || 0;

        return {
          id: matchedRule?.id || `pcomm_${productId || productName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          productId: productId || matchedRule?.productId || '',
          productName,
          sku: sku ? String(sku) : undefined,
          category: String(category),
          unitPrice,
          commissionPercent: matchedRule ? matchedRule.commissionPercent : fallbackRate,
          isActive: matchedRule ? matchedRule.isActive : true,
          isConfigured: Boolean(matchedRule),
          isCustom: false,
          updatedAt: matchedRule?.updatedAt,
        };
      });

    configuredRules.forEach(rule => {
      if (!matchedRuleIds.has(rule.id)) {
        merged.push({
          ...rule,
          isConfigured: true,
          isCustom: true,
        });
      }
    });

    merged.sort((a, b) => a.productName.localeCompare(b.productName));
    return merged;
  };

  const reapplyCommissionsToState = (
    rulesList: ProductCommission[],
    fallbackOverride?: number
  ) => {
    const baseFallback = fallbackOverride ?? defaultCommissionRateRef.current ?? 10;
    const managerFallbackMap = new Map<string, number>();
    allManagers.forEach(m => {
      managerFallbackMap.set(m.id, m.commissionRate ?? baseFallback);
    });
    if (currentManager?.id) {
      managerFallbackMap.set(currentManager.id, currentManager.commissionRate ?? baseFallback);
    }

    const nextTransactions = salesTransactionsRef.current.map(tx =>
      recalculateTransactionWithRules(
        tx,
        managerFallbackMap.get(tx.managerId) ?? baseFallback,
        rulesList
      )
    );
    salesTransactionsRef.current = nextTransactions;
    setSalesTransactions(nextTransactions);

    const rewardsByRestId = new Map<string, number>();
    nextTransactions.forEach(tx => {
      rewardsByRestId.set(
        tx.restaurantId,
        (rewardsByRestId.get(tx.restaurantId) || 0) + (Number(tx.rewardAmount) || 0)
      );
    });

    setRestaurants(prevRest =>
      prevRest.map(r => {
        const restReward =
          rewardsByRestId.get(r.id) ?? (r.customerId ? rewardsByRestId.get(r.customerId) : undefined);
        return restReward !== undefined ? { ...r, totalRewardsGenerated: restReward } : r;
      })
    );

    setAllManagers(prevMgrs =>
      prevMgrs.map(m => {
        const rate = m.commissionRate ?? baseFallback;
        const mgrTxs = nextTransactions.filter(tx => tx.managerId === m.id);
        if (mgrTxs.length === 0) return m;
        const gross = mgrTxs.reduce((s, tx) => s + (Number(tx.rewardAmount) || 0), 0);
        const redeemed = rewardClaims
          .filter(
            c =>
              c.managerId === m.id &&
              (c.status === 'completed' || c.status === 'approved' || c.status === 'pending')
          )
          .reduce((sum, c) => sum + (Number(c.requiredAmount) || 0), 0);
        return {
          ...m,
          commissionRate: rate,
          totalRewardsEarned: Math.round(gross),
          walletBalance: Math.max(0, Math.round(gross) - redeemed),
        };
      })
    );

    setCurrentManager(prev => {
      if (!prev?.id) return prev;
      const rate = prev.commissionRate ?? baseFallback;
      const mgrTxs = nextTransactions.filter(tx => tx.managerId === prev.id);
      if (mgrTxs.length === 0) return prev;
      const gross = mgrTxs.reduce((s, tx) => s + (Number(tx.rewardAmount) || 0), 0);
      const redeemedTotal = rewardClaims
        .filter(
          c =>
            c.managerId === prev.id &&
            (c.status === 'completed' || c.status === 'approved' || c.status === 'pending')
        )
        .reduce((sum, c) => sum + (Number(c.requiredAmount) || 0), 0);
      const bonusEarned = Math.max(
        Number(prev.referralBonusEarned) || 0,
        computeEarnedReferralBonusFromDownlines(
          prev,
          allManagers,
          restaurants,
          directReferralBonus || 2000,
          nextTransactions
        )
      );
      const combinedRewards = Math.round(gross) + bonusEarned;
      return {
        ...prev,
        commissionRate: rate,
        referralBonusEarned: bonusEarned,
        totalRewardsEarned: combinedRewards,
        walletBalance: Math.max(0, combinedRewards - redeemedTotal),
      };
    });
  };

  const refreshProductCommissions = async (): Promise<ProductCommission[]> => {
    try {
      const [itemsRes, rulesRes] = await Promise.all([
        supabase.from('items').select('*'),
        supabase
          .from('circle_product_commissions')
          .select('*')
          .order('product_name', { ascending: true }),
      ]);

      const dbRules: ProductCommission[] = !rulesRes.error && rulesRes.data
        ? rulesRes.data.map(mapDbProductCommissionRow)
        : loadStoredProductCommissions();

      if (rulesRes.error) {
        console.warn('circle_product_commissions lookup note:', rulesRes.error.message);
      }

      const erpItemsRows = !itemsRes.error && itemsRes.data ? itemsRes.data : [];
      if (itemsRes.error) {
        console.warn('Could not load Purit ERP items catalog:', itemsRes.error.message);
      }

      const fallbackRate = defaultCommissionRateRef.current ?? 10;
      const mergedCatalog = buildMergedErpCatalog(erpItemsRows, dbRules, fallbackRate);

      productCommissionsRef.current = dbRules;
      setProductCommissions(dbRules);
      setErpProducts(mergedCatalog);
      persistProductCommissionsLocal(dbRules);
      reapplyCommissionsToState(dbRules, fallbackRate);

      return mergedCatalog;
    } catch (err) {
      console.warn('Error refreshing product commissions:', err);
      return erpProducts;
    }
  };

  const saveProductCommission = async (
    product: Partial<ProductCommission> & { productName: string },
    commissionPercent: number,
    isActive: boolean = true
  ): Promise<{ success: boolean; persistedToDb: boolean; message: string }> => {
    const cleanName = product.productName.trim();
    if (!cleanName) {
      return { success: false, persistedToDb: false, message: 'Product name is required.' };
    }

    const sanitizedPercent = Math.max(0, Math.min(100, Math.round((Number(commissionPercent) || 0) * 100) / 100));
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'product';
    const normalizedProductId =
      (product.productId || '').trim() || `custom_${slug}_${Date.now().toString(36)}`;
    const normalizedId =
      (product.id || '').trim() || `pcomm_${normalizedProductId}`;
    const nowIso = new Date().toISOString();

    const updatedRule: ProductCommission = {
      id: normalizedId,
      productId: normalizedProductId,
      productName: cleanName,
      sku: product.sku?.trim() || undefined,
      category: product.category?.trim() || 'Hygiene Supplies',
      unitPrice: Number(product.unitPrice) || 0,
      commissionPercent: sanitizedPercent,
      isActive,
      isConfigured: true,
      isCustom: product.isCustom ?? normalizedProductId.startsWith('custom_'),
      updatedAt: nowIso,
    };

    const nextRules = [
      ...productCommissionsRef.current.filter(
        r =>
          r.id !== updatedRule.id &&
          r.productId !== updatedRule.productId &&
          r.productName.trim().toLowerCase() !== cleanName.toLowerCase()
      ),
      updatedRule,
    ].sort((a, b) => a.productName.localeCompare(b.productName));

    productCommissionsRef.current = nextRules;
    setProductCommissions(nextRules);
    persistProductCommissionsLocal(nextRules);

    setErpProducts(prev => {
      const existingIdx = prev.findIndex(
        p =>
          (p.productId && p.productId === updatedRule.productId) ||
          p.id === updatedRule.id ||
          p.productName.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          ...updatedRule,
          isConfigured: true,
        };
        return copy;
      }
      return [...prev, updatedRule].sort((a, b) => a.productName.localeCompare(b.productName));
    });

    reapplyCommissionsToState(nextRules);

    try {
      const payload = {
        id: updatedRule.id,
        product_id: updatedRule.productId,
        product_name: updatedRule.productName,
        sku: updatedRule.sku || null,
        category: updatedRule.category || null,
        unit_price: updatedRule.unitPrice ?? 0,
        commission_percent: updatedRule.commissionPercent,
        is_active: updatedRule.isActive,
        updated_at: nowIso,
      };

      const { error } = await supabase
        .from('circle_product_commissions')
        .upsert(payload, { onConflict: 'product_id' });

      if (error) {
        console.warn('Could not persist product commission to Supabase yet:', error.message);
        return {
          success: true,
          persistedToDb: false,
          message: `${cleanName} set to ${sanitizedPercent}% (saved locally; run SQL migration in Supabase to sync across devices).`,
        };
      }

      return {
        success: true,
        persistedToDb: true,
        message: `${cleanName} commission saved at ${sanitizedPercent}%.`,
      };
    } catch (err: any) {
      return {
        success: true,
        persistedToDb: false,
        message: `${cleanName} set to ${sanitizedPercent}% locally (${err?.message || 'offline'}).`,
      };
    }
  };

  const addCustomProductCommission = async (input: {
    productName: string;
    sku?: string;
    category?: string;
    unitPrice?: number;
    commissionPercent: number;
  }): Promise<{ success: boolean; persistedToDb: boolean; message: string }> => {
    const cleanName = input.productName.trim();
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom';
    const customProductId = `custom_${slug}_${Date.now().toString(36)}`;
    return saveProductCommission(
      {
        id: `pcomm_${customProductId}`,
        productId: customProductId,
        productName: cleanName,
        sku: input.sku,
        category: input.category || 'Hygiene Supplies',
        unitPrice: Number(input.unitPrice) || 0,
        isCustom: true,
      },
      input.commissionPercent,
      true
    );
  };

  // Fetch live restaurant sales from public.sales & resolve item details from public.items
  const fetchLiveRestaurantSales = async (
    requestsData: any[],
    customersData: any[],
    mappedRestaurants: RestaurantReferral[]
  ): Promise<{ restaurantsWithSales: RestaurantReferral[]; transactions: SalesTransaction[] }> => {
    try {
      const approvedRestLookup = new Map<string, RestaurantReferral>();
      const customerIdsSet = new Set<string>();

      mappedRestaurants.forEach(r => {
        if (r.status === 'active' || r.status === 'approved') {
          if (r.customerId) {
            customerIdsSet.add(r.customerId);
            approvedRestLookup.set(r.customerId, r);
          }
          if (r.mappedPurityId) {
            customerIdsSet.add(r.mappedPurityId);
            approvedRestLookup.set(r.mappedPurityId, r);
          }
          if (r.id.startsWith('cust_')) {
            customerIdsSet.add(r.id);
            approvedRestLookup.set(r.id, r);
          }
        }
      });

      customersData.forEach((c: any) => {
        if (
          c.route === 'manager_account' ||
          c.shopName === '[MANAGER_CREDENTIALS]' ||
          c.route === 'pending' ||
          c.route === 'rejected'
        ) {
          return;
        }
        if (c.id) {
          customerIdsSet.add(c.id);
          if (!approvedRestLookup.has(c.id)) {
            const match = mappedRestaurants.find(r => r.customerId === c.id || r.id === c.id);
            if (match) approvedRestLookup.set(c.id, match);
          }
        }
      });

      requestsData.forEach((req: any) => {
        const st = String(req.status || '').toLowerCase();
        if (st !== 'approved' && st !== 'active') return;
        const match = mappedRestaurants.find(r => r.id === req.id);
        [req.customer_id, req.purity_customer_id].filter(Boolean).forEach((cid: string) => {
          customerIdsSet.add(cid);
          if (match && !approvedRestLookup.has(cid)) {
            approvedRestLookup.set(cid, match);
          }
        });
      });

      const customerIds = Array.from(customerIdsSet);
      if (customerIds.length === 0) {
        return { restaurantsWithSales: mappedRestaurants, transactions: [] };
      }

      const { data: salesData, error: salesError } = await supabase
        .from('sales')
        .select('*')
        .in('customerId', customerIds);

      if (salesError) {
        console.warn('Error fetching live sales from public.sales:', salesError.message);
        return { restaurantsWithSales: mappedRestaurants, transactions: [] };
      }

      if (!salesData || salesData.length === 0) {
        return { restaurantsWithSales: mappedRestaurants, transactions: [] };
      }

      // Collect referenced item IDs to resolve names/categories/prices from public.items
      const itemIdsSet = new Set<string>();
      salesData.forEach((sale: any) => {
        extractRawSaleItems(sale).forEach((rawItem: any) => {
          const itemId = rawItem?.itemId || rawItem?.productId || rawItem?.id;
          if (itemId && typeof itemId === 'string') {
            itemIdsSet.add(itemId);
          }
        });
      });

      const itemsById = new Map<string, any>();
      if (itemIdsSet.size > 0) {
        const { data: itemsData, error: itemsError } = await supabase
          .from('items')
          .select('*')
          .in('id', Array.from(itemIdsSet));

        if (itemsError) {
          console.warn('Could not resolve item names from public.items:', itemsError.message);
        } else if (itemsData) {
          itemsData.forEach((item: any) => {
            if (item?.id) itemsById.set(item.id, item);
          });
        }
      }

      const customersById = new Map<string, any>();
      customersData.forEach((c: any) => {
        if (c?.id) customersById.set(c.id, c);
      });

      const activeProductRules = productCommissionsRef.current;
      const globalFallbackRate = defaultCommissionRateRef.current ?? 10;

      // Load immutable historical rate snapshots from Supabase + local cache
      const saleIds = salesData
        .map((s: any) => String(s.id || '').trim())
        .filter(Boolean);

      type SaleSnapshotRecord = {
        sale_id: string;
        restaurant_id?: string;
        customer_id?: string;
        sale_amount: number;
        commission_percentage: number;
        reward_amount: number;
        item_snapshots?: any[];
        sale_created_at?: string;
      };

      const snapshotMap = new Map<string, SaleSnapshotRecord>();
      try {
        const rawLocalSnaps = localStorage.getItem('purit_sale_reward_snapshots_v1');
        if (rawLocalSnaps) {
          const parsedLocal = JSON.parse(rawLocalSnaps);
          if (parsedLocal && typeof parsedLocal === 'object') {
            Object.entries(parsedLocal).forEach(([k, v]: [string, any]) => {
              if (v && typeof v === 'object') snapshotMap.set(k, v as SaleSnapshotRecord);
            });
          }
        }
      } catch {
        // Ignore storage parse error
      }

      if (saleIds.length > 0) {
        try {
          const { data: dbSnapshots, error: snapErr } = await supabase
            .from('circle_sales_reward_snapshots')
            .select('*')
            .in('sale_id', saleIds);
          if (!snapErr && Array.isArray(dbSnapshots)) {
            dbSnapshots.forEach((snap: any) => {
              if (snap?.sale_id) {
                snapshotMap.set(String(snap.sale_id), {
                  sale_id: String(snap.sale_id),
                  restaurant_id: snap.restaurant_id || undefined,
                  customer_id: snap.customer_id || undefined,
                  sale_amount: Number(snap.sale_amount) || 0,
                  commission_percentage: Number(snap.commission_percentage) || 0,
                  reward_amount: Number(snap.reward_amount) || 0,
                  item_snapshots: Array.isArray(snap.item_snapshots) ? snap.item_snapshots : undefined,
                  sale_created_at: snap.sale_created_at || undefined,
                });
              }
            });
          }
        } catch {
          // Graceful fallback if table hasn't been created yet
        }
      }

      const newSnapshotsToPersist: SaleSnapshotRecord[] = [];

      const liveTransactions: SalesTransaction[] = salesData.map((sale: any) => {
        const saleId = String(sale.id || `SALE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
        const saleCustId = sale.customerId || '';
        const matchedRest = approvedRestLookup.get(saleCustId);
        const matchedCust = customersById.get(saleCustId);
        const resolvedMgrId = matchedRest?.managerId || matchedCust?.circle_manager_id || currentManager.id;
        const matchedMgr =
          allManagers.find(m => m.id === resolvedMgrId) ||
          (currentManager.id === resolvedMgrId ? currentManager : undefined);
        const mgrFallbackRate = matchedMgr?.commissionRate ?? globalFallbackRate;
        const hasPersonalRestRate =
          matchedRest?.personalPercentage !== null &&
          matchedRest?.personalPercentage !== undefined &&
          Number.isFinite(Number(matchedRest.personalPercentage));
        const activeRestRate = hasPersonalRestRate
          ? Number(matchedRest!.personalPercentage)
          : mgrFallbackRate;

        const rawTimestamp = String(sale.createdAt || sale.created_at || sale.saleDate || sale.date || new Date().toISOString());
        const dateStr = rawTimestamp.includes('T') ? rawTimestamp.split('T')[0] : rawTimestamp.slice(0, 10);
        const restaurantName =
          resolveErpCustomerName(matchedCust) ||
          matchedRest?.restaurantName ||
          sale.customerName ||
          'Approved Restaurant';

        const existingSnapshot = snapshotMap.get(saleId);
        if (existingSnapshot) {
          const snapItems: ProductSale[] = Array.isArray(existingSnapshot.item_snapshots) && existingSnapshot.item_snapshots.length > 0
            ? existingSnapshot.item_snapshots.map((it: any, idx: number) => ({
                productId: String(it.productId || `item_${idx}`),
                productName: String(it.productName || 'Purit Product'),
                category: String(it.category || 'Hygiene Supplies'),
                unitsSold: Number(it.unitsSold) || 0,
                unitPrice: Number(it.unitPrice) || 0,
                totalAmount: Number(it.totalAmount) || 0,
                commissionPercent: Number.isFinite(Number(it.commissionPercent))
                  ? Number(it.commissionPercent)
                  : existingSnapshot.commission_percentage,
                rewardAmount: Number.isFinite(Number(it.rewardAmount))
                  ? Number(it.rewardAmount)
                  : Math.round((Number(it.totalAmount) || 0) * (existingSnapshot.commission_percentage / 100)),
              }))
            : extractRawSaleItems(sale).map((rawItem: any, idx: number) => {
                const itemId = String(rawItem?.itemId || rawItem?.productId || rawItem?.id || `item_${idx}`);
                const catalogItem = itemsById.get(itemId);
                const unitsSold = Number(rawItem?.quantity ?? rawItem?.qty ?? rawItem?.unitsSold ?? rawItem?.count ?? 1) || 0;
                const unitPrice = Number(
                  rawItem?.unitPrice ?? rawItem?.price ?? rawItem?.rate ?? catalogItem?.price ?? catalogItem?.sellingPrice ?? 0
                ) || 0;
                const lineTotal = Number(rawItem?.total ?? rawItem?.totalAmount ?? rawItem?.amount ?? 0) || Math.round(unitsSold * unitPrice);
                const resolvedProductName =
                  catalogItem?.name ||
                  catalogItem?.itemName ||
                  catalogItem?.title ||
                  rawItem?.productName ||
                  rawItem?.itemName ||
                  rawItem?.name ||
                  'Purit Product';
                const pct = existingSnapshot.commission_percentage;
                return {
                  productId: itemId,
                  productName: resolvedProductName,
                  category: catalogItem?.category || rawItem?.category || 'Hygiene Supplies',
                  unitsSold,
                  unitPrice,
                  totalAmount: lineTotal,
                  commissionPercent: pct,
                  rewardAmount: Math.round(lineTotal * (pct / 100)),
                };
              });

          const snapTotal =
            Number(sale.totalAmount ?? sale.total ?? sale.grandTotal ?? sale.netTotal ?? sale.amount ?? 0) ||
            existingSnapshot.sale_amount ||
            snapItems.reduce((s, it) => s + it.totalAmount, 0);

          return {
            id: saleId,
            invoiceNumber: sale.invoiceNumber || sale.invoiceNo || sale.billNo || sale.orderNumber || undefined,
            restaurantId: matchedRest?.id || saleCustId,
            restaurantName,
            managerId: resolvedMgrId,
            managerName: matchedRest?.managerName || currentManager.name || 'Manager',
            date: dateStr,
            createdAt: rawTimestamp,
            amount: snapTotal,
            items: snapItems,
            rewardAmount: existingSnapshot.reward_amount,
            appliedCommissionPercent: existingSnapshot.commission_percentage,
            isRateSnapshotted: true,
            status: 'synced',
          };
        }

        const resolvedItems: ProductSale[] = extractRawSaleItems(sale).map((rawItem: any, idx: number) => {
          const itemId = String(rawItem?.itemId || rawItem?.productId || rawItem?.id || `item_${idx}`);
          const catalogItem = itemsById.get(itemId);
          const unitsSold = Number(rawItem?.quantity ?? rawItem?.qty ?? rawItem?.unitsSold ?? rawItem?.count ?? 1) || 0;
          const unitPrice = Number(
            rawItem?.unitPrice ?? rawItem?.price ?? rawItem?.rate ?? catalogItem?.price ?? catalogItem?.sellingPrice ?? 0
          ) || 0;
          const lineTotal = Number(rawItem?.total ?? rawItem?.totalAmount ?? rawItem?.amount ?? 0) || Math.round(unitsSold * unitPrice);
          const resolvedProductName =
            catalogItem?.name ||
            catalogItem?.itemName ||
            catalogItem?.title ||
            rawItem?.productName ||
            rawItem?.itemName ||
            rawItem?.name ||
            'Purit Product';
          const commissionPercent = resolveRestaurantProductPercent(
            matchedRest,
            itemId,
            resolvedProductName,
            hasPersonalRestRate ? activeRestRate : globalFallbackRate
          );
          const itemRewardAmount = Math.round(lineTotal * (commissionPercent / 100));

          return {
            productId: itemId,
            productName: resolvedProductName,
            category: catalogItem?.category || rawItem?.category || 'Hygiene Supplies',
            unitsSold,
            unitPrice,
            totalAmount: lineTotal,
            commissionPercent,
            rewardAmount: itemRewardAmount,
          };
        });

        const itemsSum = resolvedItems.reduce((sum, it) => sum + it.totalAmount, 0);
        const itemsRewardSum = resolvedItems.reduce((sum, it) => sum + (it.rewardAmount ?? 0), 0);
        const saleTotal =
          Number(sale.totalAmount ?? sale.total ?? sale.grandTotal ?? sale.netTotal ?? sale.amount ?? 0) || itemsSum;
        const computedReward =
          resolvedItems.length > 0 && itemsSum > 0
            ? itemsRewardSum
            : Math.round(saleTotal * ((hasPersonalRestRate ? activeRestRate : globalFallbackRate) / 100));
        const effectiveAppliedPct =
          resolvedItems.length > 0 && itemsSum > 0
            ? Math.round((computedReward / itemsSum) * 10000) / 100
            : (hasPersonalRestRate ? activeRestRate : globalFallbackRate);

        const newSnap: SaleSnapshotRecord = {
          sale_id: saleId,
          restaurant_id: matchedRest?.id || saleCustId,
          customer_id: saleCustId,
          sale_amount: saleTotal,
          commission_percentage: effectiveAppliedPct,
          reward_amount: computedReward,
          item_snapshots: resolvedItems.length > 0 ? resolvedItems : undefined,
          sale_created_at: rawTimestamp,
        };
        snapshotMap.set(saleId, newSnap);
        newSnapshotsToPersist.push(newSnap);

        return {
          id: saleId,
          invoiceNumber: sale.invoiceNumber || sale.invoiceNo || sale.billNo || sale.orderNumber || undefined,
          restaurantId: matchedRest?.id || saleCustId,
          restaurantName,
          managerId: resolvedMgrId,
          managerName: matchedRest?.managerName || currentManager.name || 'Manager',
          date: dateStr,
          createdAt: rawTimestamp,
          amount: saleTotal,
          items: resolvedItems,
          rewardAmount: computedReward,
          appliedCommissionPercent: effectiveAppliedPct,
          isRateSnapshotted: true,
          status: 'synced',
        };
      });

      if (newSnapshotsToPersist.length > 0) {
        try {
          const obj: Record<string, SaleSnapshotRecord> = {};
          snapshotMap.forEach((v, k) => {
            obj[k] = v;
          });
          localStorage.setItem('purit_sale_reward_snapshots_v1', JSON.stringify(obj));
        } catch {
          // Ignore storage quota error
        }
        void supabase.rpc('ensure_sale_reward_snapshots', {
          snapshots_json: newSnapshotsToPersist,
        });
      }

      liveTransactions.sort((a, b) => {
        const timeA = Date.parse(a.createdAt || a.date) || 0;
        const timeB = Date.parse(b.createdAt || b.date) || 0;
        return timeB - timeA;
      });

      // Aggregate per-restaurant live totals from public.sales
      const currentMonthPrefix = new Date().toISOString().slice(0, 7);
      const statsByRestId = new Map<
        string,
        { orders: number; totalSales: number; monthlySales: number; units: number; rewards: number }
      >();

      liveTransactions.forEach(tx => {
        const current = statsByRestId.get(tx.restaurantId) || {
          orders: 0,
          totalSales: 0,
          monthlySales: 0,
          units: 0,
          rewards: 0,
        };
        current.orders += 1;
        current.totalSales += tx.amount;
        if (tx.date.startsWith(currentMonthPrefix)) {
          current.monthlySales += tx.amount;
        }
        current.units += tx.items.reduce((sum, it) => sum + (it.unitsSold || 0), 0);
        current.rewards += tx.rewardAmount;
        statsByRestId.set(tx.restaurantId, current);
      });

      const restaurantsWithSales = mappedRestaurants.map(r => {
        const agg = statsByRestId.get(r.id) || (r.customerId ? statsByRestId.get(r.customerId) : undefined);
        if (!agg) return r;
        return {
          ...r,
          totalOrders: agg.orders,
          totalUnitsSold: agg.units,
          totalSales: agg.totalSales,
          monthlySales: agg.monthlySales > 0 ? agg.monthlySales : agg.totalSales,
          totalRewardsGenerated: agg.rewards,
        };
      });

      return { restaurantsWithSales, transactions: liveTransactions };
    } catch (err) {
      console.error('Exception fetching live sales from public.sales:', err);
      return { restaurantsWithSales: mappedRestaurants, transactions: [] };
    }
  };

  const syncPendingVerificationNotifications = (
    mapped: RestaurantReferral[],
    activeManager?: Manager,
    downlineIds?: Set<string>
  ) => {
    const bonusAmt = directReferralBonus || 2000;
    const mgrId = activeManager?.id || currentManager.id;
    const mgrCode = activeManager?.referralCode || currentManager.referralCode;

    setNotifications(prev => {
      // Purge any stale self-targeted or cross-manager "Referred Manager Added a Restaurant" entries
      const sanitizedPrev = prev.filter(n => {
        if (n.recipientRole === 'manager' && n.kind === 'referral_restaurant_added') {
          if (n.downlineManagerId && n.managerId && n.downlineManagerId === n.managerId) return false;
          if (mgrId && n.downlineManagerId === mgrId) return false;
          if (mgrId && n.managerId && n.managerId !== mgrId) return false;
        }
        return true;
      });

      let next = sanitizedPrev.map(n => {
        if (!n.restaurantId) return n;
        const match = mapped.find(r => r.id === n.restaurantId);
        if (!match) return n;

        const refreshedVData = n.verificationData
          ? {
              ...n.verificationData,
              restaurantName: match.restaurantName || n.verificationData.restaurantName,
              phone: match.mobile || n.verificationData.phone,
              managerName: match.managerName || n.verificationData.managerName,
              managerReferralCode: match.managerReferralCode || n.verificationData.managerReferralCode,
            }
          : n.verificationData;

        if (n.recipientRole === 'admin') {
          if (match.status === 'active' || match.status === 'approved') {
            return {
              ...n,
              isRead: true,
              status: 'approved' as const,
              forwardedByReferrer: match.forwardedByReferrer ?? n.forwardedByReferrer,
              referralBonusCredited: match.referralBonusCredited ?? n.referralBonusCredited,
              referralBonusAmount: match.referralBonusAmount ?? n.referralBonusAmount,
              verificationData: refreshedVData,
              type: 'success' as const,
              timestamp: 'Approved & Converted',
            };
          }
          if (match.status === 'rejected' || match.status === 'deactivated') {
            return {
              ...n,
              isRead: true,
              status: 'rejected' as const,
              verificationData: refreshedVData,
              type: 'error' as const,
              timestamp: match.status === 'deactivated' ? 'Deactivated in ERP' : 'Rejected',
            };
          }
          if (match.forwardedByReferrer && !n.forwardedByReferrer) {
            return {
              ...n,
              forwardedByReferrer: true,
              referrerManagerId: match.referrerManagerId || n.referrerManagerId,
              referrerManagerName: match.referrerManagerName || n.referrerManagerName,
              referrerReferralCode: match.referrerReferralCode || n.referrerReferralCode,
              downlineManagerId: match.managerId,
              verificationData: refreshedVData,
              title: 'Forwarded Referral Verification Request',
              message: `${match.referrerManagerName || 'Referring Manager'} verified and forwarded ${match.managerName}'s restaurant "${match.restaurantName}" (${match.mobile || 'No phone'}) for approval (₹${bonusAmt.toLocaleString('en-IN')} bonus unlocks after first sale).`,
              timestamp: 'Forwarded to Admin',
            };
          }
          return {
            ...n,
            message: match.forwardedByReferrer
              ? `${match.referrerManagerName || 'Referring Manager'} verified and forwarded ${match.managerName}'s restaurant "${match.restaurantName}" (${match.mobile || 'No phone'}) for approval (₹${bonusAmt.toLocaleString('en-IN')} bonus unlocks after first sale).`
              : `${match.managerName} submitted "${match.restaurantName}" (${match.mobile || 'No phone'}). Requires Admin approval.`,
            verificationData: refreshedVData,
          };
        }

        if (n.recipientRole === 'manager' && n.kind === 'referral_restaurant_added') {
          if (mgrId && match.managerId === mgrId) {
            return { ...n, managerId: '__remove__' };
          }
          return {
            ...n,
            forwardedByReferrer: Boolean(match.forwardedByReferrer),
            referralBonusCredited: Boolean(match.referralBonusCredited),
            referralBonusAmount: match.referralBonusAmount || bonusAmt,
            verificationData: refreshedVData,
            message: `${match.managerName} (${match.managerReferralCode || 'Code'}) has added a new restaurant: ${match.restaurantName}.`,
            status:
              match.status === 'active' || match.status === 'approved'
                ? ('approved' as const)
                : match.status === 'rejected'
                  ? ('rejected' as const)
                  : ('pending' as const),
          };
        }

        if (n.recipientRole === 'manager' && n.kind === 'referral_bonus_credited') {
          const creditedAmt = n.referralBonusAmount || match.referralBonusAmount || bonusAmt;
          return {
            ...n,
            message: `₹${creditedAmt.toLocaleString('en-IN')} referral bonus credited for ${match.restaurantName}!`,
          };
        }

        return n;
      }).filter(n => n.managerId !== '__remove__');

      const additions: NotificationItem[] = [];
      mapped.forEach(r => {
        // 1. Admin verification notifications (pending & forwarded requests)
        if (r.status === 'pending' && !next.some(n => n.recipientRole === 'admin' && n.restaurantId === r.id)) {
          const isForwarded = Boolean(r.forwardedByReferrer);
          additions.push({
            id: `notif_adm_verif_${r.id}`,
            recipientRole: 'admin',
            kind: 'verification',
            title: isForwarded ? 'Forwarded Referral Verification Request' : 'Restaurant Verification Request',
            message: isForwarded
              ? `${r.referrerManagerName || 'Referring Manager'} verified and forwarded ${r.managerName}'s restaurant "${r.restaurantName}" (${r.mobile || 'No phone'}) for approval (₹${bonusAmt.toLocaleString('en-IN')} bonus unlocks after first sale).`
              : `${r.managerName} submitted "${r.restaurantName}" (${r.mobile || 'No phone'}). Requires Admin approval.`,
            type: 'warning',
            timestamp: isForwarded ? 'Forwarded to Admin' : 'Pending Verification',
            isRead: false,
            restaurantId: r.id,
            forwardedByReferrer: isForwarded,
            referrerManagerId: r.referrerManagerId,
            referrerManagerName: r.referrerManagerName,
            referrerReferralCode: r.referrerReferralCode,
            downlineManagerId: r.managerId,
            referralBonusCredited: r.referralBonusCredited,
            referralBonusAmount: r.referralBonusAmount,
            verificationData: {
              restaurantName: r.restaurantName,
              ownerName: r.ownerName,
              contactPerson: r.contactPerson,
              phone: r.mobile,
              email: r.email,
              address: r.address,
              city: r.city,
              state: r.state,
              pinCode: r.pinCode,
              gstNumber: r.gstNumber,
              category: r.category,
              remarks: r.remarks,
              managerName: r.managerName || 'Manager',
              managerReferralCode: r.managerReferralCode || '—',
            },
          });
        }

        // 2. Step 1: Notify Referring Manager (Manager A) when Manager B adds a restaurant (NEVER notify submitter)
        const isReferredByCurrent =
          Boolean(mgrId) &&
          Boolean(r.managerId) &&
          r.managerId !== mgrId &&
          (r.referrerManagerId === mgrId ||
            (mgrCode && r.referrerReferralCode?.trim().toUpperCase() === mgrCode.trim().toUpperCase()) ||
            Boolean(downlineIds?.has(r.managerId)));

        if (isReferredByCurrent) {
          const refNotifId = `notif_ref_added_${r.id}`;
          if (!next.some(n => n.id === refNotifId)) {
            additions.push({
              id: refNotifId,
              recipientRole: 'manager',
              managerId: mgrId,
              kind: 'referral_restaurant_added',
              title: 'Referred Manager Added a Restaurant',
              message: `${r.managerName} (${r.managerReferralCode || 'Code'}) has added a new restaurant: ${r.restaurantName}.`,
              type: 'info',
              timestamp: r.submissionDate || 'Just now',
              isRead: Boolean(r.forwardedByReferrer || r.status !== 'pending'),
              status:
                r.status === 'active' || r.status === 'approved'
                  ? 'approved'
                  : r.status === 'rejected'
                    ? 'rejected'
                    : 'pending',
              restaurantId: r.id,
              forwardedByReferrer: Boolean(r.forwardedByReferrer),
              referrerManagerId: mgrId,
              referrerManagerName: activeManager?.name || currentManager.name,
              referrerReferralCode: mgrCode,
              downlineManagerId: r.managerId,
              referralBonusCredited: Boolean(r.referralBonusCredited),
              referralBonusAmount: r.referralBonusAmount || bonusAmt,
              verificationData: {
                restaurantName: r.restaurantName,
                ownerName: r.ownerName,
                contactPerson: r.contactPerson,
                phone: r.mobile,
                email: r.email,
                address: r.address,
                city: r.city,
                state: r.state,
                pinCode: r.pinCode,
                gstNumber: r.gstNumber,
                category: r.category,
                remarks: r.remarks,
                managerName: r.managerName || 'Manager',
                managerReferralCode: r.managerReferralCode || '—',
              },
            });
          }

          // 3. Step 3 Confirmation: Notify Manager A when ₹2,000 bonus is credited
          const bonusNotifId = `notif_ref_bonus_${r.id}`;
          if (r.referralBonusCredited && !next.some(n => n.id === bonusNotifId)) {
            const creditedAmt = r.referralBonusAmount || bonusAmt;
            additions.push({
              id: bonusNotifId,
              recipientRole: 'manager',
              managerId: mgrId,
              kind: 'referral_bonus_credited',
              title: `₹${creditedAmt.toLocaleString('en-IN')} Referral Bonus Credited!`,
              message: `₹${creditedAmt.toLocaleString('en-IN')} referral bonus credited for ${r.restaurantName}!`,
              type: 'success',
              timestamp: 'Credited',
              isRead: false,
              restaurantId: r.id,
              referralBonusCredited: true,
              referralBonusAmount: creditedAmt,
            });
          }
        }
      });

      return additions.length > 0 ? [...additions, ...next] : next;
    });
  };

  const computeManagerLiveStats = (
    mgr: Manager,
    restaurantsList: RestaurantReferral[],
    transactionsList: SalesTransaction[],
    claimsList: RewardClaim[]
  ): Manager => {
    const approvedRestaurants = restaurantsList.filter(
      r => r.managerId === mgr.id && (r.status === 'active' || r.status === 'approved')
    );

    const commissionRate = mgr.commissionRate ?? defaultCommissionRateRef.current ?? 10;
    const seenTxIds = new Set<string>();
    let totalSalesGenerated = 0;
    let grossCommissionRaw = 0;
    transactionsList.forEach(tx => {
      if (seenTxIds.has(tx.id)) return;
      const belongsToManager =
        tx.managerId === mgr.id ||
        approvedRestaurants.some(
          r =>
            r.id === tx.restaurantId ||
            (r.customerId && r.customerId === tx.restaurantId) ||
            (r.mappedPurityId && r.mappedPurityId === tx.restaurantId)
        );
      if (belongsToManager) {
        seenTxIds.add(tx.id);
        const recalc = recalculateTransactionWithRules(
          tx,
          commissionRate,
          productCommissionsRef.current
        );
        totalSalesGenerated += Number(recalc.amount) || 0;
        grossCommissionRaw += Number(recalc.rewardAmount) || 0;
      }
    });

    const redeemedAmount = claimsList
      .filter(
        c =>
          c.managerId === mgr.id &&
          (c.status === 'completed' || c.status === 'approved' || c.status === 'pending')
      )
      .reduce((sum, c) => sum + (Number(c.requiredAmount) || 0), 0);

    const grossCommission = Math.round(grossCommissionRaw);
    const walletBalance = Math.max(0, grossCommission - redeemedAmount);
    const referralBonusEarned = Number(mgr.referralBonusEarned) || 0;

    return {
      ...mgr,
      commissionRate,
      referredRestaurantsCount: approvedRestaurants.length,
      totalSalesGenerated,
      walletBalance,
      totalRewardsEarned: grossCommission,
      referralBonusEarned,
    };
  };

  const isReferredManagerBonusQualified = (
    downlineMgr: Manager,
    restaurantsList: RestaurantReferral[],
    transactionsList: SalesTransaction[] = salesTransactionsRef.current
  ): boolean => {
    return getDownlineReferralBonusStatus(downlineMgr, restaurantsList, transactionsList).isCredited;
  };

  const computeEarnedReferralBonusFromDownlines = (
    referrer: Manager,
    managersList: Manager[],
    restaurantsList: RestaurantReferral[],
    perReferralBonus: number,
    transactionsList: SalesTransaction[] = salesTransactionsRef.current
  ): number => {
    const cleanRefCode = referrer.referralCode?.trim().toUpperCase();
    if (!cleanRefCode || perReferralBonus <= 0) return 0;

    const qualifiedIds = new Set<string>();
    getDirectlyReferredManagers(managersList, referrer).forEach(m => {
      if (isReferredManagerBonusQualified(m, restaurantsList, transactionsList)) {
        qualifiedIds.add(m.id);
      }
    });

    return qualifiedIds.size * perReferralBonus;
  };

  // Shared duplicate-safe helper to persist one-time ₹2,000 referral bonus upon restaurant verification/approval
  const persistReferralBonusCredit = async (params: {
    requestId?: string | null;
    downlineManagerId: string;
    downlineName: string;
    restaurantName: string;
    uplineManager: Manager;
    bonusAmount: number;
    restaurantsListSnapshot?: RestaurantReferral[];
    transactionsListSnapshot?: SalesTransaction[];
  }): Promise<{ credited: boolean; alreadyCredited: boolean }> => {
    const {
      requestId,
      downlineManagerId,
      downlineName,
      restaurantName,
      uplineManager,
      bonusAmount,
      restaurantsListSnapshot,
      transactionsListSnapshot,
    } = params;

    if (!uplineManager?.id || !downlineManagerId || uplineManager.id === downlineManagerId || bonusAmount <= 0) {
      return { credited: false, alreadyCredited: false };
    }

    const cleanReqId = (requestId || '').trim();
    const restLabel = restaurantName?.trim() || 'Restaurant';
    const downlineLabel = downlineName?.trim() || 'Manager';

    let credited = false;
    let alreadyCredited = false;

    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('admin_credit_referral_bonus', {
        target_request_id: cleanReqId || downlineManagerId,
        target_upline_id: uplineManager.id,
        target_downline_id: downlineManagerId,
        bonus_amount: bonusAmount,
        restaurant_name: restLabel,
        downline_name: downlineLabel,
      });

      if (!rpcErr && rpcRes?.credited === true) {
        credited = true;
      } else if (!rpcErr && rpcRes?.reason === 'already_credited') {
        alreadyCredited = true;
      } else if (rpcErr || rpcRes?.reason === 'awaiting_first_sale') {
        // Fallback when newer approval RPC isn't deployed on Supabase yet: verify DB state to prevent duplicates
        const [{ data: downlineDb }, { data: existingTxRows }, { data: uplineDb }] = await Promise.all([
          supabase
            .from('circle_managers')
            .select('id, first_order_bonus_claimed')
            .eq('id', downlineManagerId)
            .maybeSingle(),
          supabase
            .from('circle_transactions')
            .select('id, customer_id, description')
            .eq('manager_id', uplineManager.id)
            .eq('type', 'DIRECT_REFERRAL_BONUS'),
          supabase
            .from('circle_managers')
            .select('id, wallet_balance, referral_bonus')
            .eq('id', uplineManager.id)
            .maybeSingle(),
        ]);

        const txAlreadyRecorded = Boolean(
          existingTxRows?.some(
            (tx: any) =>
              (cleanReqId && tx.customer_id === cleanReqId) ||
              tx.customer_id === downlineManagerId ||
              (downlineLabel.length >= 3 &&
                String(tx.description || '').toLowerCase().includes(downlineLabel.toLowerCase()))
          )
        );

        if (downlineDb?.first_order_bonus_claimed || txAlreadyRecorded) {
          alreadyCredited = true;
          await supabase
            .from('circle_managers')
            .update({ first_order_bonus_claimed: true })
            .eq('id', downlineManagerId);
          if (cleanReqId) {
            await supabase
              .from('circle_restaurant_requests')
              .update({
                referral_bonus_credited: true,
                referral_bonus_amount: bonusAmount,
                referral_bonus_credited_at: new Date().toISOString(),
              })
              .eq('id', cleanReqId);
          }
        } else {
          const baseWallet = Number(uplineDb?.wallet_balance ?? uplineManager.walletBalance) || 0;
          const baseRefBonus = Number(uplineDb?.referral_bonus ?? uplineManager.referralBonusEarned) || 0;
          const desc = `₹${bonusAmount.toLocaleString('en-IN')} referral bonus credited upon approval of ${restLabel} (referred manager ${downlineLabel})`;
          const nowIso = new Date().toISOString();

          const uplineUpdateRes = await supabase
            .from('circle_managers')
            .update({
              wallet_balance: baseWallet + bonusAmount,
              referral_bonus: baseRefBonus + bonusAmount,
            })
            .eq('id', uplineManager.id);

          if (uplineUpdateRes.error && String(uplineUpdateRes.error.message || '').includes('referral_bonus')) {
            await supabase
              .from('circle_managers')
              .update({ wallet_balance: baseWallet + bonusAmount })
              .eq('id', uplineManager.id);
          }

          const tasks: PromiseLike<any>[] = [
            supabase
              .from('circle_managers')
              .update({ first_order_bonus_claimed: true })
              .eq('id', downlineManagerId),
            supabase.from('circle_transactions').insert({
              id: `tx_ref_${cleanReqId || downlineManagerId}_${Date.now()}`,
              manager_id: uplineManager.id,
              customer_id: cleanReqId || downlineManagerId,
              type: 'DIRECT_REFERRAL_BONUS',
              amount: bonusAmount,
              description: desc,
            }),
          ];

          if (cleanReqId) {
            tasks.push(
              supabase
                .from('circle_restaurant_requests')
                .update({
                  referral_bonus_credited: true,
                  referral_bonus_amount: bonusAmount,
                  referral_bonus_credited_at: nowIso,
                })
                .eq('id', cleanReqId)
            );
          }

          await Promise.all(tasks);
          credited = true;
        }
      }
    } catch (bonusErr) {
      console.warn('Could not persist referral bonus credit via Supabase:', bonusErr);
    }

    if (credited || alreadyCredited) {
      try {
        localStorage.setItem(`purit_bonus_approved_${downlineManagerId}`, 'true');
      } catch {
        // Ignore storage error
      }

      const activeRestaurants = restaurantsListSnapshot || restaurants;
      const activeTransactions = transactionsListSnapshot || salesTransactions;

      setAllManagers(prev =>
        prev.map(m => {
          if (m.id === downlineManagerId) {
            return { ...m, firstOrderBonusClaimed: true };
          }
          if (m.id === uplineManager.id) {
            const nextReferralBonus = credited
              ? Math.max(
                  (Number(m.referralBonusEarned) || 0) + bonusAmount,
                  computeEarnedReferralBonusFromDownlines(
                    m,
                    prev.map(pm => (pm.id === downlineManagerId ? { ...pm, firstOrderBonusClaimed: true } : pm)),
                    activeRestaurants,
                    bonusAmount,
                    activeTransactions
                  )
                )
              : m.referralBonusEarned;
            return {
              ...m,
              referralBonusEarned: nextReferralBonus,
            };
          }
          return m;
        })
      );

      if (cleanReqId) {
        setRestaurants(prev =>
          prev.map(r =>
            r.id === cleanReqId
              ? { ...r, referralBonusCredited: true, referralBonusAmount: bonusAmount }
              : r
          )
        );
      }

      if (credited) {
        setCurrentManager(prev => {
          if (prev.id === uplineManager.id) {
            return {
              ...prev,
              referralBonusEarned: (prev.referralBonusEarned || 0) + bonusAmount,
              walletBalance: prev.walletBalance + bonusAmount,
              totalRewardsEarned: prev.totalRewardsEarned + bonusAmount,
            };
          }
          return prev;
        });

        if (currentManager?.id === uplineManager.id) {
          const refKey = cleanReqId || downlineManagerId;
          setWalletTransactions(prev => {
            if (prev.some(tx => tx.category === 'DIRECT_REFERRAL_BONUS' && (tx.referenceId === refKey || tx.referenceId === downlineManagerId))) {
              return prev;
            }
            return [
              {
                id: `WLT-REF-${downlineManagerId}-${Date.now()}`,
                date: new Date().toISOString().split('T')[0],
                type: 'CREDIT',
                category: 'DIRECT_REFERRAL_BONUS',
                amount: bonusAmount,
                description: `₹${bonusAmount.toLocaleString('en-IN')} referral bonus credited upon approval of ${restLabel} (referred manager ${downlineLabel})`,
                referenceId: refKey,
                balanceAfter: uplineManager.walletBalance + bonusAmount,
                status: 'completed',
              },
              ...prev,
            ];
          });
        }

        const notifId = `notif_ref_bonus_${cleanReqId || downlineManagerId}`;
        setNotifications(prev => {
          if (
            prev.some(
              n =>
                n.id === notifId ||
                (n.kind === 'referral_bonus_credited' &&
                  n.managerId === uplineManager.id &&
                  ((cleanReqId && n.restaurantId === cleanReqId) || n.downlineManagerId === downlineManagerId))
            )
          ) {
            return prev;
          }
          return [
            {
              id: notifId,
              recipientRole: 'manager',
              managerId: uplineManager.id,
              downlineManagerId,
              kind: 'referral_bonus_credited',
              title: `₹${bonusAmount.toLocaleString('en-IN')} Referral Bonus Credited!`,
              message: `₹${bonusAmount.toLocaleString('en-IN')} referral bonus credited for ${restLabel} (${downlineLabel})!`,
              type: 'success',
              timestamp: 'Just now',
              isRead: false,
              restaurantId: cleanReqId || undefined,
              referralBonusCredited: true,
              referralBonusAmount: bonusAmount,
            },
            ...prev,
          ];
        });
      }
    }

    return { credited, alreadyCredited };
  };

  // Backfill / persist one-time ₹2,000 bonus in Supabase for any referred manager with >= 1 approved restaurant
  const syncQualifiedReferralBonusesToDb = async (
    restaurantsList: RestaurantReferral[],
    transactionsList: SalesTransaction[],
    managersList: Manager[]
  ) => {
    const bonusAmount = directReferralBonus || 2000;
    const isAdminLocal =
      typeof window !== 'undefined' && localStorage.getItem('purit_admin_authenticated') === 'true';

    const { data: sessionData } = await supabase.auth.getSession();
    const isAdminSession = sessionData?.session?.user?.email === 'admin_sys_circle@puritcircle.com';

    if (!isAdminLocal || !isAdminSession) {
      // Allow authenticated referring managers (e.g. Sana) to trigger DB-side SECURITY DEFINER backfill for their own approved downlines
      if (sessionData?.session?.user?.id && !referralBonusSyncInFlightRef.current.has(sessionData.session.user.id)) {
        const hasPendingDbSync = managersList.some(m => {
          const refCode = m.referredByCode?.trim().toUpperCase();
          if (!refCode || isInitialSystemReferralCode(refCode)) return false;
          const st = getDownlineReferralBonusStatus(m, restaurantsList, transactionsList);
          return st.hasApprovedRestaurant && !m.firstOrderBonusClaimed;
        });
        if (hasPendingDbSync) {
          referralBonusSyncInFlightRef.current.add(sessionData.session.user.id);
          try {
            const { data: syncRes } = await supabase.rpc('sync_my_approved_referral_bonuses', {
              bonus_amount: bonusAmount,
            });
            if (Number(syncRes?.synced || 0) > 0) {
              await fetchWalletTransactions(sessionData.session.user.id);
            }
          } catch {
            // Non-blocking if migration hasn't been executed yet
          } finally {
            referralBonusSyncInFlightRef.current.delete(sessionData.session.user.id);
          }
        }
      }
      return;
    }

    for (const downlineMgr of managersList) {
      const refCode = downlineMgr.referredByCode?.trim().toUpperCase();
      if (!refCode || isInitialSystemReferralCode(refCode)) continue;

      const status = getDownlineReferralBonusStatus(downlineMgr, restaurantsList, transactionsList);
      if (!status.hasApprovedRestaurant || status.alreadyPersistedCredited) continue;
      if (referralBonusSyncInFlightRef.current.has(downlineMgr.id)) continue;

      const uplineMgr = managersList.find(
        m =>
          m.id !== downlineMgr.id &&
          ((downlineMgr.referredById && m.id === downlineMgr.referredById) ||
            m.referralCode?.trim().toUpperCase() === refCode)
      );
      const targetRest = status.firstApprovedRestaurant;
      if (!uplineMgr || !targetRest) continue;

      referralBonusSyncInFlightRef.current.add(downlineMgr.id);
      try {
        await persistReferralBonusCredit({
          requestId: targetRest.id,
          downlineManagerId: downlineMgr.id,
          downlineName: downlineMgr.name,
          restaurantName: targetRest.restaurantName,
          uplineManager: uplineMgr,
          bonusAmount,
          restaurantsListSnapshot: restaurantsList,
          transactionsListSnapshot: transactionsList,
        });
      } catch (err) {
        console.warn('Auto-sync referral bonus after restaurant approval skipped:', err);
      } finally {
        referralBonusSyncInFlightRef.current.delete(downlineMgr.id);
      }
    }
  };

  const syncManagersWithLiveSales = (
    restaurantsList: RestaurantReferral[],
    transactionsList: SalesTransaction[],
    scopedManagerId?: string,
    managersOverride?: Manager[]
  ) => {
    const perReferralBonus = directReferralBonus || 2000;
    const combinedMgrSource = managersOverride && managersOverride.length > 0 ? managersOverride : allManagers;

    setAllManagers(prev => {
      const lookupList = managersOverride && managersOverride.length > 0 ? managersOverride : prev;
      return prev.map(m => {
        if (scopedManagerId && m.id !== scopedManagerId) {
          const isQualifiedDownline = isReferredManagerBonusQualified(
            m,
            restaurantsList,
            transactionsList
          );
          return isQualifiedDownline && !m.firstOrderBonusClaimed
            ? { ...m, firstOrderBonusClaimed: true }
            : m;
        }
        const stats = computeManagerLiveStats(m, restaurantsList, transactionsList, rewardClaims);
        const computedRefBonus = computeDeduplicatedReferralBonus(
          m,
          lookupList,
          restaurantsList,
          transactionsList,
          m.id === currentManager.id ? walletTransactions : [],
          perReferralBonus
        );
        return {
          ...stats,
          referralBonusEarned: computedRefBonus,
        };
      });
    });
  };

  // Ensure Admin mutations/queries carry the admin Supabase Auth JWT
  const ensureAdminSupabaseSession = async () => {
    if (typeof window === 'undefined' || localStorage.getItem('purit_admin_authenticated') !== 'true') {
      return;
    }
    try {
      const { data: currentSession } = await supabase.auth.getSession();
      if (currentSession?.session?.user?.email !== 'admin_sys_circle@puritcircle.com') {
        await supabase.auth.signInWithPassword({
          email: 'admin_sys_circle@puritcircle.com',
          password: 'password123',
        });
      }
    } catch {
      // Non-blocking fallback
    }
  };

  // Fallback hydration from circle_restaurant_rate_history if product_percentages wasn't returned on the row
  const hydrateMissingProductPercentagesFromHistory = async (
    restaurantsList: RestaurantReferral[]
  ): Promise<RestaurantReferral[]> => {
    const missingTargets = restaurantsList.filter(
      r => !r.productPercentages || Object.keys(r.productPercentages).length === 0
    );
    if (missingTargets.length === 0) return restaurantsList;

    const lookupIds = Array.from(
      new Set(
        missingTargets
          .flatMap(r => [r.id, r.customerId])
          .filter((x): x is string => Boolean(x && String(x).trim()))
      )
    );
    if (lookupIds.length === 0) return restaurantsList;

    try {
      const { data: histRows, error } = await supabase
        .from('circle_restaurant_rate_history')
        .select('restaurant_id, customer_id, new_product_percentages')
        .or(`restaurant_id.in.(${lookupIds.map(id => `"${id}"`).join(',')}),customer_id.in.(${lookupIds.map(id => `"${id}"`).join(',')})`)
        .order('effective_from', { ascending: false });

      if (error || !Array.isArray(histRows) || histRows.length === 0) {
        return restaurantsList;
      }

      const ratesByRestOrCustId = new Map<string, Record<string, number>>();
      histRows.forEach((row: any) => {
        const parsed = parseProductPercentageCandidate(row?.new_product_percentages);
        if (!parsed) return;
        const rId = String(row.restaurant_id || '').trim();
        const cId = String(row.customer_id || '').trim();
        if (rId && !ratesByRestOrCustId.has(rId)) ratesByRestOrCustId.set(rId, parsed);
        if (cId && !ratesByRestOrCustId.has(cId)) ratesByRestOrCustId.set(cId, parsed);
      });

      if (ratesByRestOrCustId.size === 0) return restaurantsList;

      return restaurantsList.map(r => {
        if (r.productPercentages && Object.keys(r.productPercentages).length > 0) return r;
        const hydrated =
          ratesByRestOrCustId.get(r.id) ||
          (r.customerId ? ratesByRestOrCustId.get(r.customerId) : undefined);
        return hydrated ? { ...r, productPercentages: hydrated } : r;
      });
    } catch {
      return restaurantsList;
    }
  };

  // Fetch all restaurant requests (pending/rejected/approved) & official Purit customers (for Admin)
  const fetchAllRestaurants = async (managersOverride?: Manager[]) => {
    try {
      await ensureAdminSupabaseSession();

      let managersSource: Manager[] =
        managersOverride && managersOverride.length > 0 ? managersOverride : allManagers;

      const [reqRes, custRes, cmFallbackRes] = await Promise.all([
        supabase
          .from('circle_restaurant_requests')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('customers')
          .select('*'),
        managersSource.length === 0
          ? supabase
              .from('circle_managers')
              .select('id, name, phone, referral_code, referred_by')
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (managersSource.length === 0 && cmFallbackRes?.data && cmFallbackRes.data.length > 0) {
        managersSource = cmFallbackRes.data.map((m: any) => ({
          ...EMPTY_MANAGER,
          id: m.id,
          name: m.name || 'Manager',
          mobile: m.phone || '',
          referralCode: m.referral_code || '',
          referredByCode: m.referred_by || undefined,
        }));
      }

      if (reqRes.error) {
        console.error('Error fetching circle_restaurant_requests from Supabase:', reqRes.error);
      }
      if (custRes.error) {
        console.error('Error fetching customers from Supabase:', custRes.error);
      }

      const reqData = reqRes.data || [];
      const custData = custRes.data || [];
      const { erpActiveMap, erpNameMap, hasErpSnapshot } = await fetchErpPresenceMap(reqData, custRes.error);
      const baseMapped = mapRequestsAndCustomers(reqData, custData, managersSource, {
        erpActiveMap,
        erpNameMap,
        hasErpSnapshot,
      });
      const mapped = await hydrateMissingProductPercentagesFromHistory(baseMapped);
      await persistDeactivatedRequestsIfAdmin(reqData, mapped);
      const { restaurantsWithSales, transactions } = await fetchLiveRestaurantSales(reqData, custData, mapped);

      setRestaurants(restaurantsWithSales);
      setSalesTransactions(transactions);
      syncManagersWithLiveSales(restaurantsWithSales, transactions, undefined, managersSource);
      syncPendingVerificationNotifications(restaurantsWithSales);
      void syncQualifiedReferralBonusesToDb(restaurantsWithSales, transactions, managersSource);
    } catch (err) {
      console.error('Exception fetching all restaurants:', err);
    }
  };

  // Fetch manager's submitted restaurant requests, downline referral requests, approved customers & live sales
  const fetchManagerRestaurants = async (managerId: string, activeMgrOverride?: Manager) => {
    if (!managerId) return;
    try {
      const resolvedCode = (activeMgrOverride?.referralCode || currentManager.referralCode || '').trim().toUpperCase();
      const [reqRes, custRes, rpcDownlineRes, directDownlineRes] = await Promise.all([
        supabase
          .from('circle_restaurant_requests')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('customers')
          .select('*'),
        supabase.rpc('get_my_referred_managers'),
        resolvedCode
          ? (async () => {
              const firstTry = await supabase
                .from('circle_managers')
                .select('*')
                .or(`referred_by.ilike.${resolvedCode},referred_by_id.eq.${managerId}`);
              if (!firstTry.error) return firstTry;
              return supabase
                .from('circle_managers')
                .select('*')
                .ilike('referred_by', resolvedCode);
            })()
          : Promise.resolve({ data: null, error: null }),
      ]);

      const rawDownlines: any[] =
        !rpcDownlineRes.error && Array.isArray(rpcDownlineRes.data)
          ? rpcDownlineRes.data
          : Array.isArray(directDownlineRes.data)
            ? directDownlineRes.data
            : [];

      const downlineIds = new Set<string>(
        rawDownlines
          .filter((d: any) => d?.id && d.id !== managerId)
          .map((d: any) => d.id)
      );
      getDirectlyReferredManagers(allManagers, { id: managerId, referralCode: resolvedCode }).forEach(m => {
        downlineIds.add(m.id);
      });

      const managersForMap: Manager[] = [...allManagers];
      if (activeMgrOverride?.id) {
        const idx = managersForMap.findIndex(m => m.id === activeMgrOverride.id);
        if (idx >= 0) managersForMap[idx] = activeMgrOverride;
        else managersForMap.unshift(activeMgrOverride);
      }
      rawDownlines.forEach((d: any) => {
        if (d?.id && d.id !== managerId && !managersForMap.some(m => m.id === d.id)) {
          managersForMap.push({
            ...EMPTY_MANAGER,
            id: d.id,
            name: d.name || 'Manager',
            referralCode: String(d.referral_code || '').trim().toUpperCase(),
            referredByCode: String(d.referred_by_code || d.referred_by || resolvedCode || '').trim().toUpperCase() || undefined,
            referredById: d.referred_by_id || managerId,
            firstOrderBonusClaimed: d.first_order_bonus_claimed ?? false,
            referralBonusEarned: Number(d.referral_bonus) || 0,
          });
        }
      });

      const allReqData = reqRes.data || [];
      const scopedReqData = allReqData.filter(
        (req: any) =>
          req.manager_id === managerId ||
          req.referrer_manager_id === managerId ||
          downlineIds.has(req.manager_id)
      );
      const custData = custRes.data || [];
      const scopeManagerIds = new Set<string>([managerId, ...downlineIds]);
      const { erpActiveMap, erpNameMap, hasErpSnapshot } = await fetchErpPresenceMap(scopedReqData, custRes.error);
      const baseMapped = mapRequestsAndCustomers(scopedReqData, custData, managersForMap, {
        erpActiveMap,
        erpNameMap,
        hasErpSnapshot,
        scopeManagerIds,
      });
      const mapped = await hydrateMissingProductPercentagesFromHistory(baseMapped);
      const scopedCustData = custData.filter(
        (c: any) => scopeManagerIds.has(c.circle_manager_id) || mapped.some(r => r.customerId === c.id)
      );
      const { restaurantsWithSales, transactions } = await fetchLiveRestaurantSales(scopedReqData, scopedCustData, mapped);

      setRestaurants(prev => {
        const others = prev.filter(
          r => r.managerId !== managerId && r.referrerManagerId !== managerId && !downlineIds.has(r.managerId)
        );
        const combined = [...restaurantsWithSales, ...others];
        combined.sort((a, b) => extractTimestampFromId(b.id, b.submissionDate) - extractTimestampFromId(a.id, a.submissionDate));
        return combined;
      });

      setSalesTransactions(prev => {
        const txIds = new Set(transactions.map(t => t.id));
        const others = prev.filter(tx => tx.managerId !== managerId && !txIds.has(tx.id));
        const combined = [...transactions, ...others];
        combined.sort((a, b) => {
          const timeA = Date.parse(a.createdAt || a.date) || 0;
          const timeB = Date.parse(b.createdAt || b.date) || 0;
          return timeB - timeA;
        });
        return combined;
      });

      syncManagersWithLiveSales(restaurantsWithSales, transactions, managerId, managersForMap);
      syncPendingVerificationNotifications(restaurantsWithSales, activeMgrOverride, downlineIds);
      void syncQualifiedReferralBonusesToDb(restaurantsWithSales, transactions, managersForMap);
    } catch (err) {
      console.error('Exception fetching manager restaurants:', err);
    }
  };

  // Fetch referred managers from public.circle_managers where referred_by/referred_by_id matches logged-in manager
  const fetchReferredManagers = async (referralCode: string, managerIdOverride?: string) => {
    const activeMgrId = managerIdOverride || currentManager.id;
    const cleanCode = (referralCode || '').trim().toUpperCase();
    if (!cleanCode && !activeMgrId) return;
    try {
      let rows: any[] | null = null;
      let fetchErr: any = null;

      const { data: rpcRows, error: rpcErr } = await supabase.rpc('get_my_referred_managers');
      if (!rpcErr && Array.isArray(rpcRows)) {
        rows = rpcRows;
      } else {
        let res = cleanCode && activeMgrId
          ? await supabase
              .from('circle_managers')
              .select('*')
              .or(`referred_by.ilike.${cleanCode},referred_by_id.eq.${activeMgrId}`)
          : cleanCode
            ? await supabase.from('circle_managers').select('*').ilike('referred_by', cleanCode)
            : await supabase.from('circle_managers').select('*').eq('referred_by_id', activeMgrId);

        // Fallback safely when referred_by_id column doesn't exist yet on live Supabase
        if (res.error && cleanCode) {
          res = await supabase
            .from('circle_managers')
            .select('*')
            .ilike('referred_by', cleanCode);
        }

        // Additional fallback: read visible rows & match case-insensitively on client
        if (res.error) {
          const wideRes = await supabase.from('circle_managers').select('*');
          if (!wideRes.error) {
            res = wideRes;
          }
        }

        rows = res.data;
        fetchErr = res.error;
      }

      if (fetchErr) {
        console.error('Error fetching referred managers from Supabase:', fetchErr);
        return;
      }

      if (rows) {
        const mappedRaw: Manager[] = rows.map((m: any) => {
          const refCode = String(m.referral_code || '').trim().toUpperCase();
          const rawSponsor = String(m.referred_by_code || m.referred_by || '').trim().toUpperCase();
          const refByCode = rawSponsor || undefined;
          return {
            id: m.id,
            name: m.full_name || m.name || 'Manager',
            mobile: m.phone || '',
            referralCode: refCode,
            referredByCode: refByCode,
            referredById: m.referred_by_id || undefined,
            referredByName: refByCode
              ? resolveReferrerInfo(refByCode, allManagers, m.referred_by_name).name
              : undefined,
            registeredDate: m.created_at ? m.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
            status: mapManagerRecordStatus(m),
            isActive: !isManagerRecordDeactivated(m),
            deactivatedAt: m.deactivated_at || null,
            referredRestaurantsCount: 0,
            totalSalesGenerated: 0,
            walletBalance: Number(m.wallet_balance) || 0,
            totalRewardsEarned: Number(m.wallet_balance) || 0,
            firstOrderBonusClaimed: m.first_order_bonus_claimed ?? false,
            referralBonusEarned: Number(m.referral_bonus) || 0,
          };
        });

        const directOnly = getDirectlyReferredManagers(mappedRaw, {
          id: activeMgrId,
          referralCode: cleanCode,
        });

        setAllManagers(prev => {
          const preservedSelf = prev.filter(p => p.id === activeMgrId);
          return [
            ...preservedSelf,
            ...directOnly.filter(m => m.id !== activeMgrId),
          ];
        });
      }
    } catch (err) {
      console.error('Exception fetching referred managers:', err);
    }
  };

  // Fetch wallet transactions from public.circle_transactions where manager_id matches manager's id
  const fetchWalletTransactions = async (managerId: string) => {
    if (!managerId) return;
    try {
      const { data, error } = await supabase
        .from('circle_transactions')
        .select('*')
        .eq('manager_id', managerId)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching circle_transactions from Supabase:', error);
        return;
      }

      if (data) {
        const mapped: WalletTransaction[] = data.map((tx: any) => ({
          id: tx.id,
          date: tx.created_at ? tx.created_at.replace('T', ' ').substring(0, 16) : new Date().toISOString().substring(0, 16),
          type: (tx.type === 'DEBIT' || tx.type === 'HOLD') ? tx.type : 'CREDIT',
          category: tx.type === 'DIRECT_REFERRAL_BONUS' ? 'DIRECT_REFERRAL_BONUS' : 'SALES_REWARD',
          amount: Number(tx.amount) || 0,
          description: tx.description || `${tx.type || 'Transaction'} credit`,
          referenceId: tx.customer_id || tx.id,
          balanceAfter: currentManager.walletBalance,
          status: 'completed',
        }));

        setWalletTransactions(mapped);
      }
    } catch (err) {
      console.error('Exception fetching wallet transactions:', err);
    }
  };

  const forceLogoutInFlightRef = useRef<boolean>(false);
  const pendingSignupPhoneRef = useRef<string | null>(null);

  const checkManagerDeactivatedByIdentifier = async (identifier: string): Promise<boolean> => {
    const trimmed = (identifier || '').trim();
    if (!trimmed) return false;
    const normalizedPhone = normalizePhoneNumber(trimmed);

    // 1. Check in-memory manager list first
    const localMatch = allManagers.find(m => {
      if (m.id === trimmed) return true;
      if (normalizedPhone && normalizePhoneNumber(m.mobile || '') === normalizedPhone) return true;
      if (m.email && m.email.toLowerCase() === trimmed.toLowerCase()) return true;
      return false;
    });
    if (localMatch && isManagerRecordDeactivated(localMatch)) {
      return true;
    }

    // 2. Check localStorage fallback status cache
    try {
      const idStatus = String(localStorage.getItem(`purit_manager_status_${trimmed}`) || '').toLowerCase();
      if (idStatus === 'deactivated' || idStatus === 'inactive') {
        return true;
      }
      if (normalizedPhone) {
        const phoneCached = String(localStorage.getItem(`purit_manager_status_phone_${normalizedPhone}`) || '').toLowerCase();
        if (phoneCached === 'deactivated' || phoneCached === 'inactive') {
          return true;
        }
      }
    } catch {
      // Ignore storage error
    }

    // 3. Authoritative Supabase pre-auth RPC check
    try {
      const { data: rpcStatus, error: rpcErr } = await supabase.rpc('check_manager_account_status', {
        identifier_input: trimmed,
      });
      if (!rpcErr && rpcStatus && typeof rpcStatus === 'object') {
        if (rpcStatus.is_deactivated === true || isManagerRecordDeactivated(rpcStatus)) {
          return true;
        }
      }
    } catch {
      // Fall back to direct lookup if RPC isn't deployed yet
    }

    // 4. Best-effort direct table check
    if (normalizedPhone) {
      try {
        const { data: rows } = await supabase
          .from('circle_managers')
          .select('*')
          .limit(100);
        if (Array.isArray(rows)) {
          const matchedRow = rows.find(
            (r: any) =>
              normalizePhoneNumber(r?.phone || '') === normalizedPhone || r?.id === trimmed
          );
          if (matchedRow && isManagerRecordDeactivated(matchedRow)) {
            return true;
          }
        }
      } catch {
        // Non-blocking if RLS restricts unauthenticated lookup
      }
    }

    return false;
  };

  const forceDeactivatedLogout = async (notice: string = DEACTIVATED_MANAGER_MESSAGE) => {
    if (forceLogoutInFlightRef.current) return;
    forceLogoutInFlightRef.current = true;
    try {
      await logout({ clearAllPuritKeys: true });
      setAuthNotice(notice);
    } finally {
      forceLogoutInFlightRef.current = false;
    }
  };

  // Load complete manager profile and related data (deduplicated for concurrent callers)
  const loadManagerProfile = async (userId: string, authUser?: any) => {
    const existing = inFlightProfileLoadRef.current.get(userId);
    if (existing) {
      await existing;
      return;
    }

    const loadPromise = (async () => {
      try {
        const isAdminLocal =
          typeof window !== 'undefined' && localStorage.getItem('purit_admin_authenticated') === 'true';
        const isAdminUser =
          authUser?.email === 'admin_sys_circle@puritcircle.com' ||
          authUser?.user_metadata?.name === 'Admin System';

        // Never treat Admin System account as a manager, and never auto-open Admin unless authenticated as Admin
        if (isAdminUser || isAdminLocal) {
          if (isAdminLocal) {
            setRole('admin');
            setIsAuthenticated(true);
            setIsRewardsReady(true);
          }
          return;
        }

        setIsRewardsReady(false);

        const { data: profile, error } = await supabase
          .from('circle_managers')
          .select('*')
          .eq('id', userId)
          .maybeSingle();

        if (error) {
          console.error('Error fetching manager profile:', error);
        }

        if (profile?.name === 'Admin System' || profile?.phone === 'admin_sys_circle') {
          if (isAdminLocal) {
            setRole('admin');
            setIsAuthenticated(true);
            setIsRewardsReady(true);
          }
          return;
        }

        // Enforce strict DB existence and active status on session restoration / login / refresh
        if (profile && isManagerRecordDeactivated(profile)) {
          await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
          return;
        }
        if (!profile) {
          const authMetaPhone = normalizePhoneNumber(
            String(authUser?.user_metadata?.phone || '')
          );
          const isActiveSignupRace =
            Boolean(pendingSignupPhoneRef.current) &&
            Boolean(authMetaPhone) &&
            pendingSignupPhoneRef.current === authMetaPhone;
          if (isActiveSignupRace) {
            return;
          }

          const isDeactivatedPreCheck = await checkManagerDeactivatedByIdentifier(
            authUser?.email || authUser?.user_metadata?.phone || userId
          );
          await forceDeactivatedLogout(
            isDeactivatedPreCheck
              ? DEACTIVATED_MANAGER_MESSAGE
              : 'Your session is no longer valid because this manager account was removed or deactivated by Admin. Please contact support.'
          );
          return;
        }

        let manager: Manager;
        const rawRefCode = String(profile.referred_by_code || profile.referred_by || authUser?.user_metadata?.referred_by || '').trim().toUpperCase();
        let uplineLookupManagers = allManagers;
        let uplineResolvedName: string | null = profile?.referred_by_name || null;

        if (rawRefCode && !isInitialSystemReferralCode(rawRefCode)) {
          const alreadyInList = allManagers.find(
            m => m.referralCode?.trim().toUpperCase() === rawRefCode.toUpperCase()
          );
          if (!alreadyInList) {
            try {
              const { data: uplineRow } = await supabase
                .from('circle_managers')
                .select('*')
                .ilike('referral_code', rawRefCode)
                .maybeSingle();
              const fetchedUplineName = (uplineRow?.full_name || uplineRow?.name || '').trim();
              if (fetchedUplineName) {
                uplineResolvedName = fetchedUplineName;
                uplineLookupManagers = [
                  ...allManagers,
                  {
                    ...EMPTY_MANAGER,
                    id: uplineRow.id || `upline_${rawRefCode}`,
                    name: fetchedUplineName,
                    referralCode: uplineRow.referral_code || rawRefCode.toUpperCase(),
                  },
                ];
              }
            } catch {
              // Fall back to existing state if upline query is unavailable
            }
          }
        }

        const rawProfileRefCode = String(profile.referred_by_code || profile.referred_by || '').trim().toUpperCase();
        const resolvedRef = rawProfileRefCode
          ? resolveReferrerInfo(rawProfileRefCode, uplineLookupManagers, uplineResolvedName)
          : null;
        manager = {
          id: profile.id,
          name: profile.full_name || profile.name || 'Manager',
          mobile: profile.phone || '',
          referralCode: String(profile.referral_code || '').trim().toUpperCase(),
          referredByCode: resolvedRef
            ? (isInitialSystemReferralCode(rawProfileRefCode) ? INITIAL_SYSTEM_REFERRER_CODE : resolvedRef.code.trim().toUpperCase())
            : undefined,
          referredById: profile.referred_by_id || undefined,
          referredByName: resolvedRef?.name,
          registeredDate: profile.created_at ? profile.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
          status: mapManagerRecordStatus(profile),
          isActive: !isManagerRecordDeactivated(profile),
          deactivatedAt: profile.deactivated_at || null,
          referredRestaurantsCount: 0,
          totalSalesGenerated: 0,
          // Do not seed walletBalance / totalRewardsEarned from raw DB columns before live sales & deduplicated referral bonuses resolve
          walletBalance: 0,
          totalRewardsEarned: 0,
          firstOrderBonusClaimed: profile.first_order_bonus_claimed ?? false,
          referralBonusEarned: 0,
        };

        setCurrentManager(manager);
        setAllManagers([manager]);

        // Wait for all required reward, restaurant, referral, and ledger queries before exposing authenticated UI
        await Promise.all([
          fetchManagerRestaurants(manager.id, manager),
          fetchReferredManagers(manager.referralCode, manager.id),
          fetchWalletTransactions(manager.id),
        ]);

        setIsRewardsReady(true);
        setRole('manager');
        setIsAuthenticated(true);
      } catch (err) {
        console.error('Failed to load manager profile:', err);
      } finally {
        inFlightProfileLoadRef.current.delete(userId);
      }
    })();

    inFlightProfileLoadRef.current.set(userId, loadPromise);
    await loadPromise;
  };

  // Refresh data explicitly on demand
  const refreshData = async () => {
    await refreshProductCommissions();
    if (currentManager?.id) {
      await loadManagerProfile(currentManager.id);
    } else if (role === 'admin' && isAuthenticated) {
      const mgrs = await fetchAllCircleManagers();
      await fetchAllRestaurants(mgrs);
    }
  };

  // Fetch all registered managers from public.circle_managers, and recover passwords via Admin RPC
  const fetchAllCircleManagers = async (): Promise<Manager[]> => {
    try {
      const isAdminLocal =
        typeof window !== 'undefined' && localStorage.getItem('purit_admin_authenticated') === 'true';

      // 1. Check current session; ONLY sign in as Admin System when explicitly in Admin mode
      const { data: currentSession } = await supabase.auth.getSession();
      let activeSession = currentSession?.session;
      if (isAdminLocal && activeSession?.user?.email !== 'admin_sys_circle@puritcircle.com') {
        const { data: adminAuth } = await supabase.auth.signInWithPassword({
          email: 'admin_sys_circle@puritcircle.com',
          password: 'password123',
        });
        if (adminAuth?.session) {
          activeSession = adminAuth.session;
        }
      }

      if (!activeSession && !isAdminLocal) {
        return [];
      }

      const isAdminSession = isAdminLocal && activeSession?.user?.email === 'admin_sys_circle@puritcircle.com';

      const [mgrRes, rpcPassRes] = await Promise.all([
        supabase
          .from('circle_managers')
          .select('*')
          .order('created_at', { ascending: false }),
        isAdminSession
          ? supabase.rpc('get_circle_manager_passwords')
          : Promise.resolve({ data: null, error: null }),
      ]);

      const { data, error } = mgrRes;
      if (error) {
        console.error('Error fetching circle managers:', error);
      }

      const rpcPasswordMap = new Map<string, string>();
      if (rpcPassRes?.data && Array.isArray(rpcPassRes.data)) {
        rpcPassRes.data.forEach((row: { id?: string; login_password?: string | null }) => {
          if (row?.id && row.login_password) {
            rpcPasswordMap.set(row.id, row.login_password);
          }
        });
      } else if (rpcPassRes?.error) {
        console.warn('get_circle_manager_passwords RPC unavailable (run latest SQL migration):', rpcPassRes.error.message);
      }

      let mapped: Manager[] = [];
      if (data && data.length > 0) {
        mapped = data
          .filter((m: any) => m.name !== 'Admin System' && !m.name?.toLowerCase().includes('admin system') && m.phone !== 'admin_sys_circle')
          .map((m: any) => {
            const resolvedPass =
              rpcPasswordMap.get(m.id) ||
              m.login_password ||
              localStorage.getItem(`purit_manager_password_${m.id}`) ||
              localStorage.getItem(`purit_manager_password_${m.phone}`) ||
              localStorage.getItem(`purit_manager_password_${m.referral_code}`) ||
              '';

            if (resolvedPass) {
              try {
                localStorage.setItem(`purit_manager_password_${m.id}`, resolvedPass);
                if (m.phone) localStorage.setItem(`purit_manager_password_${m.phone}`, resolvedPass);
                if (m.referral_code) localStorage.setItem(`purit_manager_password_${m.referral_code}`, resolvedPass);
              } catch {
                // Ignore localStorage quota issues
              }
            }

            const normalizedSelfCode = String(m.referral_code || '').trim().toUpperCase();
            const normalizedSponsorCode = String(m.referred_by_code || m.referred_by || '').trim().toUpperCase();
            return {
              id: m.id,
              name: m.full_name || m.name || 'Manager',
              mobile: m.phone || '',
              referralCode: normalizedSelfCode,
              referredByCode: normalizedSponsorCode || undefined,
              referredById: m.referred_by_id || undefined,
              referredByName: m.referred_by_name || undefined,
              registeredDate: m.created_at ? m.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
              status: mapManagerRecordStatus(m),
              isActive: !isManagerRecordDeactivated(m),
              deactivatedAt: m.deactivated_at || null,
              referredRestaurantsCount: 0,
              totalSalesGenerated: 0,
              walletBalance: Number(m.wallet_balance) || 0,
              totalRewardsEarned: Number(m.wallet_balance) || 0,
              firstOrderBonusClaimed: m.first_order_bonus_claimed ?? false,
              referralBonusEarned: Number(m.referral_bonus) || 0,
              password: resolvedPass || '',
            };
          });

        // Resolve referredByName strictly using exact referral code match (1001 -> Initial System Manager)
        mapped.forEach(m => {
          if (m.referredByCode) {
            const resolved = resolveReferrerInfo(m.referredByCode, mapped, m.referredByName);
            m.referredByName = resolved.name;
            if (isInitialSystemReferralCode(m.referredByCode)) {
              m.referredByCode = INITIAL_SYSTEM_REFERRER_CODE;
            }
          }
        });
      }

      // 2. Query customers, circle_restaurant_requests & live public.sales for accurate per-manager totals
      const [custRes, reqRes] = await Promise.all([
        (async () => {
          const full = await supabase
            .from('customers')
            .select('id, circle_manager_id, phone, gstin, name, shopName, email, address, balance, route, orgId, personal_percentage, product_percentages');
          if (!full.error) return full;
          return supabase
            .from('customers')
            .select('id, circle_manager_id, phone, gstin, name, shopName, email, address, balance, route, orgId');
        })(),
        supabase
          .from('circle_restaurant_requests')
          .select('*')
          .order('created_at', { ascending: false }),
      ]);

      const custData = custRes.data || [];
      const reqData = reqRes.data || [];

      if (custData.length > 0) {
        custData.forEach((c: any) => {
          const mgrId = c.circle_manager_id;

          // Read-only fallback for legacy MGR: records created prior to migration
          if (c.gstin && c.gstin.includes('MGR:')) {
            const mgrSection = c.gstin.split('MGR:')[1];
            if (mgrSection) {
              const parts = mgrSection.split(':');
              const pass = parts[2] || parts[3];
              const codeOrPhone = parts[1];
              const name = parts[0];
              if (pass) {
                const matched = mapped.find(m =>
                  !m.password && (
                    (mgrId && m.id === mgrId) ||
                    (c.phone && m.mobile === c.phone) ||
                    (codeOrPhone && m.referralCode?.toUpperCase() === codeOrPhone.toUpperCase()) ||
                    (codeOrPhone && m.mobile === codeOrPhone) ||
                    (name && m.name.toLowerCase() === name.toLowerCase())
                  )
                );
                if (matched) {
                  matched.password = pass;
                  try {
                    localStorage.setItem(`purit_manager_password_${matched.id}`, pass);
                    if (matched.mobile) localStorage.setItem(`purit_manager_password_${matched.mobile}`, pass);
                    if (matched.referralCode) localStorage.setItem(`purit_manager_password_${matched.referralCode}`, pass);
                  } catch {
                    // Ignore storage error
                  }
                }
              }
            }
          }
        });
      }

      const { erpActiveMap, erpNameMap, hasErpSnapshot } = await fetchErpPresenceMap(reqData, custRes.error);
      const mappedRestaurants = mapRequestsAndCustomers(reqData, custData, mapped, {
        erpActiveMap,
        erpNameMap,
        hasErpSnapshot,
      });
      const { restaurantsWithSales, transactions } = await fetchLiveRestaurantSales(
        reqData,
        custData,
        mappedRestaurants
      );

      // Compute live sales & sales-commission-only walletBalance for EVERY manager from public.sales
      const perReferralBonus = directReferralBonus || 2000;
      const baseMapped = mapped.map(mgr =>
        computeManagerLiveStats(mgr, restaurantsWithSales, transactions, rewardClaims)
      );
      mapped = baseMapped.map(mgr => {
        const computedRefBonus = computeDeduplicatedReferralBonus(
          mgr,
          baseMapped,
          restaurantsWithSales,
          transactions,
          [],
          perReferralBonus
        );
        return {
          ...mgr,
          referralBonusEarned: computedRefBonus,
        };
      });

      // If currentManager is logged in, ensure currentManager is also in allManagers
      if (currentManager?.id && !mapped.some(m => m.id === currentManager.id)) {
        mapped.unshift(
          computeManagerLiveStats(currentManager, restaurantsWithSales, transactions, rewardClaims)
        );
      }

      setAllManagers(mapped);
      void syncQualifiedReferralBonusesToDb(restaurantsWithSales, transactions, mapped);

      if (currentManager?.id) {
        const matchedSelf = mapped.find(m => m.id === currentManager.id);
        if (matchedSelf?.referredByName && !isPlaceholderReferrerName(matchedSelf.referredByName, matchedSelf.referredByCode)) {
          setCurrentManager(prev =>
            prev?.id === matchedSelf.id
              ? {
                  ...prev,
                  referredByName: matchedSelf.referredByName,
                  referredByCode: matchedSelf.referredByCode || prev.referredByCode,
                }
              : prev
          );
        }
      }

      return mapped;
    } catch (err) {
      console.error('Exception fetching all circle managers:', err);
      return [];
    }
  };

  // Synchronize browser URL bar dynamically with the active screen
  // Synchronize browser URL bar and persisted active tab only after auth restoration completes
  useEffect(() => {
    if (typeof window === 'undefined' || isAuthLoading) return;
    const currentSubView = role === 'admin' ? adminSubView : managerSubView;
    const targetPath = getPathForView(role, currentSubView, isAuthenticated);

    if (isAuthenticated) {
      try {
        if (role === 'admin') {
          localStorage.setItem('purit_admin_subview', adminSubView);
        } else {
          localStorage.setItem('purit_manager_subview', managerSubView);
        }
      } catch {
        // Ignore storage error
      }
    }

    if (window.location.pathname !== targetPath) {
      window.history.pushState({ role, subView: currentSubView }, '', targetPath);
    }
  }, [role, managerSubView, adminSubView, isAuthenticated, isAuthLoading]);

  // Handle browser Back / Forward buttons
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = () => {
      const isAdminLocal = localStorage.getItem('purit_admin_authenticated') === 'true';
      const match = getViewForPath(window.location.pathname);
      if (match) {
        if (match.role === 'admin' && !isAdminLocal) {
          setRole('manager');
          setIsAuthenticated(false);
          return;
        }
        setRole(match.role);
        if (match.role === 'admin') {
          setAdminSubView(match.view as AdminSubView);
        } else {
          setManagerSubView(match.view as ManagerSubView);
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Auth session initialization and change listener
  useEffect(() => {
    const isAdminUser = (u: any) =>
      u?.email === 'admin_sys_circle@puritcircle.com' || u?.user_metadata?.name === 'Admin System';

    const currentRoute = typeof window !== 'undefined' ? getViewForPath(window.location.pathname) : null;
    const isAdminSavedOnMount =
      typeof window !== 'undefined' && localStorage.getItem('purit_admin_authenticated') === 'true';
    const allowInitialAdmin = isAdminSavedOnMount && currentRoute?.role === 'admin';

    // Never auto-open Admin dashboard on root URL (/) even if stale flags remain in storage
    if (!allowInitialAdmin && typeof window !== 'undefined' && currentRoute?.role !== 'admin' && isAdminSavedOnMount) {
      localStorage.removeItem('purit_admin_authenticated');
    }

    if (allowInitialAdmin) {
      fetchAllCircleManagers().then((mgrs) => {
        fetchAllRestaurants(mgrs);
      });
    }

    supabase.auth
      .getSession()
      .then(async ({ data: { session } }) => {
        const isAdminLocal = localStorage.getItem('purit_admin_authenticated') === 'true';

        if (session?.user) {
          if (isAdminUser(session.user)) {
            if (isAdminLocal && allowInitialAdmin) {
              setRole('admin');
              setIsAuthenticated(true);
            } else {
              // Clear stale Admin System auth session so / always opens Manager Sign In / Sign Up
              try {
                await supabase.auth.signOut();
              } catch (e) {
                console.warn('Stale admin session signOut note:', e);
              }
              setRole('manager');
              setIsAuthenticated(false);
            }
            return;
          }

          if (isAdminLocal && allowInitialAdmin) {
            setRole('admin');
            setIsAuthenticated(true);
            return;
          }

          await loadManagerProfile(session.user.id, session.user);
        } else if (allowInitialAdmin) {
          setRole('admin');
          setIsAuthenticated(true);
        } else {
          setRole('manager');
          setIsAuthenticated(false);
        }
      })
      .catch((err) => {
        console.warn('Session restoration error:', err);
        if (!allowInitialAdmin) {
          setRole('manager');
          setIsAuthenticated(false);
        }
      })
      .finally(() => {
        setIsAuthLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      const isAdminLocal = localStorage.getItem('purit_admin_authenticated') === 'true';
      if (session?.user) {
        if (isAdminUser(session.user)) {
          if (isAdminLocal) {
            setRole('admin');
            setIsAuthenticated(true);
          } else {
            setRole('manager');
            setIsAuthenticated(false);
          }
        } else if (isAdminLocal) {
          setRole('admin');
          setIsAuthenticated(true);
        } else {
          loadManagerProfile(session.user.id, session.user);
        }
      } else if (!isAdminLocal) {
        setIsAuthenticated(false);
        setIsRewardsReady(false);
        setRole('manager');
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Real-time subscriptions for wallet_balance, referral_code, restaurant requests, customers & transactions
  useEffect(() => {
    const channels: ReturnType<typeof supabase.channel>[] = [];

    if (currentManager?.id) {
      // 1. Real-time updates on circle_managers (status revocation, wallet_balance, referral_code)
      channels.push(
        supabase
          .channel(`realtime:manager:${currentManager.id}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'circle_managers',
              filter: `id=eq.${currentManager.id}`,
            },
            (payload) => {
              if (payload.eventType === 'DELETE') {
                void forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
                return;
              }
              const row = payload.new as any;
              if (row) {
                if (isManagerRecordDeactivated(row)) {
                  persistLocalManagerStatus(currentManager.id, 'deactivated', row.phone || currentManager.mobile);
                  void forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
                  return;
                }
                setCurrentManager(prev => ({
                  ...prev,
                  referralCode: row.referral_code || prev.referralCode,
                  name: row.name || prev.name,
                  mobile: row.phone || prev.mobile,
                  status: mapManagerRecordStatus(row),
                  isActive: !isManagerRecordDeactivated(row),
                  firstOrderBonusClaimed: row.first_order_bonus_claimed ?? prev.firstOrderBonusClaimed,
                }));
              }
            }
          )
          .subscribe()
      );

      // 2. Real-time updates on circle_managers for referred managers (case-insensitive code or referred_by_id)
      if (currentManager.referralCode || currentManager.id) {
        const myRefCodeUpper = (currentManager.referralCode || '').trim().toUpperCase();
        channels.push(
          supabase
            .channel(`realtime:referrals:${currentManager.id}`)
            .on(
              'postgres_changes',
              {
                event: '*',
                schema: 'public',
                table: 'circle_managers',
              },
              (payload) => {
                const changedRow = (payload.new || payload.old) as any;
                if (!changedRow || changedRow.id === currentManager.id) return;
                const rowRefCode = String(changedRow.referred_by_code || changedRow.referred_by || '').trim().toUpperCase();
                const matchesRef =
                  changedRow.referred_by_id === currentManager.id ||
                  (myRefCodeUpper && rowRefCode === myRefCodeUpper);
                if (matchesRef) {
                  void fetchReferredManagers(currentManager.referralCode, currentManager.id);
                  void fetchManagerRestaurants(currentManager.id, currentManager);
                }
              }
            )
            .subscribe()
        );
      }

      // 3. Real-time updates on circle_transactions
      channels.push(
        supabase
          .channel(`realtime:tx:${currentManager.id}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'circle_transactions',
              filter: `manager_id=eq.${currentManager.id}`,
            },
            () => {
              fetchWalletTransactions(currentManager.id);
            }
          )
          .subscribe()
      );
    }

    if (currentManager?.id || (isAuthenticated && role === 'admin')) {
      const scopeKey = currentManager?.id || 'admin';
      const refreshRestaurants = () => {
        if (role === 'admin' || !currentManager?.id) {
          fetchAllRestaurants();
        } else {
          fetchManagerRestaurants(currentManager.id);
        }
      };

      const handleErpCustomerRealtime = (payload: any) => {
        if (payload?.eventType === 'UPDATE' && payload.new) {
          const updated = payload.new as any;
          if (
            updated.route === 'manager_account' ||
            updated.shopName === '[MANAGER_CREDENTIALS]'
          ) {
            return;
          }
          const updatedName = resolveErpCustomerName(updated);
          const updatedPhone = normalizePhoneNumber(updated.phone || '');
          const updatedPuritCode = String(updated.orgId || '').trim().toUpperCase();

          if (updatedName) {
            const matchedIds = new Set<string>();
            setRestaurants(prev =>
              prev.map(r => {
                const restPhone = normalizePhoneNumber(r.mobile || '');
                const matches =
                  r.customerId === updated.id ||
                  r.id === updated.id ||
                  (r.mappedPurityId &&
                    (r.mappedPurityId === updated.id ||
                      r.mappedPurityId.toUpperCase() === updatedPuritCode ||
                      String(updated.gstin || '').toUpperCase().includes(r.mappedPurityId.toUpperCase()))) ||
                  (updatedPhone.length === 10 && restPhone === updatedPhone);

                if (!matches) return r;
                matchedIds.add(r.id);
                if (r.customerId) matchedIds.add(r.customerId);
                return {
                  ...r,
                  restaurantName: updatedName,
                  mobile: updated.phone || r.mobile,
                  email: updated.email || r.email,
                  address: updated.address || r.address,
                };
              })
            );

            setSalesTransactions(prev =>
              prev.map(tx =>
                tx.restaurantId === updated.id || matchedIds.has(tx.restaurantId)
                  ? { ...tx, restaurantName: updatedName }
                  : tx
              )
            );
          }
        }
        refreshRestaurants();
      };

      // 4. Real-time updates on circle_restaurant_requests
      channels.push(
        supabase
          .channel(`realtime:restaurant_requests:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'circle_restaurant_requests',
            },
            refreshRestaurants
          )
          .subscribe()
      );

      // 5. Real-time INSERT/UPDATE/DELETE events on Purit ERP public.customers
      channels.push(
        supabase
          .channel(`realtime:customers:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'customers',
            },
            handleErpCustomerRealtime
          )
          .subscribe()
      );

      // 6. Real-time INSERT/update events on public.sales so new orders appear live
      channels.push(
        supabase
          .channel(`realtime:sales:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'sales',
            },
            refreshRestaurants
          )
          .subscribe()
      );

      // 7. Load product-wise commission rules & Purit ERP catalog, and subscribe to live updates
      refreshProductCommissions();

      channels.push(
        supabase
          .channel(`realtime:product_commissions:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'circle_product_commissions',
            },
            () => {
              refreshProductCommissions();
            }
          )
          .subscribe()
      );

      channels.push(
        supabase
          .channel(`realtime:items:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'items',
            },
            () => {
              refreshProductCommissions();
            }
          )
          .subscribe()
      );

      channels.push(
        supabase
          .channel(`realtime:rate_history:${scopeKey}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'circle_restaurant_rate_history',
            },
            refreshRestaurants
          )
          .subscribe()
      );
    }

    return () => {
      channels.forEach(ch => supabase.removeChannel(ch));
    };
  }, [currentManager?.id, currentManager?.referralCode, isAuthenticated, role]);

  // Re-verify active manager status on route/tab changes, window focus, and periodic intervals
  useEffect(() => {
    if (!isAuthenticated || role !== 'manager' || !currentManager?.id) return;

    let cancelled = false;
    const verifyActiveSession = async () => {
      if (cancelled) return;
      if (isManagerRecordDeactivated({ id: currentManager.id, status: currentManager.status, isActive: currentManager.isActive })) {
        await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
        return;
      }

      try {
        const [{ data: mgrRow, error: mgrErr }, { error: userErr }] = await Promise.all([
          supabase
            .from('circle_managers')
            .select('*')
            .eq('id', currentManager.id)
            .maybeSingle(),
          supabase.auth.getUser(),
        ]);

        if (cancelled) return;

        // If the manager row was deleted OR deactivated/inactive, force immediate logout
        if (!mgrErr && !mgrRow) {
          await forceDeactivatedLogout(
            'Your manager account was removed or deactivated by Admin. Please contact support.'
          );
          return;
        }

        if (mgrRow && isManagerRecordDeactivated(mgrRow)) {
          persistLocalManagerStatus(currentManager.id, 'deactivated', mgrRow.phone || currentManager.mobile);
          await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
          return;
        }

        const authErrMsg = String(userErr?.message || '').toLowerCase();
        if (
          authErrMsg.includes('banned') ||
          authErrMsg.includes('user from sub claim') ||
          authErrMsg.includes('not found') ||
          authErrMsg.includes('session_not_found') ||
          authErrMsg.includes('invalid claim')
        ) {
          await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
        }
      } catch {
        // Ignore transient offline network errors
      }
    };

    void verifyActiveSession();

    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void verifyActiveSession();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const intervalId = window.setInterval(() => {
      void verifyActiveSession();
    }, 25000);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [isAuthenticated, role, currentManager?.id, currentManager?.status, currentManager?.isActive, managerSubView]);

  // Requirement 2: Add Restaurant
  // Saves submitted restaurant to public.circle_restaurant_requests with status: 'pending' (NOT public.customers)
  const addRestaurantReferral = async (data: Partial<RestaurantReferral>): Promise<{ success: boolean; message: string }> => {
    if (!currentManager?.id) {
      return { success: false, message: 'Please log in as a manager to add a restaurant.' };
    }

    const generatedId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const restaurantName = (data.restaurantName || 'Unnamed Outlet').trim();
    const contactName = (data.contactPerson || data.ownerName || restaurantName).trim();
    const phone = (data.mobile || '').trim();

    try {
      // Resolve referring upline manager (Manager A) strictly by exact code (1001 is Initial System Manager, not A1001)
      let referrerMgrId: string | null = null;
      let referrerMgrName: string | null = null;
      let referrerRefCode: string | null = currentManager.referredByCode?.trim().toUpperCase() || null;

      if (referrerRefCode && !isInitialSystemReferralCode(referrerRefCode)) {
        const localUpline = allManagers.find(
          m => m.id !== currentManager.id && m.referralCode?.trim().toUpperCase() === referrerRefCode
        );
        if (localUpline) {
          referrerMgrId = localUpline.id;
          referrerMgrName = localUpline.name;
          referrerRefCode = localUpline.referralCode;
        } else {
          try {
            const { data: fullRef } = await supabase.rpc('resolve_circle_referrer', {
              code_input: referrerRefCode,
            });
            if (Array.isArray(fullRef) && fullRef.length > 0 && fullRef[0]?.id && fullRef[0].id !== currentManager.id) {
              referrerMgrId = fullRef[0].id;
              referrerMgrName = fullRef[0].name || null;
              referrerRefCode = fullRef[0].referral_code || referrerRefCode;
            }
          } catch {
            // Fallback to direct circle_managers lookup below
          }

          if (!referrerMgrId && referrerRefCode) {
            const { data: uplineRow } = await supabase
              .from('circle_managers')
              .select('id, name, referral_code')
              .ilike('referral_code', referrerRefCode)
              .maybeSingle();
            if (uplineRow && uplineRow.id !== currentManager.id) {
              referrerMgrId = uplineRow.id;
              referrerMgrName = uplineRow.name;
              referrerRefCode = uplineRow.referral_code;
            }
          }
        }
      }
      if (referrerMgrId === currentManager.id) {
        referrerMgrId = null;
      }

      // Resolve authoritative manager name & referral_code from public.circle_managers
      let actualManagerName = currentManager.name || 'Manager';
      let actualManagerCode = (
        allManagers.find(m => m.id === currentManager.id)?.referralCode ||
        currentManager.referralCode ||
        ''
      ).trim();

      if (currentManager.id) {
        const { data: ownMgrRow } = await supabase
          .from('circle_managers')
          .select('name, referral_code')
          .eq('id', currentManager.id)
          .maybeSingle();
        if (ownMgrRow?.referral_code) {
          actualManagerCode = ownMgrRow.referral_code.trim();
        }
        if (ownMgrRow?.name) {
          actualManagerName = ownMgrRow.name.trim();
        }
      }

      const basePayload = {
        id: generatedId,
        name: restaurantName,
        shop_name: restaurantName,
        phone,
        manager_id: currentManager.id,
        status: 'pending',
        owner_name: data.ownerName?.trim() || contactName,
        contact_person: contactName,
        email: data.email?.trim() || null,
        address: data.address?.trim() || null,
        city: data.city?.trim() || 'Kochi',
        state: data.state?.trim() || 'Kerala',
        pin_code: data.pinCode?.trim() || null,
        gst_number: data.gstNumber?.trim() || null,
        category: data.category || 'Casual Dining',
        remarks: data.remarks?.trim() || null,
        manager_name: actualManagerName,
        manager_referral_code: actualManagerCode || null,
      };

      let { error } = await supabase
        .from('circle_restaurant_requests')
        .insert({
          ...basePayload,
          referrer_manager_id: referrerMgrId,
          referrer_manager_name: referrerMgrName,
          referrer_referral_code: referrerRefCode,
          forwarded_by_referrer: false,
        });

      // Fallback if 20261201_referral_workflow.sql migration hasn't been applied yet
      if (error && error.message?.toLowerCase().includes('column')) {
        const retry = await supabase
          .from('circle_restaurant_requests')
          .insert(basePayload);
        error = retry.error;
      }

      if (error) {
        console.error('Failed to insert into public.circle_restaurant_requests:', error);
        return {
          success: false,
          message: `Failed to submit restaurant request: ${error.message}`,
        };
      }

      // Step 1: Queue notification strictly to Referrer (NEVER to submitting manager's own state)
      // Optional DB persistence in circle_notifications if deployed (referrerMgrId receives it via their own session/realtime)
      if (referrerMgrId && referrerMgrId !== currentManager.id) {
        void (async () => {
          try {
            await supabase.from('circle_notifications').insert({
              recipient_id: referrerMgrId,
              recipient_role: 'manager',
              kind: 'referral_restaurant_added',
              title: 'Referred Manager Added a Restaurant',
              message: `${actualManagerName} (${actualManagerCode || 'Code'}) has added a new restaurant: ${restaurantName}.`,
              restaurant_id: generatedId,
              downline_manager_id: currentManager.id,
            });
          } catch {
            // Optional table; referrer also receives this dynamically via syncPendingVerificationNotifications
          }
        })();
      }

      // Confirmation notification for the submitting manager themselves
      const submitterConfirmation: NotificationItem = {
        id: `notif_mgr_submit_${generatedId}`,
        recipientRole: 'manager',
        managerId: currentManager.id,
        kind: 'system',
        title: 'Restaurant Submitted',
        message: `"${restaurantName}" is pending Admin verification.`,
        type: 'info',
        timestamp: 'Just now',
        isRead: false,
        status: 'pending',
        restaurantId: generatedId,
      };

      // Admin verification request notification
      const adminAlert: NotificationItem = {
        id: `notif_adm_verif_${generatedId}`,
        recipientRole: 'admin',
        kind: 'verification',
        title: 'New Restaurant Submitted for Verification',
        message: `${actualManagerName} submitted "${restaurantName}" (${phone}) for verification.`,
        type: 'warning',
        timestamp: 'Just now',
        isRead: false,
        restaurantId: generatedId,
        forwardedByReferrer: false,
        referrerManagerId: referrerMgrId || undefined,
        referrerManagerName: referrerMgrName || undefined,
        referrerReferralCode: referrerRefCode || undefined,
        downlineManagerId: currentManager.id,
        verificationData: {
          restaurantName,
          ownerName: data.ownerName || contactName,
          contactPerson: contactName,
          phone,
          email: data.email || '',
          address: data.address || '',
          city: data.city || 'Kochi',
          state: data.state || 'Kerala',
          pinCode: data.pinCode || '',
          gstNumber: data.gstNumber || undefined,
          category: data.category || 'Casual Dining',
          remarks: data.remarks || undefined,
          managerName: actualManagerName,
          managerReferralCode: actualManagerCode,
        },
      };

      setNotifications(prev => [submitterConfirmation, adminAlert, ...prev]);

      // Refetch manager's submitted requests & approved restaurants
      await fetchManagerRestaurants(currentManager.id);

      return {
        success: true,
        message: `Restaurant "${restaurantName}" submitted successfully! Sent to Admin for verification and approval.`,
      };
    } catch (err: any) {
      console.error('Error adding restaurant:', err);
      return {
        success: false,
        message: err.message || 'An unexpected error occurred while adding the restaurant.',
      };
    }
  };

  // Step 2: Referring Manager (Manager A) forwards downline Manager B's restaurant to Admin for approval & bonus payout
  const forwardRestaurantToAdmin = async (
    requestId: string
  ): Promise<{ success: boolean; message: string }> => {
    if (!currentManager?.id) {
      return { success: false, message: 'Please log in as a manager first.' };
    }

    const target = restaurants.find(r => r.id === requestId);
    const bonusAmt = directReferralBonus || 2000;
    const nowIso = new Date().toISOString();

    try {
      const { error } = await supabase
        .from('circle_restaurant_requests')
        .update({
          forwarded_by_referrer: true,
          forwarded_at: nowIso,
          referrer_manager_id: currentManager.id,
          referrer_manager_name: currentManager.name,
          referrer_referral_code: currentManager.referralCode,
        })
        .eq('id', requestId);

      if (error) {
        console.error('Failed to forward restaurant to Admin:', error);
        return {
          success: false,
          message: `Could not forward to Admin: ${error.message}`,
        };
      }

      setRestaurants(prev =>
        prev.map(r =>
          r.id === requestId
            ? {
                ...r,
                forwardedByReferrer: true,
                forwardedAt: nowIso,
                referrerManagerId: currentManager.id,
                referrerManagerName: currentManager.name,
                referrerReferralCode: currentManager.referralCode,
              }
            : r
        )
      );

      setNotifications(prev => {
        let foundAdminNotif = false;
        const updated = prev.map(n => {
          if (n.restaurantId === requestId && n.recipientRole === 'manager') {
            return {
              ...n,
              isRead: true,
              forwardedByReferrer: true,
            };
          }
          if (n.restaurantId === requestId && n.recipientRole === 'admin') {
            foundAdminNotif = true;
            return {
              ...n,
              isRead: false,
              forwardedByReferrer: true,
              referrerManagerId: currentManager.id,
              referrerManagerName: currentManager.name,
              referrerReferralCode: currentManager.referralCode,
              title: 'Forwarded Referral Verification Request',
              message: `${currentManager.name} verified and forwarded ${target?.managerName || 'referred manager'}'s restaurant "${target?.restaurantName || 'Restaurant'}" for approval (₹${bonusAmt.toLocaleString('en-IN')} bonus unlocks after first sale).`,
              timestamp: 'Forwarded Just Now',
            };
          }
          return n;
        });

        if (!foundAdminNotif && target) {
          updated.unshift({
            id: `notif_adm_verif_${requestId}`,
            recipientRole: 'admin',
            kind: 'verification',
            title: 'Forwarded Referral Verification Request',
            message: `${currentManager.name} verified and forwarded ${target.managerName}'s restaurant "${target.restaurantName}" (${target.mobile || 'No phone'}) for approval (₹${bonusAmt.toLocaleString('en-IN')} bonus unlocks after first sale).`,
            type: 'warning',
            timestamp: 'Forwarded Just Now',
            isRead: false,
            restaurantId: requestId,
            forwardedByReferrer: true,
            referrerManagerId: currentManager.id,
            referrerManagerName: currentManager.name,
            referrerReferralCode: currentManager.referralCode,
            downlineManagerId: target.managerId,
            verificationData: {
              restaurantName: target.restaurantName,
              ownerName: target.ownerName,
              contactPerson: target.contactPerson,
              phone: target.mobile,
              email: target.email,
              address: target.address,
              city: target.city,
              state: target.state,
              pinCode: target.pinCode,
              gstNumber: target.gstNumber,
              category: target.category,
              remarks: target.remarks,
              managerName: target.managerName,
              managerReferralCode:
                allManagers.find(m => m.id === target.managerId)?.referralCode ||
                target.managerReferralCode ||
                '—',
            },
          });
        }

        return updated;
      });

      return {
        success: true,
        message: `"${target?.restaurantName || 'Restaurant'}" has been sent to Admin for approval and referral reward payout.`,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err.message || 'Failed to forward request to Admin.',
      };
    }
  };

  const persistOwnManagerPassword = async (userId: string, password: string) => {
    try {
      const { error: rpcErr } = await supabase.rpc('sync_own_manager_password', { new_password: password });
      if (rpcErr) {
        await supabase.from('circle_managers').update({ login_password: password }).eq('id', userId);
      }
    } catch {
      // Non-blocking if SQL migration has not been executed yet
    }
  };

  // Requirement 1: Signup & Login with Supabase Auth & public.circle_managers
  const registerManager = async (data: {
    name: string;
    mobile: string;
    referralCode: string;
    password?: string;
  }): Promise<{ success: boolean; message: string }> => {
    try {
      setAuthNotice(null);
      const rawIdentifier = data.mobile.trim();
      const cleanPhone = normalizePhoneNumber(rawIdentifier);
      const enteredReferral = data.referralCode.trim().toUpperCase();

      if (!cleanPhone || cleanPhone.length < 10) {
        return {
          success: false,
          message: 'Please enter a valid 10-digit mobile number.'
        };
      }

      // 0. Check public.circle_managers first for the entered mobile number (blocks active duplicates & deactivated managers)
      const checkEligibility = async (identifier: string): Promise<{
        existsInManagers: boolean;
        isDeactivated: boolean;
      }> => {
        const norm = normalizePhoneNumber(identifier);
        const localMatch = allManagers.find(m => norm && normalizePhoneNumber(m.mobile || '') === norm);
        if (localMatch) {
          return {
            existsInManagers: true,
            isDeactivated: isManagerRecordDeactivated(localMatch),
          };
        }

        try {
          const { data: elig, error: eligErr } = await supabase.rpc('check_manager_registration_eligibility', {
            identifier_input: identifier,
          });
          if (!eligErr && elig && typeof elig === 'object') {
            return {
              existsInManagers: Boolean(elig.exists_in_managers),
              isDeactivated: Boolean(elig.is_deactivated),
            };
          }
        } catch {
          // Fallback if new RPC isn't deployed yet
        }

        const isDeactivated = await checkManagerDeactivatedByIdentifier(identifier);
        if (isDeactivated) {
          return { existsInManagers: true, isDeactivated: true };
        }

        try {
          const { data: rows } = await supabase
            .from('circle_managers')
            .select('*')
            .limit(200);
          if (Array.isArray(rows)) {
            const matchedRow = rows.find((r: any) => norm && normalizePhoneNumber(r?.phone || '') === norm);
            if (matchedRow) {
              return {
                existsInManagers: true,
                isDeactivated: isManagerRecordDeactivated(matchedRow),
              };
            }
          }
        } catch {
          // Non-blocking fallback
        }

        return { existsInManagers: false, isDeactivated: false };
      };

      const initialEligibility = await checkEligibility(cleanPhone);
      if (initialEligibility.existsInManagers) {
        if (initialEligibility.isDeactivated) {
          setAuthNotice(DEACTIVATED_MANAGER_MESSAGE);
          return {
            success: false,
            message: DEACTIVATED_MANAGER_MESSAGE,
          };
        }
        return {
          success: false,
          message: 'An account with this mobile number or email is already registered. Please sign in.',
        };
      }

      // Strict referral code validation: 1001/ADMIN/ROOT maps ONLY to Initial System Manager (1001);
      // manager codes like A1001 must match their exact owner cleanly.
      const isInitialCode = isInitialSystemReferralCode(enteredReferral);
      let validReferrerCode = isInitialCode ? INITIAL_SYSTEM_REFERRER_CODE : enteredReferral;
      let validReferrerName = isInitialCode ? INITIAL_SYSTEM_REFERRER_NAME : '';
      let validReferrerId: string | null = null;

      if (!isInitialCode) {
        let resolvedRefCode: string | null = null;
        let resolvedRefName: string | null = null;
        let resolvedRefId: string | null = null;

        try {
          const { data: fullRef } = await supabase.rpc('resolve_circle_referrer', {
            code_input: enteredReferral,
          });
          if (Array.isArray(fullRef) && fullRef.length > 0 && fullRef[0]?.referral_code) {
            resolvedRefId = fullRef[0].id || null;
            resolvedRefCode = fullRef[0].referral_code;
            resolvedRefName = fullRef[0].name || null;
          }
        } catch {
          // Fallback to lookup_referrer_by_code below
        }

        if (!resolvedRefCode) {
          const { data: rpcRef } = await supabase.rpc('lookup_referrer_by_code', {
            code_input: enteredReferral,
          });
          if (Array.isArray(rpcRef) && rpcRef.length > 0 && rpcRef[0]?.referral_code) {
            resolvedRefCode = rpcRef[0].referral_code;
            resolvedRefName = rpcRef[0].name || null;
          }
        }

        if (!resolvedRefCode || !resolvedRefId) {
          const { data: refCheck } = await supabase
            .from('circle_managers')
            .select('id, name, referral_code')
            .ilike('referral_code', enteredReferral)
            .maybeSingle();
          if (refCheck?.referral_code) {
            resolvedRefId = resolvedRefId || refCheck.id || null;
            resolvedRefCode = resolvedRefCode || refCheck.referral_code;
            resolvedRefName = resolvedRefName || refCheck.name || null;
          }
        }

        if (!resolvedRefCode) {
          const localMatch = allManagers.find(m => m.referralCode.trim().toUpperCase() === enteredReferral);
          if (localMatch) {
            resolvedRefId = localMatch.id || null;
            resolvedRefCode = localMatch.referralCode;
            resolvedRefName = localMatch.name;
          }
        }

        if (!resolvedRefCode) {
          return {
            success: false,
            message: 'Invalid referral code. A valid existing manager referral code (or initial code 1001) is required.'
          };
        }
        validReferrerCode = resolvedRefCode.trim().toUpperCase();
        validReferrerName = resolvedRefName || '';
        validReferrerId = resolvedRefId;
      }
      validReferrerCode = validReferrerCode.trim().toUpperCase();

      const email = formatAuthEmail(cleanPhone);
      const password = (data.password || 'password123').trim();

      pendingSignupPhoneRef.current = cleanPhone;

      const performAuthSignup = () =>
        supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              name: data.name.trim(),
              phone: cleanPhone,
              referred_by: validReferrerCode,
              signup_password: password,
            },
          },
        });

      // 1. Supabase Auth signup
      let { data: authResult, error: authError } = await performAuthSignup();

      // Recover seamlessly if NO row exists in circle_managers (deleted manager) yet an orphaned auth.users entry remains
      if (authError && authError.message.toLowerCase().includes('already registered')) {
        const postErrorCheck = await checkEligibility(cleanPhone);
        if (postErrorCheck.existsInManagers) {
          if (postErrorCheck.isDeactivated) {
            setAuthNotice(DEACTIVATED_MANAGER_MESSAGE);
            return {
              success: false,
              message: DEACTIVATED_MANAGER_MESSAGE,
            };
          }
          return {
            success: false,
            message: 'An account with this mobile number or email is already registered. Please sign in.',
          };
        }

        let orphanCleaned = false;
        try {
          const { data: cleanupRpc, error: cleanupRpcErr } = await supabase.rpc(
            'cleanup_orphaned_manager_auth_user',
            { phone_or_email_input: cleanPhone }
          );
          if (!cleanupRpcErr && cleanupRpc?.removed) {
            orphanCleaned = true;
          } else if (cleanupRpc?.reason === 'manager_row_exists') {
            return {
              success: false,
              message: 'An account with this mobile number or email is already registered. Please sign in.',
            };
          }
        } catch {
          // Fall back to Vercel API route using SUPABASE_SERVICE_ROLE_KEY
        }

        if (!orphanCleaned && typeof window !== 'undefined') {
          try {
            const apiRes = await fetch('/api/cleanup-orphaned-auth', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'cleanup_single', identifier: cleanPhone }),
            });
            const apiJson = await apiRes.json().catch(() => ({}));
            if (apiRes.status === 409) {
              const deactivatedMsg = apiJson?.reason === 'deactivated';
              if (deactivatedMsg) setAuthNotice(DEACTIVATED_MANAGER_MESSAGE);
              return {
                success: false,
                message: deactivatedMsg
                  ? DEACTIVATED_MANAGER_MESSAGE
                  : 'An account with this mobile number or email is already registered. Please sign in.',
              };
            }
            if (apiRes.ok && apiJson?.removed) {
              orphanCleaned = true;
            }
          } catch {
            // Network/local dev fallback handled below
          }
        }

        if (orphanCleaned) {
          const retryRes = await performAuthSignup();
          authResult = retryRes.data;
          authError = retryRes.error;
        }
      }

      if (authError) {
        if (authError.message.toLowerCase().includes('already registered')) {
          return {
            success: false,
            message: 'A deleted account auth record still exists for this number. Please run the orphaned auth cleanup SQL migration (or configure SUPABASE_SERVICE_ROLE_KEY) and try again.',
          };
        }
        return {
          success: false,
          message: authError.message,
        };
      }

      const authUserId = authResult.user?.id;
      if (!authUserId) {
        return {
          success: false,
          message: 'Unable to initialize Supabase Auth user.'
        };
      }

      // Save manager password locally for Admin viewing
      try {
        localStorage.setItem(`purit_manager_password_${authUserId}`, password);
        localStorage.setItem(`purit_manager_password_${cleanPhone}`, password);
      } catch (e) {
        console.warn('Could not save password locally:', e);
      }

      // 2. Insert into public.circle_managers letting the PostgreSQL sequence trigger assign referral_code
      const insertPayload: Record<string, any> = {
        id: authUserId,
        name: data.name.trim(),
        phone: cleanPhone,
        referred_by: validReferrerCode,
        referred_by_code: validReferrerCode,
        wallet_balance: 0,
        first_order_bonus_claimed: false,
      };
      if (validReferrerId) {
        insertPayload.referred_by_id = validReferrerId;
      }

      let insertRes = await supabase
        .from('circle_managers')
        .insert(insertPayload)
        .select('*')
        .single();

      // Strip optional columns cleanly if schema hasn't added referred_by_id / referred_by_code yet
      for (let attempt = 0; attempt < 3 && insertRes.error; attempt++) {
        const errMsg = String(insertRes.error.message || '');
        let removedOptional = false;
        if (errMsg.includes('referred_by_id') && 'referred_by_id' in insertPayload) {
          delete insertPayload.referred_by_id;
          removedOptional = true;
        }
        if (errMsg.includes('referred_by_code') && 'referred_by_code' in insertPayload) {
          delete insertPayload.referred_by_code;
          removedOptional = true;
        }
        if (
          (String(insertRes.error.code || '') === '23502' || errMsg.toLowerCase().includes('referral_code')) &&
          !('referral_code' in insertPayload)
        ) {
          insertPayload.referral_code = await generateUniqueReferralCode();
          removedOptional = true;
        }
        if (!removedOptional) break;
        insertRes = await supabase
          .from('circle_managers')
          .insert(insertPayload)
          .select('*')
          .single();
      }

      if (insertRes.error) {
        console.warn('Profile insert note:', insertRes.error.message);
        return {
          success: false,
          message: insertRes.error.message || 'Failed to create manager profile.',
        };
      }

      let assignedReferralCode = String(insertRes.data?.referral_code || '').trim();
      if (!assignedReferralCode) {
        const { data: refreshedRow } = await supabase
          .from('circle_managers')
          .select('referral_code')
          .eq('id', authUserId)
          .maybeSingle();
        assignedReferralCode = String(refreshedRow?.referral_code || '').trim();
      }

      if (assignedReferralCode) {
        try {
          localStorage.setItem(`purit_manager_password_${assignedReferralCode}`, password);
        } catch {
          // Ignore storage quota issues
        }
      }

      // If active session immediately granted
      if (authResult.session) {
        await persistOwnManagerPassword(authUserId, password);
        if (assignedReferralCode) {
          void supabase.auth.updateUser({ data: { referral_code: assignedReferralCode } });
        }
        const newMgr: Manager = {
          id: authUserId,
          name: insertRes.data?.name || data.name.trim(),
          mobile: insertRes.data?.phone || cleanPhone,
          referralCode: assignedReferralCode,
          referredByCode: insertRes.data?.referred_by || validReferrerCode,
          referredById: insertRes.data?.referred_by_id || validReferrerId || undefined,
          referredByName: validReferrerName || undefined,
          registeredDate: insertRes.data?.created_at
            ? String(insertRes.data.created_at).split('T')[0]
            : new Date().toISOString().split('T')[0],
          status: 'active',
          referredRestaurantsCount: 0,
          totalSalesGenerated: 0,
          walletBalance: 0,
          totalRewardsEarned: 0,
          commissionRate: 10,
          firstOrderBonusClaimed: false,
          password: password,
        };

        setCurrentManager(newMgr);
        setAllManagers([newMgr]);

        await Promise.all([
          fetchManagerRestaurants(authUserId, newMgr),
          fetchReferredManagers(assignedReferralCode, authUserId),
          fetchWalletTransactions(authUserId),
        ]);

        setIsRewardsReady(true);
        setRole('manager');
        setManagerSubView('overview');
        setIsAuthenticated(true);

        return {
          success: true,
          message: `Registration successful! Your unique referral code is ${assignedReferralCode}.`
        };
      }

      // Try signing in immediately with password to establish session
      const { data: signinData } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (signinData?.session && signinData.user) {
        await persistOwnManagerPassword(signinData.user.id, password);
        if (assignedReferralCode) {
          void supabase.auth.updateUser({ data: { referral_code: assignedReferralCode } });
        }
        await loadManagerProfile(signinData.user.id, signinData.user);
        setIsAuthenticated(true);
        setRole('manager');
        setManagerSubView('overview');

        return {
          success: true,
          message: `Registration successful! Your unique referral code is ${assignedReferralCode}. Welcome to Purit Circle.`
        };
      }

      return {
        success: true,
        message: `Registration successful! Your unique referral code is ${assignedReferralCode}. Please sign in with your credentials.`
      };
    } catch (err: any) {
      console.error('Registration error:', err);
      return {
        success: false,
        message: err.message || 'An error occurred during registration.'
      };
    } finally {
      pendingSignupPhoneRef.current = null;
    }
  };

  const loginAsManager = async (mobile?: string, password?: string): Promise<{ success: boolean; message: string }> => {
    try {
      setAuthNotice(null);
      const rawInput = (mobile || '').trim();
      const rawPass = (password || '').trim();

      // Discreet admin passcode check
      if (rawInput === 'risasi123' || rawPass === 'risasi123') {
        return loginAsAdmin('risasi123');
      }

      if (!rawInput) {
        return { success: false, message: 'Please enter your phone number or email.' };
      }

      if (!rawPass) {
        return { success: false, message: 'Please enter your password.' };
      }

      // 1. Pre-login enforcement: reject deactivated managers before creating any session
      if (await checkManagerDeactivatedByIdentifier(rawInput)) {
        setAuthNotice(DEACTIVATED_MANAGER_MESSAGE);
        return { success: false, message: DEACTIVATED_MANAGER_MESSAGE };
      }

      const emailCandidates = getAuthEmailCandidates(rawInput);
      let authData: any = null;
      let lastAuthError: any = null;
      let syncDeactivatedBlocked = false;

      // Try Supabase Auth across normalized 10-digit & legacy (+91 / 0) email formats
      for (const candidateEmail of emailCandidates) {
        const res = await supabase.auth.signInWithPassword({
          email: candidateEmail,
          password: rawPass,
        });
        if (!res.error && res.data?.user) {
          authData = res.data;
          lastAuthError = null;
          break;
        }
        lastAuthError = res.error;
        if (String(res.error?.message || '').toLowerCase().includes('banned')) {
          syncDeactivatedBlocked = true;
          break;
        }
      }

      // Fallback: repair unconfirmed email or stale auth hash when matching stored active manager credentials
      if (!authData?.user && !syncDeactivatedBlocked) {
        const { data: syncRes, error: syncErr } = await supabase.rpc('sync_manager_auth_if_matched', {
          login_phone: rawInput,
          login_password_input: rawPass,
        });
        if (syncRes?.deactivated) {
          syncDeactivatedBlocked = true;
        } else if (!syncErr && syncRes?.matched && syncRes?.email) {
          const retryRes = await supabase.auth.signInWithPassword({
            email: syncRes.email,
            password: rawPass,
          });
          if (!retryRes.error && retryRes.data?.user) {
            authData = retryRes.data;
            lastAuthError = null;
          } else {
            lastAuthError = retryRes.error;
            if (String(retryRes.error?.message || '').toLowerCase().includes('banned')) {
              syncDeactivatedBlocked = true;
            }
          }
        }
      }

      if (syncDeactivatedBlocked || String(lastAuthError?.message || '').toLowerCase().includes('banned')) {
        try {
          await supabase.auth.signOut();
        } catch {
          // Ignore signOut error
        }
        setAuthNotice(DEACTIVATED_MANAGER_MESSAGE);
        return {
          success: false,
          message: DEACTIVATED_MANAGER_MESSAGE,
        };
      }

      if (lastAuthError || !authData?.user) {
        return {
          success: false,
          message: lastAuthError?.message || 'Invalid login credentials. Please check your phone number and password.'
        };
      }

      // 2. Post-auth check on circle_managers: if missing/deleted or deactivated, revoke session immediately
      const { data: mgrStatusRow, error: mgrStatusErr } = await supabase
        .from('circle_managers')
        .select('*')
        .eq('id', authData.user.id)
        .maybeSingle();

      if (!mgrStatusErr && !mgrStatusRow) {
        const msg = 'Your manager account was removed or deactivated by Admin. Please contact support.';
        await forceDeactivatedLogout(msg);
        return {
          success: false,
          message: msg,
        };
      }

      if (
        (mgrStatusRow && isManagerRecordDeactivated(mgrStatusRow)) ||
        isManagerRecordDeactivated({ id: authData.user.id }) ||
        (await checkManagerDeactivatedByIdentifier(rawInput))
      ) {
        await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
        return {
          success: false,
          message: DEACTIVATED_MANAGER_MESSAGE,
        };
      }

      const normalizedPhone = normalizePhoneNumber(rawInput);

      // Save login password locally when manager logs in & sync to circle_managers
      try {
        localStorage.setItem(`purit_manager_password_${authData.user.id}`, rawPass);
        if (normalizedPhone) {
          localStorage.setItem(`purit_manager_password_${normalizedPhone}`, rawPass);
        }
      } catch (e) {
        console.warn('Could not cache login password:', e);
      }

      await persistOwnManagerPassword(authData.user.id, rawPass);

      // Load manager profile from public.circle_managers
      await loadManagerProfile(authData.user.id, authData.user);

      // Guard in case loadManagerProfile detected deactivation concurrently
      if (isManagerRecordDeactivated({ id: authData.user.id })) {
        await forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
        return {
          success: false,
          message: DEACTIVATED_MANAGER_MESSAGE,
        };
      }

      // Update currentManager with their entered password
      setCurrentManager(prev => ({
        ...prev,
        password: rawPass
      }));

      setIsAuthenticated(true);
      setRole('manager');
      setManagerSubView('overview');

      return {
        success: true,
        message: 'Welcome back to Purit Circle!'
      };
    } catch (err: any) {
      console.error('Login error:', err);
      return {
        success: false,
        message: err.message || 'Login failed. Please check your connection.'
      };
    }
  };

  const loginAsAdmin = async (code: string) => {
    if (code.trim() === adminPasscode) {
      localStorage.setItem('purit_admin_authenticated', 'true');
      setRole('admin');
      setIsRewardsReady(true);
      setIsAuthenticated(true);
      setAdminSubView('overview');
      if (typeof window !== 'undefined') {
        window.history.pushState({ role: 'admin', subView: 'overview' }, '', '/adminoverview');
      }

      // Authenticate with admin system account in Supabase so RLS allows reading all circle_managers
      try {
        await supabase.auth.signInWithPassword({
          email: 'admin_sys_circle@puritcircle.com',
          password: 'password123'
        });
      } catch (e) {
        console.warn('Admin Supabase auth note:', e);
      }

      // Fetch all customer submissions across managers and circle managers for Admin
      const mgrs = await fetchAllCircleManagers();
      await fetchAllRestaurants(mgrs);
      return { success: true, message: 'Admin authentication successful!' };
    }
    return { success: false, message: 'Invalid Admin Access Code. Enter the active admin passcode to unlock.' };
  };

  const logout = async (options?: { clearAllPuritKeys?: boolean }) => {
    setAuthNotice(null);
    localStorage.removeItem('purit_admin_authenticated');
    localStorage.removeItem('purit_manager_subview');
    localStorage.removeItem('purit_admin_subview');
    if (typeof window !== 'undefined') {
      try {
        const clearAllPurit = options?.clearAllPuritKeys !== false;
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith('sb-')) {
            localStorage.removeItem(k);
          } else if (clearAllPurit && k.startsWith('purit_')) {
            if (k === 'purit_admin_passcode') return;
            localStorage.removeItem(k);
          }
        });
        sessionStorage.clear();
      } catch (e) {
        console.warn('sessionStorage clear note:', e);
      }
    }
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('Supabase signOut error:', e);
    }
    setCurrentManager(EMPTY_MANAGER);
    setAllManagers([]);
    setRestaurants([]);
    setSalesTransactions([]);
    setWalletTransactions([]);
    setIsRewardsReady(false);
    setIsAuthenticated(false);
    setRole('manager');
    setManagerSubView('overview');
    setAdminSubView('overview');
    setClaimsViewMode('table');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/');
    }
  };

  // Shared helper: Insert approved restaurant into main Purit public.customers and mark request 'approved'
  const approveAndPromoteToCustomer = async (
    id: string,
    mappedPurityId?: string,
    options?: {
      convertedLabel?: boolean;
      personalPercentage?: number | null;
      productPercentages?: Record<string, number>;
    }
  ): Promise<{ success: boolean; purityId: string; message: string }> => {
    const target = restaurants.find(r => r.id === id);
    const relatedNotif = notifications.find(n => n.restaurantId === id || n.id === id);
    const vData = relatedNotif?.verificationData;

    const restName = target?.restaurantName || vData?.restaurantName || 'Restaurant Customer';
    const shopName = target?.restaurantName || vData?.restaurantName || restName;
    const phone = target?.mobile || vData?.phone || '';
    const managerId =
      target?.managerId ||
      allManagers.find(m => m.name === vData?.managerName || m.referralCode === vData?.managerReferralCode)?.id ||
      currentManager.id;
    const linkedManager = allManagers.find(m => m.id === managerId);
    const managerName = linkedManager?.name || target?.managerName || vData?.managerName || currentManager.name || 'Manager';
    const managerCode =
      linkedManager?.referralCode ||
      target?.managerReferralCode ||
      vData?.managerReferralCode ||
      (managerId === currentManager.id ? currentManager.referralCode : '') ||
      '—';
    const addressParts = [
      target?.address || vData?.address,
      target?.city || vData?.city,
      target?.pinCode || vData?.pinCode,
    ].filter(Boolean);
    const fullAddress = addressParts.join(', ');
    const email = target?.email || vData?.email || null;

    const finalMappedId = (
      mappedPurityId ||
      target?.mappedPurityId ||
      target?.existingPurityCustomerId ||
      `PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`
    )
      .trim()
      .toUpperCase();

    const customerId = id.startsWith('cust_')
      ? id
      : `cust_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const resolvedPersonalPct =
      options?.personalPercentage !== undefined && options?.personalPercentage !== null
        ? Math.max(0, Math.min(100, Math.round(Number(options.personalPercentage) * 100) / 100))
        : (target?.personalPercentage ?? null);
    const resolvedProductPcts =
      sanitizeProductPercentagesMap(options?.productPercentages) ?? target?.productPercentages;
    const nowIso = new Date().toISOString();

    await ensureAdminSupabaseSession();

    // 1. Insert restaurant into main Purit public.customers table ONLY upon Super Admin approval
    const customerPayload: Record<string, any> = {
      id: customerId,
      orgId: PURIT_ORIGINAL_ORG_ID,
      name: restName,
      shopName: shopName,
      phone: phone,
      circle_manager_id: managerId,
      address: fullAddress || null,
      email: email || null,
      route: 'approved',
      balance: 0,
      gstin: `${finalMappedId} | MGR:${managerName}:${managerCode}`,
    };
    if (resolvedPersonalPct !== null) {
      customerPayload.personal_percentage = resolvedPersonalPct;
    }
    if (resolvedProductPcts) {
      customerPayload.product_percentages = resolvedProductPcts;
    }

    let { error: custErr } = await supabase
      .from('customers')
      .upsert(customerPayload, { onConflict: 'id' });

    if (custErr && (String(custErr.message || '').includes('personal_percentage') || String(custErr.message || '').includes('product_percentages'))) {
      delete customerPayload.personal_percentage;
      delete customerPayload.product_percentages;
      const retry = await supabase
        .from('customers')
        .upsert(customerPayload, { onConflict: 'id' });
      custErr = retry.error;
    }

    if (custErr) {
      console.error('Error inserting approved restaurant into public.customers:', custErr);
      return {
        success: false,
        purityId: '',
        message: `Failed to insert into Purit Customers: ${custErr.message}`,
      };
    }

    // 2. Update request status to 'approved' in public.circle_restaurant_requests
    const reqUpdatePayload: Record<string, any> = {
      status: 'approved',
      purity_customer_id: finalMappedId,
      customer_id: customerId,
      approved_at: nowIso,
    };
    if (resolvedPersonalPct !== null) {
      reqUpdatePayload.personal_percentage = resolvedPersonalPct;
      reqUpdatePayload.personal_percentage_updated_at = nowIso;
    }
    if (resolvedProductPcts) {
      reqUpdatePayload.product_percentages = resolvedProductPcts;
      reqUpdatePayload.personal_percentage_updated_at = nowIso;
    }

    let { error: reqErr } = await supabase
      .from('circle_restaurant_requests')
      .update(reqUpdatePayload)
      .eq('id', id);

    if (reqErr && (String(reqErr.message || '').includes('personal_percentage') || String(reqErr.message || '').includes('product_percentages'))) {
      delete reqUpdatePayload.personal_percentage;
      delete reqUpdatePayload.personal_percentage_updated_at;
      delete reqUpdatePayload.product_percentages;
      if (resolvedPersonalPct !== null || resolvedProductPcts) {
        reqUpdatePayload.remarks = encodeRemarksWithRates(
          target?.remarks,
          resolvedPersonalPct,
          resolvedProductPcts
        );
      }
      const retryReq = await supabase
        .from('circle_restaurant_requests')
        .update(reqUpdatePayload)
        .eq('id', id);
      reqErr = retryReq.error;
    }

    if (reqErr) {
      console.error('Error updating circle_restaurant_requests status/rates:', reqErr);
    }

    if (resolvedProductPcts) {
      persistLocalProductPercentages([id, customerId], resolvedProductPcts);
      // Ensure SECURITY DEFINER RPC also syncs product_percentages onto both tables (handles RLS/schema edge cases)
      try {
        await supabase.rpc('admin_set_restaurant_personal_percentage', {
          target_restaurant_id: id,
          new_percentage: resolvedPersonalPct,
          note_text: 'Initial per-restaurant rates set during Admin approval',
          new_product_percentages: resolvedProductPcts,
        });
      } catch {
        // Fallback already attempted above
      }
    }

    if (resolvedPersonalPct !== null || resolvedProductPcts) {
      if (resolvedPersonalPct !== null) {
        try {
          localStorage.setItem(`purit_rest_pct_${id}`, String(resolvedPersonalPct));
          localStorage.setItem(`purit_rest_pct_${customerId}`, String(resolvedPersonalPct));
        } catch {
          // Ignore storage error
        }
      }
      try {
        const histPayload: Record<string, any> = {
          restaurant_id: id,
          customer_id: customerId,
          previous_percentage: null,
          new_percentage: resolvedPersonalPct,
          previous_product_percentages: null,
          new_product_percentages: resolvedProductPcts || null,
          effective_from: nowIso,
          changed_by: 'admin_sys_circle@puritcircle.com',
          note: 'Initial per-restaurant rates set during Admin approval',
        };
        const { error: histErr } = await supabase.from('circle_restaurant_rate_history').insert(histPayload);
        if (histErr && String(histErr.message || '').includes('product_percentages')) {
          delete histPayload.previous_product_percentages;
          delete histPayload.new_product_percentages;
          await supabase.from('circle_restaurant_rate_history').insert(histPayload);
        }
      } catch {
        // Non-blocking if rate history migration hasn't been executed yet
      }
    }

    localStorage.setItem(`purit_restaurant_status_${id}`, 'active');
    localStorage.setItem(`purit_converted_customer_${id}`, finalMappedId);

    const targetFallbackRate =
      resolvedPersonalPct ??
      (target ? allManagers.find(m => m.id === target.managerId)?.commissionRate : undefined) ??
      defaultCommissionRateRef.current ??
      10;
    const actualSales = target && target.totalSales > 0 && target.totalSales !== 34500 ? target.totalSales : 0;
    const actualRewardAmount = Math.round(actualSales * (targetFallbackRate / 100));

    setRestaurants(prev =>
      prev.map(r =>
        r.id === id
          ? {
              ...r,
              status: 'active',
              mappedPurityId: finalMappedId,
              mappedDate: new Date().toISOString().split('T')[0],
              monthlySales: actualSales,
              totalSales: actualSales,
              totalRewardsGenerated: actualRewardAmount,
              personalPercentage: resolvedPersonalPct,
              productPercentages: resolvedProductPcts ?? r.productPercentages,
              personalPercentageUpdatedAt:
                resolvedPersonalPct !== null || resolvedProductPcts ? nowIso : r.personalPercentageUpdatedAt,
            }
          : r
      )
    );

    if (actualSales > 0 && target) {
      const existingTx = salesTransactions.find(tx => tx.restaurantId === id);
      if (!existingTx) {
        const initialSale: SalesTransaction = {
          id: `TX-PUR-${Math.floor(100000 + Math.random() * 900000)}`,
          restaurantId: target.id,
          restaurantName: target.restaurantName,
          managerId: target.managerId,
          managerName: target.managerName,
          date: new Date().toISOString().split('T')[0],
          amount: actualSales,
          rewardAmount: actualRewardAmount,
          status: 'synced',
          items: [],
        };
        setSalesTransactions(prev => [initialSale, ...prev]);

        const newWalletTx: WalletTransaction = {
          id: `WLT-TX-${Date.now()}`,
          date: new Date().toISOString().split('T')[0],
          type: 'CREDIT',
          category: 'SALES_REWARD',
          amount: actualRewardAmount,
          description: `${targetFallbackRate}% reward on synced sales for ${target.restaurantName}`,
          referenceId: initialSale.id,
          balanceAfter: currentManager.walletBalance + actualRewardAmount,
          status: 'completed',
        };
        setWalletTransactions(prev => [newWalletTx, ...prev]);
      }

      setCurrentManager(prev =>
        prev.id === target.managerId
          ? {
              ...prev,
              totalSalesGenerated: prev.totalSalesGenerated + actualSales,
              totalRewardsEarned: prev.totalRewardsEarned + actualRewardAmount,
              walletBalance: prev.walletBalance + actualRewardAmount,
            }
          : prev
      );

      setAllManagers(prev =>
        prev.map(m =>
          m.id === target.managerId
            ? {
                ...m,
                totalSalesGenerated: m.totalSalesGenerated + actualSales,
                totalRewardsEarned: m.totalRewardsEarned + actualRewardAmount,
                walletBalance: m.walletBalance + actualRewardAmount,
              }
            : m
        )
      );
    }

    const isConverted = Boolean(options?.convertedLabel);
    setNotifications(prev =>
      prev.map(n =>
        n.restaurantId === id || n.id === id
          ? {
              ...n,
              isRead: true,
              status: isConverted ? 'converted' : 'approved',
              type: 'success',
              timestamp: isConverted ? 'Approved & Converted' : 'Approved',
              title: isConverted
                ? 'Restaurant Approved & Converted to Purit Customer'
                : 'Restaurant Approved & Added to Purit Customers',
              message: `${restName} has been approved and inserted into official Purit Customers (${finalMappedId}).`,
            }
          : n
      )
    );

    const mgrNotif: NotificationItem = {
      id: `notif_mgr_conv_${Date.now()}`,
      recipientRole: 'manager',
      managerId: managerId,
      title: isConverted ? 'Restaurant Converted to Purit Customer!' : 'Restaurant Approved & Mapped!',
      message: `Your referral "${restName}" has been approved by Admin and added to Purit Customers (${finalMappedId}).`,
      type: 'success',
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications(prev => [mgrNotif, ...prev]);

    // Step 3: Immediately credit one-time referral bonus (e.g. ₹2,000) to referring Manager A
    // upon Admin verification/approval of the referred manager's first restaurant (no first-sale wait).
    let downlineManager = allManagers.find(m => m.id === managerId);
    if (!downlineManager && managerId) {
      const { data: downlineRow } = await supabase
        .from('circle_managers')
        .select('id, name, referral_code, referred_by, first_order_bonus_claimed, wallet_balance')
        .eq('id', managerId)
        .maybeSingle();
      if (downlineRow) {
        downlineManager = {
          ...EMPTY_MANAGER,
          id: downlineRow.id,
          name: downlineRow.name || managerName,
          referralCode: downlineRow.referral_code || '',
          referredByCode: downlineRow.referred_by || undefined,
          firstOrderBonusClaimed: downlineRow.first_order_bonus_claimed ?? false,
        };
      }
    }

    const referrerCode = (
      target?.referrerReferralCode ||
      relatedNotif?.referrerReferralCode ||
      downlineManager?.referredByCode ||
      ''
    )
      .trim()
      .toUpperCase();

    let uplineManager =
      !isInitialSystemReferralCode(referrerCode)
        ? allManagers.find(
            m =>
              m.id === (target?.referrerManagerId || relatedNotif?.referrerManagerId) ||
              (referrerCode && m.referralCode?.trim().toUpperCase() === referrerCode)
          ) || null
        : null;

    if (!uplineManager && referrerCode && !isInitialSystemReferralCode(referrerCode)) {
      const { data: uplineRow } = await supabase
        .from('circle_managers')
        .select('*')
        .ilike('referral_code', referrerCode)
        .maybeSingle();
      if (uplineRow) {
        uplineManager = {
          ...EMPTY_MANAGER,
          id: uplineRow.id,
          name: uplineRow.name || 'Manager',
          referralCode: uplineRow.referral_code || referrerCode,
          walletBalance: Number(uplineRow.wallet_balance) || 0,
          referralBonusEarned: Number(uplineRow.referral_bonus) || 0,
        };
      }
    }

    const bonusAmount = directReferralBonus || 2000;
    const hasPriorCreditedOutlet = restaurants.some(
      r => r.managerId === managerId && Boolean(r.referralBonusCredited)
    );
    const alreadyCredited =
      Boolean(target?.referralBonusCredited) ||
      Boolean(downlineManager?.firstOrderBonusClaimed) ||
      hasPriorCreditedOutlet ||
      localStorage.getItem(`purit_bonus_approved_${managerId}`) === 'true';

    let bonusCreditedNow = false;
    if (uplineManager && uplineManager.id !== managerId && !alreadyCredited) {
      const bonusResult = await persistReferralBonusCredit({
        requestId: id,
        downlineManagerId: managerId,
        downlineName: managerName,
        restaurantName: restName,
        uplineManager,
        bonusAmount,
      });
      bonusCreditedNow = bonusResult.credited;
    }

    await Promise.all([fetchAllRestaurants(), fetchAllCircleManagers()]);

    return {
      success: true,
      purityId: finalMappedId,
      message: bonusCreditedNow && uplineManager
        ? `"${restName}" is now an official Purit Customer (${finalMappedId}) and ₹${bonusAmount.toLocaleString('en-IN')} referral bonus was credited to ${uplineManager.name}!`
        : `"${restName}" is now an official Purit Customer (${finalMappedId}) in Purit Customers!`,
    };
  };

  // Admin approves restaurant, inserts into public.customers, and marks request 'approved'
  const approveRestaurant = async (
    id: string,
    mappedPurityId?: string,
    personalPercentage?: number | null,
    productPercentages?: Record<string, number>
  ): Promise<{ success: boolean; purityId: string; message: string }> => {
    return approveAndPromoteToCustomer(id, mappedPurityId, {
      convertedLabel: false,
      personalPercentage,
      productPercentages,
    });
  };

  // Convert restaurant directly to official Purit Customer on main Purit website (Purit ERP)
  const convertToPuritCustomer = async (
    id: string,
    mappedPurityId?: string,
    personalPercentage?: number | null,
    productPercentages?: Record<string, number>
  ): Promise<{ success: boolean; purityId: string; message: string }> => {
    return approveAndPromoteToCustomer(id, mappedPurityId, {
      convertedLabel: true,
      personalPercentage,
      productPercentages,
    });
  };

  // Admin directly adds a new approved restaurant with Personal & Per-Product Commission Percentages (%)
  const addRestaurantAsAdmin = async (
    data: Partial<RestaurantReferral> & {
      personalPercentage?: number | null;
      productPercentages?: Record<string, number>;
    }
  ): Promise<{ success: boolean; purityId: string; message: string }> => {
    const restName = (data.restaurantName || '').trim() || 'Restaurant Outlet';
    const contactName = (data.contactPerson || data.ownerName || restName).trim();
    const phone = (data.mobile || '').trim();
    const manager = allManagers.find(m => m.id === data.managerId) || allManagers[0];
    const managerId = manager?.id || '';
    const managerName = manager?.name || data.managerName || 'Admin Direct';
    const managerCode = manager?.referralCode || data.managerReferralCode || '1001';
    const finalMappedId = (
      data.mappedPurityId ||
      data.existingPurityCustomerId ||
      `PUR-BLR-${Math.floor(1000 + Math.random() * 9000)}`
    )
      .trim()
      .toUpperCase();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const customerId = `cust_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const nowIso = new Date().toISOString();
    const personalPct =
      data.personalPercentage !== undefined && data.personalPercentage !== null
        ? Math.max(0, Math.min(100, Math.round(Number(data.personalPercentage) * 100) / 100))
        : null;
    const cleanedProductPcts = sanitizeProductPercentagesMap(data.productPercentages);

    await ensureAdminSupabaseSession();

    try {
      const addressParts = [data.address, data.city || 'Kochi', data.pinCode].filter(Boolean);
      const customerPayload: Record<string, any> = {
        id: customerId,
        orgId: PURIT_ORIGINAL_ORG_ID,
        name: restName,
        shopName: restName,
        phone,
        circle_manager_id: managerId || null,
        address: addressParts.join(', ') || null,
        email: data.email || null,
        route: 'approved',
        balance: 0,
        gstin: `${finalMappedId} | MGR:${managerName}:${managerCode}`,
        ...(personalPct !== null ? { personal_percentage: personalPct } : {}),
        ...(cleanedProductPcts ? { product_percentages: cleanedProductPcts } : {}),
      };

      let { error: custErr } = await supabase.from('customers').upsert(customerPayload, { onConflict: 'id' });
      if (custErr && (String(custErr.message || '').includes('personal_percentage') || String(custErr.message || '').includes('product_percentages'))) {
        delete customerPayload.personal_percentage;
        delete customerPayload.product_percentages;
        const retry = await supabase.from('customers').upsert(customerPayload, { onConflict: 'id' });
        custErr = retry.error;
      }
      if (custErr) {
        return { success: false, purityId: '', message: `Failed to create Purit customer: ${custErr.message}` };
      }

      if (managerId) {
        const reqPayload: Record<string, any> = {
          id: requestId,
          name: restName,
          shop_name: restName,
          phone,
          manager_id: managerId,
          status: 'approved',
          owner_name: data.ownerName || contactName,
          contact_person: contactName,
          email: data.email || null,
          address: data.address || null,
          city: data.city || 'Kochi',
          state: data.state || 'Kerala',
          pin_code: data.pinCode || null,
          gst_number: data.gstNumber || null,
          category: data.category || 'Casual Dining',
          remarks: data.remarks || null,
          manager_name: managerName,
          manager_referral_code: managerCode,
          purity_customer_id: finalMappedId,
          customer_id: customerId,
          approved_at: nowIso,
          ...(personalPct !== null ? { personal_percentage: personalPct } : {}),
          ...(cleanedProductPcts ? { product_percentages: cleanedProductPcts } : {}),
          personal_percentage_updated_at: nowIso,
        };
        let { error: reqErr } = await supabase.from('circle_restaurant_requests').insert(reqPayload);
        if (reqErr && (String(reqErr.message || '').includes('personal_percentage') || String(reqErr.message || '').includes('product_percentages'))) {
          delete reqPayload.personal_percentage;
          delete reqPayload.product_percentages;
          delete reqPayload.personal_percentage_updated_at;
          if (personalPct !== null || cleanedProductPcts) {
            reqPayload.remarks = encodeRemarksWithRates(
              data.remarks,
              personalPct,
              cleanedProductPcts
            );
          }
          const retryAddReq = await supabase.from('circle_restaurant_requests').insert(reqPayload);
          if (retryAddReq.error) {
            console.error('Error inserting circle_restaurant_requests with fallback rates:', retryAddReq.error);
          }
        } else if (reqErr) {
          console.error('Error inserting circle_restaurant_requests:', reqErr);
        }
      }

      if (cleanedProductPcts) {
        try {
          await supabase.rpc('admin_set_restaurant_personal_percentage', {
            target_restaurant_id: managerId ? requestId : customerId,
            new_percentage: personalPct,
            note_text: 'Initial per-restaurant rates set during Admin restaurant creation',
            new_product_percentages: cleanedProductPcts,
          });
        } catch {
          // Non-blocking fallback
        }
      }

      try {
        if (personalPct !== null) {
          localStorage.setItem(`purit_rest_pct_${requestId}`, String(personalPct));
          localStorage.setItem(`purit_rest_pct_${customerId}`, String(personalPct));
        }
        if (cleanedProductPcts) {
          persistLocalProductPercentages([requestId, customerId], cleanedProductPcts);
        }
        localStorage.setItem(`purit_restaurant_status_${requestId}`, 'active');
        localStorage.setItem(`purit_converted_customer_${requestId}`, finalMappedId);
      } catch {
        // Ignore storage error
      }

      try {
        const histPayload: Record<string, any> = {
          restaurant_id: managerId ? requestId : customerId,
          customer_id: customerId,
          previous_percentage: null,
          new_percentage: personalPct,
          previous_product_percentages: null,
          new_product_percentages: cleanedProductPcts || null,
          effective_from: nowIso,
          changed_by: 'admin_sys_circle@puritcircle.com',
          note: 'Initial per-restaurant rates set during Admin restaurant creation',
        };
        const { error: histErr } = await supabase.from('circle_restaurant_rate_history').insert(histPayload);
        if (histErr && String(histErr.message || '').includes('product_percentages')) {
          delete histPayload.previous_product_percentages;
          delete histPayload.new_product_percentages;
          await supabase.from('circle_restaurant_rate_history').insert(histPayload);
        }
      } catch {
        // Non-blocking if migration hasn't been executed
      }

      const bonusAmount = directReferralBonus || 2000;
      let bonusCreditedNow = false;
      let uplineManager: Manager | null = null;

      if (manager && !isInitialSystemReferralCode(manager.referredByCode)) {
        const refCode = (manager.referredByCode || '').trim().toUpperCase();
        uplineManager =
          allManagers.find(
            m =>
              m.id !== manager.id &&
              ((manager.referredById && m.id === manager.referredById) ||
                (refCode && m.referralCode?.trim().toUpperCase() === refCode))
          ) || null;

        const alreadyCredited =
          Boolean(manager.firstOrderBonusClaimed) ||
          restaurants.some(r => r.managerId === manager.id && Boolean(r.referralBonusCredited)) ||
          localStorage.getItem(`purit_bonus_approved_${manager.id}`) === 'true';

        if (uplineManager && !alreadyCredited) {
          const res = await persistReferralBonusCredit({
            requestId: requestId,
            downlineManagerId: manager.id,
            downlineName: managerName,
            restaurantName: restName,
            uplineManager,
            bonusAmount,
          });
          bonusCreditedNow = res.credited;
        }
      }

      await Promise.all([fetchAllRestaurants(), fetchAllCircleManagers()]);
      return {
        success: true,
        purityId: finalMappedId,
        message: bonusCreditedNow && uplineManager
          ? `"${restName}" added as an approved Purit Customer (${finalMappedId}) and ₹${bonusAmount.toLocaleString('en-IN')} referral bonus was credited to ${uplineManager.name}!`
          : `"${restName}" added as an approved Purit Customer (${finalMappedId})!`,
      };
    } catch (err: any) {
      return {
        success: false,
        purityId: '',
        message: err?.message || 'Failed to add restaurant from Admin.',
      };
    }
  };

  // Admin updates a restaurant's personal & product-wise percentages for FUTURE sales only (past sales stay locked)
  const updateRestaurantPersonalPercentage = async (
    restaurantId: string,
    newPercentage: number | null,
    note?: string,
    productPercentages?: Record<string, number> | null
  ): Promise<{ success: boolean; message: string }> => {
    const cleanPct =
      newPercentage !== null && newPercentage !== undefined
        ? Math.max(0, Math.min(100, Math.round(Number(newPercentage) * 100) / 100))
        : null;

    const target = restaurants.find(r => r.id === restaurantId || r.customerId === restaurantId);
    const prevPct = target?.personalPercentage ?? null;
    const prevProductPcts = target?.productPercentages ?? null;
    const nextProductPcts =
      productPercentages === undefined
        ? prevProductPcts
        : productPercentages === null
          ? null
          : sanitizeProductPercentagesMap(productPercentages) ?? null;
    const nowIso = new Date().toISOString();

    // 1. Lock snapshots for any existing sales of this restaurant BEFORE updating percentage
    const existingRestTxs = salesTransactionsRef.current.filter(
      tx =>
        tx.restaurantId === restaurantId ||
        (target?.id && tx.restaurantId === target.id) ||
        (target?.customerId && tx.restaurantId === target.customerId) ||
        (target?.mappedPurityId && tx.restaurantId === target.mappedPurityId)
    );

    if (existingRestTxs.length > 0) {
      try {
        const rawLocalSnaps = localStorage.getItem('purit_sale_reward_snapshots_v1');
        const parsedLocal: Record<string, any> = rawLocalSnaps ? JSON.parse(rawLocalSnaps) : {};
        const newSnaps: any[] = [];
        existingRestTxs.forEach(tx => {
          if (!parsedLocal[tx.id]) {
            const appliedPct =
              tx.appliedCommissionPercent ??
              prevPct ??
              (tx.amount > 0 ? Math.round((tx.rewardAmount / tx.amount) * 10000) / 100 : defaultCommissionRateRef.current ?? 10);
            const snap = {
              sale_id: tx.id,
              restaurant_id: target?.id || restaurantId,
              customer_id: target?.customerId || target?.id || restaurantId,
              sale_amount: tx.amount,
              commission_percentage: appliedPct,
              reward_amount: tx.rewardAmount,
              item_snapshots: tx.items.length > 0 ? tx.items : undefined,
              sale_created_at: tx.createdAt || tx.date,
            };
            parsedLocal[tx.id] = snap;
            newSnaps.push(snap);
          }
        });
        localStorage.setItem('purit_sale_reward_snapshots_v1', JSON.stringify(parsedLocal));
        if (newSnaps.length > 0) {
          void supabase.rpc('ensure_sale_reward_snapshots', { snapshots_json: newSnaps });
        }
      } catch {
        // Ignore storage errors
      }
    }

    // 2. Persist via Admin RPC (with direct Supabase fallback) without altering past sales
    await ensureAdminSupabaseSession();
    let dbSaved = false;
    let lastSaveError = '';

    try {
      const { error: rpcErr } = await supabase.rpc('admin_set_restaurant_personal_percentage', {
        target_restaurant_id: target?.id || restaurantId,
        new_percentage: cleanPct,
        note_text: note || null,
        new_product_percentages: nextProductPcts,
      });

      if (!rpcErr) {
        dbSaved = true;
      } else {
        lastSaveError = rpcErr.message || '';
        const reqUpdate: Record<string, any> = {
          personal_percentage: cleanPct,
          product_percentages: nextProductPcts,
          personal_percentage_updated_at: nowIso,
        };
        const custUpdate: Record<string, any> = {
          personal_percentage: cleanPct,
          product_percentages: nextProductPcts,
        };
        const histInsert: Record<string, any> = {
          restaurant_id: target?.id || restaurantId,
          customer_id: target?.customerId || null,
          previous_percentage: prevPct,
          new_percentage: cleanPct,
          previous_product_percentages: prevProductPcts,
          new_product_percentages: nextProductPcts,
          effective_from: nowIso,
          changed_by: 'admin_sys_circle@puritcircle.com',
          note: note || 'Updated restaurant commission percentages',
        };

        const targetReqId = target?.id || restaurantId;
        const [reqSaveRes, custSaveRes, histSaveRes] = await Promise.all([
          (async () => {
            const { data: updRows, error } = await supabase
              .from('circle_restaurant_requests')
              .update(reqUpdate)
              .eq('id', targetReqId)
              .select('id');
            if (!error && Array.isArray(updRows) && updRows.length > 0) {
              return { ok: true, persistedRates: true };
            }
            if (error && (String(error.message || '').includes('product_percentages') || String(error.message || '').includes('personal_percentage'))) {
              const encodedRemarks = encodeRemarksWithRates(target?.remarks, cleanPct, nextProductPcts);
              let fallbackRes = await supabase
                .from('circle_restaurant_requests')
                .update({ remarks: encodedRemarks })
                .eq('id', targetReqId)
                .select('id, remarks');
              if (!fallbackRes.error && (!fallbackRes.data || fallbackRes.data.length === 0) && target?.customerId) {
                fallbackRes = await supabase
                  .from('circle_restaurant_requests')
                  .update({ remarks: encodedRemarks })
                  .eq('customer_id', target.customerId)
                  .select('id, remarks');
              }
              if (!fallbackRes.error && Array.isArray(fallbackRes.data) && fallbackRes.data.length > 0) {
                return { ok: true, persistedRates: true };
              }
              return { ok: false, persistedRates: false, error: fallbackRes.error?.message || error.message };
            }
            return { ok: false, persistedRates: false, error: error?.message || 'No matching request row updated' };
          })(),
          target?.customerId
            ? (async () => {
                const { error } = await supabase
                  .from('customers')
                  .update(custUpdate)
                  .eq('id', target.customerId);
                if (!error) return { ok: true, persistedRates: true };
                return { ok: false, persistedRates: false, error: error.message };
              })()
            : Promise.resolve({ ok: false, persistedRates: false }),
          (async () => {
            const { error } = await supabase.from('circle_restaurant_rate_history').insert(histInsert);
            if (!error) return { ok: true, persistedRates: true };
            return { ok: false, persistedRates: false, error: error.message };
          })(),
        ]);

        dbSaved = Boolean(reqSaveRes.persistedRates || custSaveRes.persistedRates || histSaveRes.persistedRates);
        if (!dbSaved) {
          lastSaveError =
            (reqSaveRes as any).error ||
            (custSaveRes as any).error ||
            (histSaveRes as any).error ||
            lastSaveError;
        }
      }
    } catch (err: any) {
      lastSaveError = err?.message || 'Unknown database error';
    }

    if (!dbSaved && nextProductPcts) {
      console.error('Failed to persist product_percentages to Supabase:', lastSaveError);
    }

    try {
      const keys = [restaurantId, target?.id, target?.customerId].filter(Boolean) as string[];
      keys.forEach(k => {
        if (cleanPct !== null) {
          localStorage.setItem(`purit_rest_pct_${k}`, String(cleanPct));
        } else {
          localStorage.removeItem(`purit_rest_pct_${k}`);
        }
      });
      persistLocalProductPercentages(keys, nextProductPcts);
    } catch {
      // Ignore storage errors
    }

    // 3. Update restaurant's active percentage in state; NEVER touch past salesTransactions or totalRewardsGenerated
    setRestaurants(prev =>
      prev.map(r =>
        r.id === restaurantId || r.id === target?.id || r.customerId === restaurantId
          ? {
              ...r,
              personalPercentage: cleanPct,
              productPercentages: nextProductPcts ?? undefined,
              personalPercentageUpdatedAt: nowIso,
            }
          : r
      )
    );

    const historyItem: RestaurantRateHistoryEntry = {
      id: `hist_${Date.now()}`,
      restaurantId: target?.id || restaurantId,
      customerId: target?.customerId,
      previousPercentage: prevPct,
      newPercentage: cleanPct,
      previousProductPercentages: prevProductPcts,
      newProductPercentages: nextProductPcts,
      effectiveFrom: nowIso,
      changedBy: 'Admin',
      note: note || 'Updated for future sales only',
    };
    setRestaurantRateHistory(prev => [historyItem, ...prev]);

    if (dbSaved) {
      await fetchAllRestaurants();
    }

    return {
      success: dbSaved || !nextProductPcts,
      message:
        !dbSaved && nextProductPcts
          ? `Could not sync per-product rates to Supabase (${lastSaveError || 'check migration/permissions'}).`
          : nextProductPcts && Object.keys(nextProductPcts).length > 0
            ? `Restaurant product-wise commission rates saved and synced for future sales. Past sales remain locked at their original rate.`
            : cleanPct !== null
              ? `Personal percentage updated to ${cleanPct}% for future sales. Past sales remain locked at their original rate.`
              : `Custom rates cleared. Future sales will use global default rate; past sales remain unchanged.`,
    };
  };

  const fetchRestaurantRateHistory = async (restaurantId: string): Promise<RestaurantRateHistoryEntry[]> => {
    try {
      const target = restaurants.find(r => r.id === restaurantId || r.customerId === restaurantId);
      const ids = Array.from(new Set([restaurantId, target?.id, target?.customerId].filter(Boolean) as string[]));
      const { data, error } = await supabase
        .from('circle_restaurant_rate_history')
        .select('*')
        .in('restaurant_id', ids)
        .order('effective_from', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped: RestaurantRateHistoryEntry[] = data.map((row: any) => ({
          id: String(row.id),
          restaurantId: String(row.restaurant_id),
          customerId: row.customer_id || undefined,
          previousPercentage:
            row.previous_percentage !== null && row.previous_percentage !== undefined
              ? Number(row.previous_percentage)
              : null,
          newPercentage:
            row.new_percentage !== null && row.new_percentage !== undefined
              ? Number(row.new_percentage)
              : null,
          previousProductPercentages: row.previous_product_percentages || null,
          newProductPercentages: row.new_product_percentages || null,
          effectiveFrom: String(row.effective_from || row.created_at),
          changedBy: row.changed_by || undefined,
          note: row.note || undefined,
        }));
        setRestaurantRateHistory(prev => {
          const others = prev.filter(h => !ids.includes(h.restaurantId));
          return [...mapped, ...others];
        });
        return mapped;
      }
    } catch {
      // Fallback to in-memory history if table isn't migrated yet
    }
    return restaurantRateHistory.filter(h => h.restaurantId === restaurantId);
  };

  // Admin rejects restaurant request (updates circle_restaurant_requests, does not touch public.customers)
  const rejectRestaurant = async (id: string, reason?: string) => {
    const rejectionReason = reason || 'Not meeting eligibility criteria or duplicate outlet.';

    try {
      localStorage.setItem(`purit_restaurant_status_${id}`, 'rejected');
      const { error } = await supabase
        .from('circle_restaurant_requests')
        .update({
          status: 'rejected',
          rejection_reason: rejectionReason,
        })
        .eq('id', id);

      if (error) {
        console.error('Error updating rejected status in circle_restaurant_requests:', error);
      }
    } catch (e) {
      console.warn('Error saving rejected status to Supabase:', e);
    }

    setRestaurants(prev =>
      prev.map(r =>
        r.id === id
          ? {
              ...r,
              status: 'rejected',
              rejectionReason,
            }
          : r
      )
    );

    setNotifications(prev =>
      prev.map(n =>
        n.restaurantId === id || n.id === id
          ? {
              ...n,
              isRead: true,
              status: 'rejected',
              type: 'error',
              timestamp: 'Rejected',
            }
          : n
      )
    );

    const target = restaurants.find(r => r.id === id);
    if (target) {
      const mgrNotif: NotificationItem = {
        id: `notif_mgr_${Date.now()}`,
        recipientRole: 'manager',
        managerId: target.managerId,
        title: 'Restaurant Referral Declined',
        message: `Your referral for "${target.restaurantName}" was not approved: ${rejectionReason}`,
        type: 'error',
        timestamp: 'Just now',
        isRead: false,
      };
      setNotifications(prev => [mgrNotif, ...prev]);
    }
  };

  // Toggle restaurant active/inactive
  const toggleRestaurantStatus = (id: string) => {
    setRestaurants(prev => prev.map(r => {
      if (r.id === id) {
        const nextStatus = r.status === 'active' ? 'inactive' : 'active';
        return { ...r, status: nextStatus };
      }
      return r;
    }));
  };

  // Admin approves ₹2,000 direct referral bonus immediately once a referred manager has >= 1 approved restaurant
  const approveReferralBonus = (
    downlineManagerId: string,
    downlineName?: string,
    uplineCode?: string,
    uplineManagerId?: string
  ) => {
    const downlineMgr = allManagers.find(m => m.id === downlineManagerId);
    const status = downlineMgr
      ? getDownlineReferralBonusStatus(downlineMgr, restaurants, salesTransactions)
      : null;

    // Prevent duplicate payouts and ensure at least one restaurant is approved
    const alreadyCredited =
      Boolean(downlineMgr?.firstOrderBonusClaimed) ||
      Boolean(status?.alreadyPersistedCredited) ||
      localStorage.getItem(`purit_bonus_approved_${downlineManagerId}`) === 'true' ||
      walletTransactions.some(
        tx => tx.category === 'DIRECT_REFERRAL_BONUS' && tx.referenceId === downlineManagerId
      );

    if (alreadyCredited) return;
    if (status && !status.hasApprovedRestaurant) return;

    // Find upline manager
    const upline = allManagers.find(
      m =>
        m.id !== downlineManagerId &&
        ((uplineManagerId && m.id === uplineManagerId) ||
          (uplineCode && !isInitialSystemReferralCode(uplineCode) && m.referralCode?.toUpperCase() === uplineCode.toUpperCase()))
    );

    const bonusAmount = directReferralBonus || 2000;
    const targetRest = status?.firstApprovedRestaurant;

    if (upline) {
      void persistReferralBonusCredit({
        requestId: targetRest?.id || downlineManagerId,
        downlineManagerId,
        downlineName: downlineName || downlineMgr?.name || 'Manager',
        restaurantName: targetRest?.restaurantName || 'Approved Restaurant',
        uplineManager: upline,
        bonusAmount,
      });
    }
  };

  // Manager submits reward claim
  const submitRewardClaim = (rewardId: string, notes?: string): { success: boolean; message: string } => {
    const item = rewardItems.find(r => r.id === rewardId);
    if (!item) return { success: false, message: 'Invalid reward selection.' };

    if (currentManager.walletBalance < item.requiredBalance) {
      return { 
        success: false, 
        message: `Insufficient wallet balance. You have ₹${currentManager.walletBalance.toLocaleString('en-IN')}, but ₹${item.requiredBalance.toLocaleString('en-IN')} is required.` 
      };
    }

    const newClaimId = `CLM-2026-${Math.floor(200 + Math.random() * 800)}`;
    const currentBal = currentManager.walletBalance;
    const updatedBalance = currentBal - item.requiredBalance;

    const newClaim: RewardClaim = {
      id: newClaimId,
      managerId: currentManager.id,
      managerName: currentManager.name,
      managerMobile: currentManager.mobile,
      rewardId: item.id,
      rewardTitle: item.title,
      rewardCategory: item.category,
      requiredAmount: item.requiredBalance,
      claimedDate: new Date().toISOString().split('T')[0],
      status: 'pending',
      notes: notes || 'Standard redemption request.',
      preRedemptionBalance: currentBal,
      postRedemptionBalance: updatedBalance,
    };

    setCurrentManager(prev => ({
      ...prev,
      walletBalance: updatedBalance
    }));

    const ledgerEntry: WalletTransaction = {
      id: `WAL-TX-${Date.now().toString().slice(-4)}`,
      date: new Date().toISOString().replace('T', ' ').substring(0, 16),
      type: 'HOLD',
      category: 'CLAIM_REDEEM',
      amount: item.requiredBalance,
      description: `Hold for Claim ${newClaimId} (${item.title})`,
      referenceId: newClaimId,
      balanceAfter: updatedBalance,
      status: 'pending'
    };

    setWalletTransactions(prev => [ledgerEntry, ...prev]);
    setRewardClaims(prev => [newClaim, ...prev]);

    const admAlert: NotificationItem = {
      id: `notif_adm_${Date.now()}`,
      recipientRole: 'admin',
      title: 'New Reward Redemption Request',
      message: `${currentManager.name} requested "${item.title}" (₹${item.requiredBalance.toLocaleString('en-IN')}).`,
      type: 'info',
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications(prev => [admAlert, ...prev]);

    return {
      success: true,
      message: `Redemption claim for "${item.title}" submitted! ₹${item.requiredBalance.toLocaleString('en-IN')} is reserved pending Admin approval.`
    };
  };

  // Admin updates claim status
  const updateClaimStatus = (claimId: string, status: RewardClaim['status'], notes?: string, payoutRef?: string) => {
    const claim = rewardClaims.find(c => c.id === claimId);
    if (!claim) return;

    if (status === 'rejected') {
      if (claim.managerId === currentManager.id) {
        setCurrentManager(prev => ({
          ...prev,
          walletBalance: prev.walletBalance + claim.requiredAmount
        }));
      }

      const releaseLedger: WalletTransaction = {
        id: `WAL-TX-${Date.now().toString().slice(-4)}`,
        date: new Date().toISOString().replace('T', ' ').substring(0, 16),
        type: 'CREDIT',
        category: 'CLAIM_REJECT_RELEASE',
        amount: claim.requiredAmount,
        description: `Release of reserved balance: Claim ${claimId} declined (${notes || 'Admin rejection'})`,
        referenceId: claimId,
        balanceAfter: (currentManager.walletBalance + claim.requiredAmount),
        status: 'completed'
      };
      setWalletTransactions(prev => [releaseLedger, ...prev]);
    }

    setRewardClaims(prev => prev.map(c => {
      if (c.id === claimId) {
        return {
          ...c,
          status,
          rejectionReason: status === 'rejected' ? notes : undefined,
          payoutReference: payoutRef || c.payoutReference,
        };
      }
      return c;
    }));

    const mgrNotif: NotificationItem = {
      id: `notif_${Date.now()}`,
      recipientRole: 'manager',
      managerId: claim.managerId,
      title: status === 'completed' ? 'Reward Claim Completed & Paid!' : status === 'approved' ? 'Reward Claim Approved!' : 'Reward Claim Update',
      message: status === 'completed'
        ? `Payout reference ${payoutRef || 'UTR-PROCESSED'} confirmed for ${claim.rewardTitle}.`
        : status === 'rejected'
        ? `Your claim for ${claim.rewardTitle} was rejected: ${notes}. Reserved balance released back.`
        : `Your claim for ${claim.rewardTitle} is now ${status}.`,
      type: status === 'completed' || status === 'approved' ? 'success' : 'error',
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications(prev => [mgrNotif, ...prev]);
  };

  const toggleManagerStatus = async (managerId: string) => {
    const targetManager = allManagers.find(m => m.id === managerId);
    const currentlyDeactivated = targetManager
      ? isManagerRecordDeactivated(targetManager)
      : false;
    const nextStatus: ManagerStatus = currentlyDeactivated ? 'active' : 'deactivated';
    const nextIsActive = nextStatus === 'active';
    const nowIso = new Date().toISOString();

    persistLocalManagerStatus(managerId, nextStatus, targetManager?.mobile);

    setAllManagers(prev =>
      prev.map(m => {
        if (m.id === managerId) {
          return {
            ...m,
            status: nextStatus,
            isActive: nextIsActive,
            deactivatedAt: nextIsActive ? null : nowIso,
          };
        }
        return m;
      })
    );

    if (currentManager?.id === managerId && !nextIsActive && role === 'manager') {
      void forceDeactivatedLogout(DEACTIVATED_MANAGER_MESSAGE);
    }

    try {
      const { error: rpcErr } = await supabase.rpc('admin_set_manager_status', {
        target_manager_id: managerId,
        new_status: nextStatus,
      });

      if (rpcErr) {
        const updatePayload: Record<string, any> = {
          status: nextStatus,
          is_active: nextIsActive,
          deactivated_at: nextIsActive ? null : nowIso,
        };
        let { error: directErr } = await supabase
          .from('circle_managers')
          .update(updatePayload)
          .eq('id', managerId);

        if (directErr) {
          // Graceful fallback if only status or is_active column exists before migration runs
          if (String(directErr.message || '').includes('deactivated_at')) {
            delete updatePayload.deactivated_at;
          }
          if (String(directErr.message || '').includes('is_active')) {
            delete updatePayload.is_active;
          }
          const retry = await supabase
            .from('circle_managers')
            .update(updatePayload)
            .eq('id', managerId);
          directErr = retry.error;
        }

        if (directErr) {
          console.warn('Could not persist manager status to Supabase:', directErr.message);
        }
      }
    } catch (err) {
      console.warn('Error persisting manager status toggle:', err);
    }

    const auditNotif: NotificationItem = {
      id: `notif_mgr_status_${Date.now()}`,
      recipientRole: 'admin',
      title: nextIsActive ? 'Manager Account Reactivated' : 'Manager Account Deactivated',
      message: `${targetManager?.name || managerId} (${targetManager?.referralCode || ''}) is now ${nextIsActive ? 'active' : 'deactivated & locked out'}.`,
      type: nextIsActive ? 'success' : 'warning',
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications(prev => [auditNotif, ...prev]);
  };

  const updateManagerCommission = (managerId: string, commissionRate: number) => {
    const validRate = Math.max(0, Math.min(100, Number(commissionRate) || 0));
    const currentRules = productCommissionsRef.current;

    const recalcMgrTxs = salesTransactionsRef.current.map(tx =>
      tx.managerId === managerId
        ? recalculateTransactionWithRules(tx, validRate, currentRules)
        : tx
    );
    salesTransactionsRef.current = recalcMgrTxs;
    setSalesTransactions(recalcMgrTxs);

    const mgrTxs = recalcMgrTxs.filter(tx => tx.managerId === managerId);
    const hasTx = mgrTxs.length > 0;
    const computedGrossFromTx = Math.round(mgrTxs.reduce((sum, tx) => sum + (Number(tx.rewardAmount) || 0), 0));

    setAllManagers(prev => prev.map(m => {
      if (m.id === managerId) {
        const redeemed = rewardClaims
          .filter(c => c.managerId === m.id && (c.status === 'completed' || c.status === 'approved' || c.status === 'pending'))
          .reduce((sum, c) => sum + c.requiredAmount, 0);
        const gross = hasTx ? computedGrossFromTx : Math.round((m.totalSalesGenerated || 0) * (validRate / 100));
        const newWalletBalance = Math.max(0, gross - redeemed);
        return {
          ...m,
          commissionRate: validRate,
          totalRewardsEarned: gross,
          walletBalance: newWalletBalance,
        };
      }
      return m;
    }));

    setCurrentManager(prev => {
      if (prev.id === managerId) {
        const redeemed = rewardClaims
          .filter(c => c.managerId === prev.id && (c.status === 'completed' || c.status === 'approved' || c.status === 'pending'))
          .reduce((sum, c) => sum + c.requiredAmount, 0);
        const gross = hasTx ? computedGrossFromTx : Math.round((prev.totalSalesGenerated || 0) * (validRate / 100));
        const bonusEarned = Number(prev.referralBonusEarned) || 0;
        const newWalletBalance = Math.max(0, gross - redeemed) + bonusEarned;
        return {
          ...prev,
          commissionRate: validRate,
          totalRewardsEarned: gross + bonusEarned,
          walletBalance: newWalletBalance,
        };
      }
      return prev;
    });

    const targetManager = allManagers.find(m => m.id === managerId);
    const auditNotif: NotificationItem = {
      id: `notif_comm_${Date.now()}`,
      recipientRole: 'admin',
      title: 'Manager Commission Rate Updated',
      message: `Fallback commission rate for ${targetManager?.name || managerId} set to ${validRate}%. Product-wise rules remain active.`,
      type: 'info',
      timestamp: 'Just now',
      isRead: false,
    };
    setNotifications(prev => [auditNotif, ...prev]);
  };

  const updateManagerPassword = async (managerId: string, newPassword: string): Promise<{ success: boolean; message: string }> => {
    const trimmed = newPassword.trim();
    if (!trimmed || trimmed.length < 4) {
      return { success: false, message: 'Password must be at least 4 characters long.' };
    }

    try {
      const targetMgr = allManagers.find(m => m.id === managerId);

      // Persist locally
      try {
        localStorage.setItem(`purit_manager_password_${managerId}`, trimmed);
        if (targetMgr?.mobile) localStorage.setItem(`purit_manager_password_${targetMgr.mobile}`, trimmed);
        if (targetMgr?.referralCode) localStorage.setItem(`purit_manager_password_${targetMgr.referralCode}`, trimmed);
      } catch (e) {}

      // Persist password in circle_managers / auth.users via Admin RPC (never public.customers)
      if (role === 'admin') {
        try {
          const { error: adminRpcErr } = await supabase.rpc('admin_set_circle_manager_password', {
            target_manager_id: managerId,
            new_password: trimmed,
          });
          if (adminRpcErr) {
            await supabase.from('circle_managers').update({ login_password: trimmed }).eq('id', managerId);
          }
        } catch (dbErr) {
          console.warn('Could not sync manager password via Admin RPC:', dbErr);
        }
      }

      // If current user is changing their own password
      if (currentManager.id === managerId) {
        try {
          await supabase.auth.updateUser({ password: trimmed });
          await persistOwnManagerPassword(managerId, trimmed);
        } catch (e) {}
      }

      setAllManagers(prev => prev.map(m => {
        if (m.id === managerId) {
          return { ...m, password: trimmed };
        }
        return m;
      }));

      setCurrentManager(prev => {
        if (prev.id === managerId) {
          return { ...prev, password: trimmed };
        }
        return prev;
      });

      return { success: true, message: 'Password updated successfully!' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to update password.' };
    }
  };

  const markNotificationRead = (id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
  };

  const updateAdminPasscode = (code: string) => {
    const trimmed = code.trim();
    if (trimmed) {
      setAdminPasscode(trimmed);
    }
  };

  const updateGlobalCommissionSettings = (
    rate: number,
    minThreshold: number | null,
    overwriteCustomRates: boolean
  ) => {
    defaultCommissionRateRef.current = rate;
    setDefaultCommissionRate(rate);
    setMinRedemptionThreshold(minThreshold);

    setErpProducts(prev =>
      prev.map(p => (p.isConfigured ? p : { ...p, commissionPercent: rate }))
    );

    if (overwriteCustomRates) {
      setAllManagers(prev =>
        prev.map(m => ({ ...m, commissionRate: rate, customCommissionRate: undefined }))
      );
      setCurrentManager(prev => ({ ...prev, commissionRate: rate, customCommissionRate: undefined }));
    }

    reapplyCommissionsToState(productCommissionsRef.current, rate);
  };

  const updateDirectReferralSettings = (bonus: number, threshold: number) => {
    setDirectReferralBonus(bonus);
    setDirectReferralThreshold(threshold);
    try {
      localStorage.setItem('purit_direct_referral_bonus', String(bonus));
      localStorage.setItem('purit_direct_referral_threshold', String(threshold));
    } catch (e) {
      console.warn('Unable to persist referral settings to localStorage:', e);
    }
  };

  const verifyAdminCode = (code: string): boolean => {
    return code === adminPasscode;
  };

  const resolvedCurrentManager = useMemo<Manager>(() => {
    if (!currentManager?.id) return currentManager;

    const stats = computeManagerLiveStats(
      currentManager,
      restaurants,
      salesTransactions,
      rewardClaims
    );

    const perReferralBonus = directReferralBonus || 2000;
    const dedupedBonus = computeDeduplicatedReferralBonus(
      currentManager,
      allManagers,
      restaurants,
      salesTransactions,
      walletTransactions,
      perReferralBonus
    );

    const redeemedTotal = rewardClaims
      .filter(
        c =>
          c.managerId === currentManager.id &&
          (c.status === 'completed' || c.status === 'approved' || c.status === 'pending')
      )
      .reduce((sum, c) => sum + (Number(c.requiredAmount) || 0), 0);

    const combinedRewards = stats.totalRewardsEarned + dedupedBonus;

    return {
      ...stats,
      referralBonusEarned: dedupedBonus,
      totalRewardsEarned: combinedRewards,
      walletBalance: Math.max(0, combinedRewards - redeemedTotal),
    };
  }, [
    currentManager,
    allManagers,
    restaurants,
    salesTransactions,
    walletTransactions,
    rewardClaims,
    productCommissions,
    defaultCommissionRate,
    directReferralBonus,
  ]);

  return (
    <AppContext.Provider value={{
      isAuthenticated,
      isAuthLoading,
      isRewardsReady,
      authNotice,
      clearAuthNotice,
      role,
      setRole,
      loginAsManager,
      loginAsAdmin,
      logout,
      managerSubView,
      setManagerSubView,
      isAddRestaurantModalOpen,
      setIsAddRestaurantModalOpen,
      adminSubView,
      setAdminSubView,
      claimsViewMode,
      setClaimsViewMode,
      currentManager: resolvedCurrentManager,
      allManagers,
      restaurants,
      salesTransactions,
      walletTransactions,
      rewardItems,
      rewardClaims,
      notifications,
      rewardRules,
      addRestaurantReferral,
      addRestaurantAsAdmin,
      forwardRestaurantToAdmin,
      approveRestaurant,
      convertToPuritCustomer,
      updateRestaurantPersonalPercentage,
      fetchRestaurantRateHistory,
      restaurantRateHistory,
      rejectRestaurant,
      toggleRestaurantStatus,
      approveReferralBonus,
      submitRewardClaim,
      updateClaimStatus,
      toggleManagerStatus,
      updateManagerCommission,
      updateManagerPassword,
      markNotificationRead,
      adminPasscode,
      updateAdminPasscode,
      defaultCommissionRate,
      minRedemptionThreshold,
      updateGlobalCommissionSettings,
      directReferralBonus,
      directReferralThreshold,
      updateDirectReferralSettings,
      verifyAdminCode,
      registerManager,
      refreshData,
      productCommissions,
      erpProducts,
      refreshProductCommissions,
      saveProductCommission,
      addCustomProductCommission,
    }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
};

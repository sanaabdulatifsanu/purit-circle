export type Role = 'manager' | 'admin';

export type ManagerSubView = 
  | 'overview' 
  | 'restaurants' 
  | 'sales' 
  | 'earnings' 
  | 'claim' 
  | 'referrals' 
  | 'notifications' 
  | 'profile';

export type AdminSubView = 
  | 'overview' 
  | 'managers' 
  | 'restaurants' 
  | 'rewards-claims' 
  | 'payouts-reports' 
  | 'notifications' 
  | 'settings'
  | 'referrals' 
  | 'sales' 
  | 'reward-config' 
  | 'referral-rewards' 
  | 'wallet' 
  | 'claims' 
  | 'payouts' 
  | 'reports';

export type ManagerStatus = 'active' | 'inactive' | 'deactivated';

export interface Manager {
  id: string;
  name: string;
  mobile: string;
  email?: string;
  referralCode: string; // e.g. A1001, 1001
  referredByCode?: string; // e.g. 1001
  referredById?: string;
  referredByName?: string;
  registeredDate: string;
  status: ManagerStatus;
  isActive?: boolean;
  deactivatedAt?: string | null;
  referredRestaurantsCount: number;
  totalSalesGenerated: number;
  walletBalance: number;
  totalRewardsEarned: number;
  customCommissionRate?: number;
  commissionRate?: number; // Custom sales commission % (e.g. 10 for 10%, 8 for 8%)
  password?: string; // Login password (e.g. 'password123')
  firstOrderBonusClaimed?: boolean;
  first_order_bonus_claimed?: boolean;
  referralBonusEarned?: number;
}

export type RestaurantStatus = 'pending' | 'approved' | 'rejected' | 'active' | 'inactive' | 'deactivated';

export interface RestaurantReferral {
  id: string;
  managerId: string;
  managerName: string;
  managerReferralCode?: string; // e.g. A1001, 1001
  restaurantName: string;
  ownerName: string;
  contactPerson: string;
  mobile: string;
  email?: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  gstNumber?: string;
  category: 'Fine Dining' | 'Casual Dining' | 'Cafe' | 'QSR' | 'Hotel';
  existingPurityCustomerId?: string; // Provided by manager or mapped by admin
  remarks?: string;
  submissionDate: string;
  status: RestaurantStatus;
  rejectionReason?: string;
  mappedPurityId?: string; // Mapped by Admin
  mappedDate?: string;
  monthlySales: number;
  totalSales: number;
  totalRewardsGenerated: number;
  totalOrders?: number;
  totalUnitsSold?: number;
  customerId?: string;
  referrerManagerId?: string;
  referrerManagerName?: string;
  referrerReferralCode?: string;
  forwardedByReferrer?: boolean;
  forwardedAt?: string;
  referralBonusCredited?: boolean;
  referralBonusAmount?: number;
  personalPercentage?: number | null;
  personalPercentageUpdatedAt?: string;
  productPercentages?: Record<string, number>;
}

export interface RestaurantRateHistoryEntry {
  id: string;
  restaurantId: string;
  customerId?: string;
  previousPercentage: number | null;
  newPercentage: number | null;
  previousProductPercentages?: Record<string, number> | null;
  newProductPercentages?: Record<string, number> | null;
  effectiveFrom: string;
  changedBy?: string;
  note?: string;
}

export interface ProductSale {
  productId: string;
  productName: string;
  category: string;
  unitsSold: number;
  unitPrice: number;
  totalAmount: number;
  commissionPercent?: number;
  rewardAmount?: number;
}

export interface SalesTransaction {
  id: string; // External Purity Tx / Sale ID
  invoiceNumber?: string;
  restaurantId: string;
  restaurantName: string;
  managerId: string;
  managerName: string;
  date: string;
  createdAt?: string;
  amount: number;
  items: ProductSale[];
  rewardAmount: number;
  appliedCommissionPercent?: number;
  isRateSnapshotted?: boolean;
  status: 'synced' | 'processed';
}

export interface WalletTransaction {
  id: string;
  date: string;
  type: 'CREDIT' | 'DEBIT' | 'HOLD';
  category: 'SALES_REWARD' | 'DIRECT_REFERRAL_BONUS' | 'CLAIM_REDEEM' | 'CLAIM_REJECT_RELEASE';
  amount: number;
  description: string;
  referenceId: string; // e.g., Tx ID or Claim ID
  balanceAfter: number;
  status: 'completed' | 'pending';
}

export type RewardCategory = 'cash' | 'trip' | 'gadget' | 'gift';

export interface RewardItem {
  id: string;
  title: string;
  category: RewardCategory;
  requiredBalance: number;
  description: string;
  imageUrl: string;
  badge?: string;
  terms: string[];
  isAvailable: boolean;
}

export interface RewardClaim {
  id: string;
  managerId: string;
  managerName: string;
  managerMobile: string;
  rewardId: string;
  rewardTitle: string;
  rewardCategory: RewardCategory;
  requiredAmount: number;
  claimedDate: string;
  status: 'pending' | 'approved' | 'rejected' | 'processing' | 'completed';
  payoutReference?: string;
  notes?: string;
  rejectionReason?: string;
  preRedemptionBalance?: number;
  postRedemptionBalance?: number;
}

export interface NotificationItem {
  id: string;
  recipientRole: 'manager' | 'admin';
  managerId?: string;
  title: string;
  message: string;
  type: 'success' | 'warning' | 'info' | 'error';
  timestamp: string;
  isRead: boolean;
  status?: 'pending' | 'approved' | 'converted' | 'rejected';
  kind?: 'referral_restaurant_added' | 'referral_bonus_credited' | 'verification' | 'system';
  linkAction?: string;
  restaurantId?: string;
  forwardedByReferrer?: boolean;
  referrerManagerId?: string;
  referrerManagerName?: string;
  referrerReferralCode?: string;
  downlineManagerId?: string;
  referralBonusCredited?: boolean;
  referralBonusAmount?: number;
  verificationData?: {
    restaurantName: string;
    ownerName: string;
    contactPerson?: string;
    phone: string;
    email?: string;
    address?: string;
    city: string;
    state?: string;
    pinCode?: string;
    gstNumber?: string;
    category: string;
    remarks?: string;
    managerName: string;
    managerReferralCode: string;
  };
}

export interface RewardRuleConfig {
  id: string;
  name: string;
  type: 'percentage' | 'fixed_per_unit' | 'slab';
  percentageRate?: number; // e.g. 5%
  fixedRatePerUnit?: number; // e.g. ₹50 per box
  slabs?: {
    minAmount: number;
    maxAmount: number;
    percentage: number;
  }[];
  minimumQualifyingSales: number;
  effectiveFrom: string;
  status: 'active' | 'archived';
}

export interface ProductCommission {
  id: string;
  productId: string;
  productName: string;
  sku?: string;
  category?: string;
  unitPrice?: number;
  commissionPercent: number;
  isActive: boolean;
  isConfigured?: boolean;
  isCustom?: boolean;
  updatedAt?: string;
}

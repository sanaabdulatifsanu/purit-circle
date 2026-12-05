import {
  Manager,
  RestaurantReferral,
  SalesTransaction,
  WalletTransaction,
  RewardItem,
  RewardClaim,
  NotificationItem,
  RewardRuleConfig,
} from '../types';

export const ALL_MANAGERS: Manager[] = [];

export const INITIAL_RESTAURANTS: RestaurantReferral[] = [];

export const SALES_TRANSACTIONS: SalesTransaction[] = [];

export const WALLET_TRANSACTIONS: WalletTransaction[] = [];

export const REWARD_ITEMS: RewardItem[] = [
  {
    id: 'rew_cash_10k',
    title: '₹10,000 Direct Bank Cash Transfer',
    category: 'cash',
    requiredBalance: 10000,
    description: 'Direct NEFT/IMPS payout straight to your verified Indian bank account within 24 working hours.',
    imageUrl: 'https://images.unsplash.com/photo-1580519542036-c47de6196ba5?w=500&auto=format&fit=crop&q=60',
    badge: 'Fast Payout',
    terms: [
      'PAN card and active bank account required.',
      'Applicable TDS will be deducted as per IT guidelines.',
      'Amount credited within 1-2 business days.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_cash_25k',
    title: '₹25,000 Direct Bank Cash Transfer',
    category: 'cash',
    requiredBalance: 25000,
    description: 'Lump-sum cash reward sent directly to your registered bank account.',
    imageUrl: 'https://images.unsplash.com/photo-1559526324-4b87b5e36e44?w=500&auto=format&fit=crop&q=60',
    badge: 'Popular',
    terms: [
      'Direct account credit with verified IFSC.',
      'TDS certificate Form 16A provided at fiscal year end.',
      'Processed via Admin approval.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_trip_dubai',
    title: '4-Day International Luxury Trip to Dubai',
    category: 'trip',
    requiredBalance: 150000,
    description: 'All-inclusive 4 Nights / 5 Days stay in 5-star hotel, return flights from India, Desert Safari, Burj Khalifa top deck, and Marina Dhow cruise.',
    imageUrl: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=500&auto=format&fit=crop&q=60',
    badge: 'Executive Tier',
    terms: [
      'Valid passport with minimum 6 months validity required.',
      'Visa processing charges included.',
      'Travel dates subject to 30 days prior notice.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_trip_thai',
    title: '5-Day International Trip to Thailand (Bangkok & Pattaya)',
    category: 'trip',
    requiredBalance: 120000,
    description: 'Round-trip flights, 4-star beach resort accommodations, Coral Island tour with speedboat, and guided cultural tours.',
    imageUrl: 'https://images.unsplash.com/photo-1506665531195-3566af2b4dfa?w=500&auto=format&fit=crop&q=60',
    badge: 'Best Seller',
    terms: [
      'Flight tickets ex-Mumbai/Delhi/Bengaluru.',
      'Meals and guided transfers included.',
      'Redeemable within 6 months of claim approval.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_gadget_iphone',
    title: 'Apple iPhone 16 Pro (128GB - Natural Titanium)',
    category: 'gadget',
    requiredBalance: 130000,
    description: 'Brand new Apple flagship smartphone featuring A18 Pro chip, 48MP Fusion camera system, and Grade 5 titanium design.',
    imageUrl: 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?w=500&auto=format&fit=crop&q=60',
    badge: 'Premium Flagship',
    terms: [
      'Official Apple India warranty (1 year).',
      'Free insured doorstep delivery across India.',
      'Color subject to availability.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_gadget_ipad',
    title: 'Apple iPad Air 11-inch (M2 Chip, 128GB Wi-Fi)',
    category: 'gadget',
    requiredBalance: 65000,
    description: 'Powerful productivity tablet with Apple Silicon M2, Liquid Retina display, and all-day battery life.',
    imageUrl: 'https://images.unsplash.com/photo-1544244015-0df4b3ffc6b0?w=500&auto=format&fit=crop&q=60',
    badge: 'Productivity',
    terms: [
      'Original Indian retail invoice provided.',
      'Dispatched via Blue Dart Air.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_gift_gold',
    title: '10 Gram 24-Karat Gold Coin (999.9 Purity)',
    category: 'gift',
    requiredBalance: 85000,
    description: 'Certified MMTC-PAMP / Tanishq 24 Karat gold coin in tamper-evident certicard packaging.',
    imageUrl: 'https://images.unsplash.com/photo-1610375461246-83df859d849d?w=500&auto=format&fit=crop&q=60',
    badge: 'Wealth & Asset',
    terms: [
      'Assay certified 999.9 pure gold.',
      'Shipped via secured armored logistics.',
      'Govt. approved hallmark.',
    ],
    isAvailable: true,
  },
  {
    id: 'rew_gadget_dyson',
    title: 'Dyson Supersonic™ Hair Dryer (Iron/Fuchsia)',
    category: 'gadget',
    requiredBalance: 38000,
    description: 'Intelligent heat control to protect natural shine with 5 magnetic styling attachments.',
    imageUrl: 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=500&auto=format&fit=crop&q=60',
    badge: 'Luxury Gift',
    terms: [
      '2 years Dyson manufacturer warranty.',
      'Includes presentation case.',
    ],
    isAvailable: true,
  },
];

export const REWARD_CLAIMS: RewardClaim[] = [];

export const NOTIFICATIONS: NotificationItem[] = [];

export const REWARD_RULES: RewardRuleConfig[] = [
  {
    id: 'rule_default_10',
    name: 'Standard Tier 1 Restaurant Sales Reward',
    type: 'percentage',
    percentageRate: 10.0,
    minimumQualifyingSales: 10000,
    effectiveFrom: '2026-08-01',
    status: 'active',
  },
  {
    id: 'rule_bulk_slab',
    name: 'High-Volume Restaurant Bonus Slab',
    type: 'slab',
    slabs: [
      { minAmount: 0, maxAmount: 50000, percentage: 8.0 },
      { minAmount: 50001, maxAmount: 150000, percentage: 10.0 },
      { minAmount: 150001, maxAmount: 9999999, percentage: 12.5 },
    ],
    minimumQualifyingSales: 20000,
    effectiveFrom: '2026-10-01',
    status: 'active',
  },
];

import React from 'react';
import { useApp } from '../../context/AppContext';
import {
  LayoutDashboard,
  Store,
  Gift,
  Wallet,
  Users,
  User,
  Bell,
  Settings,
} from 'lucide-react';
import { ManagerSubView, AdminSubView } from '../../types';

interface NavTabItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  isActive: boolean;
  badgeCount?: number;
  onSelect: () => void;
}

export const MobileBottomNav: React.FC = () => {
  const {
    role,
    managerSubView,
    setManagerSubView,
    adminSubView,
    setAdminSubView,
    setClaimsViewMode,
    notifications,
  } = useApp();

  const unreadAdminCount = notifications.filter(
    n => n.recipientRole === 'admin' && !n.isRead
  ).length;

  const managerTabs: NavTabItem[] = (
    [
      { id: 'overview' as ManagerSubView, label: 'Overview', icon: LayoutDashboard },
      { id: 'restaurants' as ManagerSubView, label: 'Restaurants', icon: Store },
      { id: 'claim' as ManagerSubView, label: 'Withdraw', icon: Wallet },
      { id: 'referrals' as ManagerSubView, label: 'Referrals', icon: Users },
      { id: 'profile' as ManagerSubView, label: 'Profile', icon: User },
    ] as const
  ).map(item => ({
    id: item.id,
    label: item.label,
    icon: item.icon,
    isActive: managerSubView === item.id,
    onSelect: () => setManagerSubView(item.id),
  }));

  const adminTabs: NavTabItem[] = [
    {
      id: 'overview',
      label: 'Overview',
      icon: LayoutDashboard,
      isActive: adminSubView === 'overview',
      onSelect: () => setAdminSubView('overview'),
    },
    {
      id: 'managers',
      label: 'Managers',
      icon: Users,
      isActive: adminSubView === 'managers' || adminSubView === 'referrals',
      onSelect: () => setAdminSubView('managers'),
    },
    {
      id: 'restaurants',
      label: 'Outlets',
      icon: Store,
      isActive: adminSubView === 'restaurants',
      onSelect: () => setAdminSubView('restaurants'),
    },
    {
      id: 'rewards-claims',
      label: 'Claims',
      icon: Gift,
      isActive: ['rewards-claims', 'reward-config', 'referral-rewards', 'wallet', 'claims'].includes(
        adminSubView
      ),
      onSelect: () => {
        setAdminSubView('rewards-claims');
        setClaimsViewMode('table');
      },
    },
    {
      id: 'notifications',
      label: 'Alerts',
      icon: Bell,
      badgeCount: unreadAdminCount,
      isActive: adminSubView === 'notifications',
      onSelect: () => setAdminSubView('notifications'),
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      isActive: adminSubView === 'settings',
      onSelect: () => setAdminSubView('settings'),
    },
  ];

  const items = role === 'manager' ? managerTabs : adminTabs;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-[#123C32] border-t border-[#1B6B50] shadow-[0_-6px_20px_rgba(18,60,50,0.2)] max-w-full overflow-hidden"
    >
      <div
        className={`grid ${
          items.length === 5 ? 'grid-cols-5' : 'grid-cols-6'
        } w-full max-w-full px-1.5 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] gap-1`}
      >
        {items.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onSelect}
              aria-current={item.isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 min-h-[56px] rounded-xl min-w-0 transition-all cursor-pointer ${
                item.isActive
                  ? 'bg-[#1B6B50] text-white shadow-sm font-semibold'
                  : 'text-[#E2E9E3]/75 hover:text-white hover:bg-[#1B6B50]/40 font-medium'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-[22px] h-[22px] transition-colors ${
                    item.isActive ? 'text-[#D5AE62]' : 'text-current'
                  }`}
                />
                {item.badgeCount && item.badgeCount > 0 ? (
                  <span className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-0.5 rounded-full bg-[#D9534F] text-white text-[10px] font-bold flex items-center justify-center leading-none">
                    {item.badgeCount > 9 ? '9+' : item.badgeCount}
                  </span>
                ) : null}
              </div>
              <span className="text-[11px] leading-tight truncate max-w-full tracking-tight">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

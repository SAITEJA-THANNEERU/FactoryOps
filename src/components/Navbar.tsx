import React from 'react';
import { useRouter } from '../contexts/RouterContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  LayoutDashboard,
  Cpu,
  TrendingUp,
  Wrench,
  AlertTriangle,
  ClipboardList,
  CheckCircle2,
  BarChart3,
  BookOpen,
  Activity,
  Settings,
  CalendarCheck,
  Package,
  Shield
} from 'lucide-react';

export const Navbar: React.FC = () => {
  const { currentPath, navigate } = useRouter();
  const { user } = useAuth();

  const getNavItems = () => {
    switch (user?.role) {
      case 'TECHNICIAN':
      case 'OPERATOR':
        return [
          { path: '/dashboard', label: 'My Dashboard', icon: LayoutDashboard },
          { path: '/assigned-tasks', label: 'My Assigned Tasks', icon: ClipboardList },
          { path: '/attendance', label: 'My Attendance', icon: CalendarCheck },
          { path: '/inventory', label: 'Spare Parts', icon: Package },
          { path: '/work-orders', label: 'My Work Orders', icon: ClipboardList },
          { path: '/machines', label: 'Assigned Machines', icon: Cpu },
          { path: '/maintenance', label: 'Maintenance', icon: Wrench },
          { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
          { path: '/sops', label: 'SOPs', icon: BookOpen },
          { path: '/guardian', label: 'Guardian', icon: Shield }
        ];

      case 'PRODUCTION_PLANNER':
      case 'ANALYST':
        return [
          { path: '/dashboard', label: 'Planning Dashboard', icon: LayoutDashboard },
          { path: '/attendance', label: 'My Attendance', icon: CalendarCheck },
          { path: '/inventory', label: 'Spare Parts', icon: Package },
          { path: '/production', label: 'Production', icon: TrendingUp },
          { path: '/analytics', label: 'Production Analysis', icon: BarChart3 },
          { path: '/machines', label: 'Machine Performance', icon: Cpu },
          { path: '/work-orders', label: 'Work Orders', icon: ClipboardList },
          { path: '/guardian', label: 'Guardian', icon: Shield }
        ];

      case 'MANAGER_SUPERVISOR':
      case 'FACTORY_MANAGER':
      case 'SUPERVISOR':
        return [
          { path: '/dashboard', label: 'Overview', icon: LayoutDashboard },
          { path: '/attendance', label: 'Attendance Hub', icon: CalendarCheck },
          { path: '/inventory', label: 'Spare Parts', icon: Package },
          { path: '/production', label: 'Production', icon: TrendingUp },
          { path: '/machines', label: 'Machines', icon: Cpu },
          { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
          { path: '/work-orders', label: 'Work Orders', icon: ClipboardList },
          { path: '/quality', label: 'Quality', icon: CheckCircle2 },
          { path: '/sops', label: 'SOPs', icon: BookOpen },
          { path: '/guardian', label: 'Guardian', icon: Shield }
        ];

      case 'SUPER_ADMIN':
        return [
          { path: '/dashboard', label: 'Reserved Dashboard', icon: LayoutDashboard },
          { path: '/super-admin/overview', label: 'Multi-Plant Overview', icon: Activity },
          { path: '/guardian', label: 'Guardian', icon: Shield }
        ];

      case 'ADMIN':
      case 'FACTORY_OWNER':
      default:
        return [
          { path: '/dashboard', label: 'Overview', icon: LayoutDashboard },
          { path: '/attendance', label: 'Attendance Hub', icon: CalendarCheck },
          { path: '/inventory', label: 'Spare Parts Inventory', icon: Package },
          { path: '/production', label: 'Production', icon: TrendingUp },
          { path: '/machines', label: 'Machines', icon: Cpu },
          { path: '/maintenance', label: 'Maintenance', icon: Wrench },
          { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
          { path: '/work-orders', label: 'Work Orders', icon: ClipboardList },
          { path: '/quality', label: 'Quality', icon: CheckCircle2 },
          { path: '/sops', label: 'SOPs', icon: BookOpen },
          { path: '/data-quality', label: 'Data Quality', icon: Activity },
          { path: '/admin', label: 'Administration', icon: Settings },
          { path: '/guardian', label: 'Guardian', icon: Shield }
        ];
    }
  };

  const factoryNavItems = getNavItems();

  return (
    <nav className="w-full max-w-full bg-white border-b border-[#191923]/10 sticky top-16 z-30 overflow-x-auto scrollbar-none shadow-2xs">
      <div className="max-w-[1850px] mx-auto px-3 sm:px-4 lg:px-6">
        <div className="flex items-center gap-0.5 sm:gap-1 min-w-max py-1.5">
          {factoryNavItems.map(item => {
            const Icon = item.icon;
            const isActive = currentPath === item.path || (item.path === '/dashboard' && currentPath === '/');

            return (
              <button
                key={item.path}
                onClick={() => navigate(item.path)}
                className={`flex items-center gap-1.5 px-2.5 xl:px-3 py-2 text-xs xl:text-[13px] font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#0E79B2]/10 text-[#0E79B2] shadow-2xs'
                    : 'text-slate-600 hover:text-[#191923] hover:bg-slate-100/70'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 xl:w-4 xl:h-4 shrink-0 ${isActive ? 'text-[#0E79B2]' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};

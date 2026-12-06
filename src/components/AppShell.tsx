import React from 'react';
import {
  AlertCircle,
  Boxes,
  Flame,
  History,
  Layers,
  LayoutDashboard,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Settings,
  Shield,
  Users,
} from 'lucide-react';
import { StationSettings, User } from '../types';
import { getRoleLabel } from '../utils';
import SettingsMenu from './SettingsMenu';

export type AppView =
  | 'dashboard'
  | 'inventory'
  | 'catalog'
  | 'team'
  | 'admin-users'
  | 'add'
  | 'edit'
  | 'check'
  | 'history'
  | 'all-history'
  | 'qr-labels';

const PAGE_META: Record<AppView, { title: string; breadcrumb: string }> = {
  dashboard: { title: 'Přehled jednotky', breadcrumb: 'Přehled' },
  inventory: { title: 'Inventář vybavení', breadcrumb: 'Inventář' },
  catalog: { title: 'Globální katalog', breadcrumb: 'Globální katalog' },
  team: { title: 'Tým jednotky', breadcrumb: 'Tým jednotky' },
  'admin-users': { title: 'Správa uživatelů', breadcrumb: 'Správa uživatelů' },
  add: { title: 'Nové vybavení', breadcrumb: 'Inventář / Přidat' },
  edit: { title: 'Úprava vybavení', breadcrumb: 'Inventář / Upravit' },
  check: { title: 'Záznam kontroly', breadcrumb: 'Inventář / Kontrola' },
  history: { title: 'Historie položky', breadcrumb: 'Inventář / Historie' },
  'all-history': { title: 'Protokol kontrol', breadcrumb: 'Protokol kontrol' },
  'qr-labels': { title: 'QR štítky k tisku', breadcrumb: 'QR štítky' },
};

interface AppShellProps {
  user: User;
  stationSettings: StationSettings;
  view: AppView;
  isAdmin: boolean;
  canManageStation: boolean;
  canEditEquipment: boolean;
  pendingReviewModelsCount: number;
  dataError: string | null;
  onRetryLoadData: () => void;
  onNavigate: (nextView: AppView) => void;
  onOpenScanner: () => void;
  onOpenAdd: () => void;
  onOpenSettings: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const AppShell: React.FC<AppShellProps> = ({
  user,
  stationSettings,
  view,
  isAdmin,
  canManageStation,
  canEditEquipment,
  pendingReviewModelsCount,
  dataError,
  onRetryLoadData,
  onNavigate,
  onOpenScanner,
  onOpenAdd,
  onOpenSettings,
  onOpenChangePassword,
  onLogout,
  children,
}) => {
  const navItems: {
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    isActive: boolean;
    metaCount?: number;
  }[] = [
    {
      id: 'dashboard',
      label: 'Přehled',
      icon: LayoutDashboard,
      isActive: view === 'dashboard',
    },
    {
      id: 'inventory',
      label: 'Inventář',
      icon: Boxes,
      isActive: ['inventory', 'add', 'edit', 'check', 'history'].includes(view),
    },
    {
      id: 'catalog',
      label: 'Globální katalog',
      icon: Layers,
      isActive: view === 'catalog',
      metaCount: isAdmin ? pendingReviewModelsCount : 0,
    },
    {
      id: 'all-history',
      label: 'Protokol kontrol',
      icon: History,
      isActive: view === 'all-history',
    },
    {
      id: 'qr-labels',
      label: 'QR štítky',
      icon: QrCode,
      isActive: view === 'qr-labels',
    },
    ...(canManageStation
      ? [
          {
            id: 'team' as AppView,
            label: 'Tým jednotky',
            icon: Users,
            isActive: view === 'team',
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            id: 'admin-users' as AppView,
            label: 'Správa uživatelů',
            icon: Shield,
            isActive: view === 'admin-users',
          },
        ]
      : []),
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-6">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white">
            <Flame className="h-4 w-4" />
          </div>
          <span className="whitespace-nowrap text-base font-bold tracking-tight text-slate-900">
            PožárníEvidence
          </span>
        </div>

        <nav aria-label="Hlavní navigace" className="flex-1 space-y-1 px-3 py-5">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex min-h-[42px] w-full items-center justify-between gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                  item.isActive
                    ? 'bg-red-50 font-semibold text-red-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.metaCount && item.metaCount > 0 ? (
                  <span className="font-mono text-xs font-semibold text-amber-700 tabular-nums">
                    {item.metaCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4">
          <div className="px-2">
            <div className="truncate text-sm font-semibold text-slate-900">{user.name}</div>
            <div className="truncate text-xs text-slate-500">
              {user.stationName} · {getRoleLabel(user.role)}
            </div>
            {stationSettings.stationCode && (
              <div className="mt-0.5 truncate text-[11px] text-slate-400">
                {stationSettings.stationCode}
              </div>
            )}
          </div>
          {canManageStation && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="mt-3 flex min-h-[38px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Nastavení jednotky</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main layout area */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 lg:h-16 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            {/* Mobile Brand */}
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="flex shrink-0 items-center gap-2 lg:hidden"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-600 text-white">
                <Flame className="h-4 w-4" />
              </div>
              <span className="whitespace-nowrap text-base font-bold tracking-tight text-slate-900">
                PožárníEvidence
              </span>
            </button>

            {/* Desktop Breadcrumb */}
            <div className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
              <span className="truncate text-slate-500">{user.stationName}</span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-slate-900">
                {PAGE_META[view].breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenScanner}
              className="flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 sm:text-sm"
            >
              <ScanLine className="h-4 w-4 text-red-600" />
              <span className="hidden sm:inline">Skenovat QR</span>
              <span className="sm:hidden">Sken</span>
            </button>

            {canEditEquipment && (
              <button
                type="button"
                onClick={onOpenAdd}
                className="hidden min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 sm:inline-flex"
              >
                <Plus className="h-4 w-4" />
                <span>Přidat vybavení</span>
              </button>
            )}

            <SettingsMenu
              user={user}
              isAdmin={isAdmin}
              canManageStation={canManageStation}
              onOpenSettings={onOpenSettings}
              onOpenChangePassword={onOpenChangePassword}
              onOpenTeam={() => onNavigate('team')}
              onOpenAdminUsers={() => onNavigate('admin-users')}
              onOpenCatalog={() => onNavigate('catalog')}
              onLogout={onLogout}
            />
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-24 sm:px-6 lg:px-8 lg:py-8">
          {dataError && (
            <div
              role="alert"
              className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-3.5 text-sm text-red-900"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{dataError}</span>
              </div>
              <button
                type="button"
                onClick={onRetryLoadData}
                className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Zkusit znovu</span>
              </button>
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobilní navigace"
        className="no-print fixed right-0 bottom-0 left-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
              view === 'dashboard' ? 'text-red-600' : 'text-slate-500'
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span className="text-[10px] font-medium">Přehled</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
              ['inventory', 'add', 'edit', 'check', 'history'].includes(view)
                ? 'text-red-600'
                : 'text-slate-500'
            }`}
          >
            <Boxes className="h-5 w-5" />
            <span className="text-[10px] font-medium">Inventář</span>
          </button>

          <button
            type="button"
            onClick={onOpenScanner}
            className="flex h-full flex-col items-center justify-center gap-1 text-slate-500 transition-colors hover:text-red-600"
          >
            <ScanLine className="h-5 w-5" />
            <span className="text-[10px] font-medium">Skenovat</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('catalog')}
            className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
              view === 'catalog' ? 'text-red-600' : 'text-slate-500'
            }`}
          >
            <Layers className="h-5 w-5" />
            <span className="text-[10px] font-medium">Katalog</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('all-history')}
            className={`flex h-full flex-col items-center justify-center gap-1 transition-colors ${
              view === 'all-history' || view === 'qr-labels' ? 'text-red-600' : 'text-slate-500'
            }`}
          >
            <History className="h-5 w-5" />
            <span className="text-[10px] font-medium">Protokol</span>
          </button>
        </div>
      </nav>
    </div>
  );
};

export default AppShell;

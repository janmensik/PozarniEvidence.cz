import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, Layers, LogOut, Settings, Shield, SlidersHorizontal, Users } from 'lucide-react';
import { User } from '../types';
import { getRoleLabel } from '../utils';

interface SettingsMenuProps {
  user: User;
  isAdmin: boolean;
  canManageStation: boolean;
  onOpenSettings: () => void;
  onOpenChangePassword?: () => void;
  onOpenTeam: () => void;
  onOpenAdminUsers: () => void;
  onOpenCatalog: () => void;
  onLogout: () => void;
}

const SettingsMenu: React.FC<SettingsMenuProps> = ({
  user,
  isAdmin,
  canManageStation,
  onOpenSettings,
  onOpenChangePassword,
  onOpenTeam,
  onOpenAdminUsers,
  onOpenCatalog,
  onLogout,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const canChangePassword =
    Boolean(onOpenChangePassword) &&
    (user.authProvider === 'password' || user.authProvider === 'both');

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Nastavení a účet"
        title="Nastavení"
        className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
          open
            ? 'border-slate-300 bg-slate-100 text-slate-900'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
      >
        <Settings className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 origin-top-right overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        >
          {/* Account Summary */}
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="truncate text-sm font-semibold text-slate-900">{user.name}</div>
            <div className="truncate text-xs text-slate-500">{user.email}</div>
            <div className="mt-1 truncate text-xs text-slate-500">
              {user.stationName || 'Bez jednotky'} ·{' '}
              <span className="font-medium text-slate-700">{getRoleLabel(user.role)}</span>
            </div>
          </div>

          <div className="border-b border-slate-100 p-1.5">
            {canManageStation && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
                >
                  <SlidersHorizontal className="h-4 w-4 shrink-0 text-slate-500" />
                  <span>Nastavení jednotky</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onOpenTeam();
                  }}
                  className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
                >
                  <Users className="h-4 w-4 shrink-0 text-slate-500" />
                  <span>Tým jednotky</span>
                </button>
              </>
            )}

            {isAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenAdminUsers();
                }}
                className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <Shield className="h-4 w-4 shrink-0 text-red-600" />
                <span>Správa uživatelů (Admin)</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenCatalog();
              }}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Layers className="h-4 w-4 shrink-0 text-slate-500" />
              <span>Globální katalog</span>
            </button>

            {canChangePassword && onOpenChangePassword && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenChangePassword();
                }}
                className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <KeyRound className="h-4 w-4 shrink-0 text-slate-500" />
                <span>Změnit heslo</span>
              </button>
            )}
          </div>

          {/* Logout */}
          <div className="p-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>Odhlásit se</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsMenu;

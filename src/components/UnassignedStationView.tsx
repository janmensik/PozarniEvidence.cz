import React, { useState } from 'react';
import { Building2, Flame, LogOut, MailCheck, Plus } from 'lucide-react';
import { RecipientInvitation, User } from '../types';
import { getRoleLabel } from '../utils';

interface UnassignedStationViewProps {
  user: User;
  pendingInvitations: RecipientInvitation[];
  onAcceptInvitation: (token: string) => Promise<void>;
  onCreateOwnStation: () => Promise<void>;
  onLogout: () => Promise<void>;
}

const UnassignedStationView: React.FC<UnassignedStationViewProps> = ({
  user,
  pendingInvitations,
  onAcceptInvitation,
  onCreateOwnStation,
  onLogout,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleAccept = async (inv: RecipientInvitation) => {
    if (!inv.token) return;
    setBusyId(inv.id);
    try {
      await onAcceptInvitation(inv.token);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateStation = async () => {
    setBusyId('create');
    try {
      await onCreateOwnStation();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-12">
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-600 text-white">
              <Flame className="h-5 w-5" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900">PožárníEvidence</span>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Odhlásit se</span>
          </button>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Building2 className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900">
            Účet není připojen k žádné jednotce
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
            Přihlášený účet <span className="font-medium text-slate-700">{user.email}</span> aktuálně nepatří k žádné hasičské jednotce. Přijměte pozvánku od správce jednotky, nebo založte vlastní novou jednotku.
          </p>

          {pendingInvitations.length > 0 && (
            <div className="mt-6 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <MailCheck className="h-4 w-4" />
                <span>Čekající pozvánky pro Váš e-mail ({pendingInvitations.length})</span>
              </div>

              {pendingInvitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {inv.stationName || 'Hasičská jednotka'}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600">
                      Role: <strong>{getRoleLabel(inv.role)}</strong>
                      {inv.invitedByName ? ` · Pozval(a): ${inv.invitedByName}` : ''}
                    </div>
                  </div>
                  {inv.token ? (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleAccept(inv)}
                      className="min-h-[38px] shrink-0 whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                    >
                      {busyId === inv.id ? 'Připojování...' : 'Připojit se'}
                    </button>
                  ) : (
                    <p className="text-xs text-slate-600 sm:max-w-[190px] sm:text-right">
                      Pro připojení otevřete odkaz z pozvánky a přihlaste se.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="mt-6 border-t border-slate-100 pt-6">
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void handleCreateStation()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-red-600" />
              <span>
                {busyId === 'create' ? 'Zakládání jednotky...' : 'Založit vlastní jednotku (JSDH)'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UnassignedStationView;

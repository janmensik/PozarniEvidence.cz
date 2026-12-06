import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Mail,
  RefreshCw,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  apiService,
  type InviteMemberResponse,
  type StationInvitationWithLinks,
} from '../services/api';
import { StationAssignableRole, StationMember, User } from '../types';
import { formatCzechDate, getRoleDescription, getRoleLabel } from '../utils';
import ConfirmDialog from './ConfirmDialog';

interface StationTeamViewProps {
  currentUser: User;
  stationName: string;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const ASSIGNABLE_ROLES: StationAssignableRole[] = ['manager', 'specialist', 'user'];

const StationTeamView: React.FC<StationTeamViewProps> = ({
  currentUser,
  stationName,
  onNotify,
}) => {
  const [members, setMembers] = useState<StationMember[]>([]);
  const [invitations, setInvitations] = useState<StationInvitationWithLinks[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<StationAssignableRole>('user');
  const [submitting, setSubmitting] = useState(false);
  const [lastInviteResult, setLastInviteResult] = useState<InviteMemberResponse | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<StationMember | null>(null);

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiService.getStationTeam();
      setMembers(data.members);
      setInvitations(data.invitations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepodařilo se načíst tým jednotky.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const handleCopyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      onNotify('success', 'Odkaz k pozvánce byl zkopírován do schránky.');
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2500);
    } catch {
      onNotify('error', 'Nepodařilo se zkopírovat odkaz.');
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inviteEmail.trim();
    if (!trimmed || !trimmed.includes('@')) {
      onNotify('error', 'Zadejte platnou e-mailovou adresu.');
      return;
    }

    setSubmitting(true);
    setLastInviteResult(null);
    try {
      const result = await apiService.inviteStationMember({
        email: trimmed,
        role: inviteRole,
      });
      setInviteEmail('');
      await loadTeam();

      if (result.mode === 'connected' && result.member) {
        onNotify(
          'success',
          `Uživatel ${result.member.name} (${result.member.email}) byl připojen k Vaší jednotce.`
        );
      } else {
        setLastInviteResult(result);
        if (result.emailSent) {
          onNotify('success', `Pozvánka byla odeslána e-mailem na ${trimmed}.`);
        } else {
          onNotify(
            'info',
            `Pozvánka pro ${trimmed} byla vytvořena. Odešlete odkaz nebo otevřete e-mail.`
          );
        }
      }
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Nepodařilo se přidat nebo pozvat uživatele.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleChange = async (member: StationMember, nextRole: StationAssignableRole) => {
    if (member.role === nextRole) return;
    setBusyUid(member.uid);
    try {
      const updated = await apiService.updateStationMemberRole(member.uid, nextRole);
      setMembers((prev) => prev.map((m) => (m.uid === member.uid ? updated : m)));
      onNotify('success', `Role uživatele ${member.name} změněna na ${getRoleLabel(nextRole)}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Nepodařilo se změnit roli.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleConfirmDisconnect = async () => {
    if (!pendingDisconnect) return;
    const target = pendingDisconnect;
    setPendingDisconnect(null);
    setBusyUid(target.uid);
    try {
      await apiService.disconnectStationMember(target.uid);
      setMembers((prev) => prev.filter((m) => m.uid !== target.uid));
      onNotify('info', `Uživatel ${target.name} byl odpojen z jednotky.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Nepodařilo se odpojit uživatele.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRevokeInvite = async (inv: StationInvitationWithLinks) => {
    setBusyUid(inv.id);
    try {
      await apiService.revokeStationInvitation(inv.id);
      setInvitations((prev) => prev.filter((i) => i.id !== inv.id));
      onNotify('info', `Pozvánka pro ${inv.email} byla zrušena.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Nepodařilo se zrušit pozvánku.');
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Tým jednotky</h1>
          <p className="mt-1 text-sm text-slate-500">
            Správa členů, rolí a pozvánek pro jednotku {stationName}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTeam()}
          className="inline-flex min-h-[38px] items-center gap-1.5 self-start whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Obnovit</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-5 py-3.5 text-sm text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Invite / Connect Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <UserPlus className="h-4 w-4 text-red-600" />
          <h2>Přidat nebo pozvat uživatele</h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Zadejte e-mail uživatele. Pokud již má účet bez jednotky, připojí se ihned. Pokud účet ještě nemá, vytvoří se pozvánka a odešle se žádost o připojení e-mailem.
        </p>

        <form onSubmit={handleInviteSubmit} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label htmlFor="invite-email" className="block text-xs font-medium text-slate-700">
              E-mail uživatele
            </label>
            <input
              id="invite-email"
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="hasic@jednotka.cz"
              required
              className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="invite-role" className="block text-xs font-medium text-slate-700">
              Role v jednotce
            </label>
            <select
              id="invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as StationAssignableRole)}
              className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            >
              {ASSIGNABLE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {getRoleLabel(r)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end sm:col-span-3">
            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[42px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
            >
              <Mail className="h-4 w-4" />
              <span>{submitting ? 'Odesílání...' : 'Přidat / Pozvat'}</span>
            </button>
          </div>
        </form>

        {/* Role Legend */}
        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500 sm:grid-cols-3">
          {ASSIGNABLE_ROLES.map((r) => (
            <div key={r}>
              <span className="font-semibold text-slate-800">{getRoleLabel(r)}:</span>{' '}
              {getRoleDescription(r)}
            </div>
          ))}
        </div>

        {/* Last created invitation action banner */}
        {lastInviteResult?.mode === 'invited' && lastInviteResult.inviteUrl && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="text-sm font-semibold text-emerald-950">
              {lastInviteResult.emailSent
                ? `Pozvánka byla odeslána e-mailem na ${lastInviteResult.invitation?.email}`
                : `Pozvánka pro ${lastInviteResult.invitation?.email} je připravena`}
            </div>
            {!lastInviteResult.emailSent && lastInviteResult.emailNotice && (
              <p className="mt-1 text-xs text-emerald-900">{lastInviteResult.emailNotice}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopyLink('latest', lastInviteResult.inviteUrl!)
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-50"
              >
                {copiedId === 'latest' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>Kopírovat odkaz k pozvánce</span>
              </button>
              {lastInviteResult.mailtoUrl && (
                <a
                  href={lastInviteResult.mailtoUrl}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Otevřít v e-mailu</span>
                </a>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Active Station Members */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-500" />
            <h2 className="text-base font-semibold text-slate-900">
              Členové jednotky ({members.length})
            </h2>
          </div>
        </div>

        {loading && members.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">Načítání členů...</div>
        ) : members.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            Žádní připojení členové.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {members.map((member) => {
              const isSelf = member.uid === currentUser.id;
              const isTargetAdmin = member.role === 'admin';
              const canEditRole = !isTargetAdmin;
              const canDisconnect = !isSelf && (!isTargetAdmin || currentUser.role === 'admin');

              return (
                <div
                  key={member.uid}
                  className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {member.name}
                      </span>
                      {isSelf && (
                        <span className="text-xs font-medium text-slate-400">(Váš účet)</span>
                      )}
                      {isTargetAdmin && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                          <Shield className="h-3 w-3" />
                          Admin
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      {member.email} · přihlášení:{' '}
                      {member.authProvider === 'both'
                        ? 'Google i heslo'
                        : member.authProvider === 'password'
                          ? 'E-mail a heslo'
                          : 'Google'}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {canEditRole ? (
                      <select
                        aria-label={`Role pro ${member.name}`}
                        value={member.role}
                        disabled={busyUid === member.uid}
                        onChange={(e) =>
                          void handleRoleChange(member, e.target.value as StationAssignableRole)
                        }
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-red-600 focus:outline-none disabled:opacity-60"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {getRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="px-2 text-xs font-semibold text-slate-600">
                        {getRoleLabel(member.role)}
                      </span>
                    )}

                    {canDisconnect && (
                      <button
                        type="button"
                        disabled={busyUid === member.uid}
                        onClick={() => setPendingDisconnect(member)}
                        title="Odpojit uživatele z jednotky"
                        className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:border-red-200 hover:bg-red-50 disabled:opacity-50"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                        <span>Odpojit</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Pending Invitations */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Čekající pozvánky ({invitations.length})
          </h2>
          <p className="text-xs text-slate-500">
            Pozvaný uživatel se po registraci nebo přihlášení se stejným e-mailem automaticky připojí k jednotce.
          </p>
        </div>

        {invitations.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-slate-500">
            Aktuálně nečekají žádné nevyřízené pozvánky.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900">{inv.email}</div>
                  <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Role: <strong>{getRoleLabel(inv.role)}</strong> · Platnost do{' '}
                    {formatCzechDate(inv.expiresAt)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(inv.id, inv.inviteUrl)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    {copiedId === inv.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>Odkaz</span>
                  </button>
                  <a
                    href={inv.mailtoUrl}
                    className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    <span>E-mail</span>
                  </a>
                  <button
                    type="button"
                    disabled={busyUid === inv.id}
                    onClick={() => void handleRevokeInvite(inv)}
                    title="Zrušit pozvánku"
                    aria-label={`Zrušit pozvánku pro ${inv.email}`}
                    className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDisconnect)}
        title="Odpojit uživatele z jednotky?"
        description={
          pendingDisconnect
            ? `Uživatel ${pendingDisconnect.name} (${pendingDisconnect.email}) ztratí přístup k inventáři a kontrolám jednotky ${stationName}.`
            : ''
        }
        confirmLabel="Odpojit"
        cancelLabel="Zrušit"
        destructive
        onConfirm={handleConfirmDisconnect}
        onCancel={() => setPendingDisconnect(null)}
      />
    </div>
  );
};

export default StationTeamView;

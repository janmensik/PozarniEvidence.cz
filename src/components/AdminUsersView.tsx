import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  RefreshCw,
  Save,
  Search,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import { apiService } from '../services/api';
import { StationMember, StationSummary, User, UserRole } from '../types';
import { formatCzechDate, getRoleLabel } from '../utils';
import ConfirmDialog from './ConfirmDialog';

interface AdminUsersViewProps {
  currentUser: User;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onSelfUpdated?: () => Promise<void>;
}

const ALL_ROLES: UserRole[] = ['admin', 'manager', 'specialist', 'user'];

interface EditDraft {
  name: string;
  role: UserRole;
  stationId: string;
}

const AdminUsersView: React.FC<AdminUsersViewProps> = ({
  currentUser,
  onNotify,
  onSelfUpdated,
}) => {
  const [users, setUsers] = useState<StationMember[]>([]);
  const [stations, setStations] = useState<StationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'All' | UserRole>('All');

  const [drafts, setDrafts] = useState<Record<string, EditDraft>>({});
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<StationMember | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiService.getAdminUsers();
      setUsers(data.users);
      setStations(data.stations);
      const nextDrafts: Record<string, EditDraft> = {};
      for (const u of data.users) {
        nextDrafts[u.uid] = {
          name: u.name,
          role: u.role,
          stationId: u.stationId ?? '',
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepodařilo se načíst uživatele.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'All' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.stationName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [users, search, roleFilter]);

  const isDirty = (u: StationMember): boolean => {
    const d = drafts[u.uid];
    if (!d) return false;
    return (
      d.name.trim() !== u.name ||
      d.role !== u.role ||
      (d.stationId || null) !== (u.stationId ?? null)
    );
  };

  const handleSaveUser = async (u: StationMember) => {
    const draft = drafts[u.uid];
    if (!draft) return;
    setSavingUid(u.uid);
    try {
      const updated = await apiService.adminUpdateUser(u.uid, {
        name: draft.name.trim() || u.name,
        role: draft.role,
        stationId: draft.stationId ? draft.stationId : null,
      });
      setUsers((prev) => prev.map((item) => (item.uid === u.uid ? updated : item)));
      setDrafts((prev) => ({
        ...prev,
        [u.uid]: {
          name: updated.name,
          role: updated.role,
          stationId: updated.stationId ?? '',
        },
      }));
      onNotify('success', `Účet ${updated.name} (${updated.email}) byl aktualizován.`);
      if (u.uid === currentUser.id && onSelfUpdated) {
        await onSelfUpdated();
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Nepodařilo se upravit účet.');
    } finally {
      setSavingUid(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    setSavingUid(target.uid);
    try {
      await apiService.adminDeleteUser(target.uid);
      setUsers((prev) => prev.filter((item) => item.uid !== target.uid));
      onNotify('info', `Uživatel ${target.name} (${target.email}) byl odstraněn.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Nepodařilo se odstranit uživatele.');
    } finally {
      setSavingUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
            <Shield className="h-3.5 w-3.5" />
            <span>Globální administrace</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Správa všech uživatelů a jednotek
          </h1>
          <p className="mt-1 text-sm text-slate-500 tabular-nums">
            Celkem {users.length} uživatelů v {stations.length} hasičských jednotkách
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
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

      {/* Search & Filter */}
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Hledat podle jména, e-mailu nebo jednotky..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
          />
        </div>

        <select
          aria-label="Filtrovat podle role"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as 'All' | UserRole)}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-700 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
        >
          <option value="All">Všechny role</option>
          {ALL_ROLES.map((r) => (
            <option key={r} value={r}>
              {getRoleLabel(r)}
            </option>
          ))}
        </select>
      </div>

      {/* Users List */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 border-b border-slate-100 px-6 py-4">
          <Users className="h-4 w-4 text-slate-500" />
          <h2 className="text-base font-semibold text-slate-900">
            Uživatelské účty ({filteredUsers.length})
          </h2>
        </div>

        {loading && users.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">Načítání účtů...</div>
        ) : filteredUsers.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            Nebyl nalezen žádný odpovídající uživatel.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredUsers.map((u) => {
              const draft = drafts[u.uid] || {
                name: u.name,
                role: u.role,
                stationId: u.stationId ?? '',
              };
              const dirty = isDirty(u);
              const isSelf = u.uid === currentUser.id;

              return (
                <div key={u.uid} className="space-y-3 px-6 py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs text-slate-500">{u.email}</span>
                      {isSelf && (
                        <span className="ml-2 text-xs font-semibold text-red-700">(Váš účet)</span>
                      )}
                    </div>
                    <span className="text-xs text-slate-400 tabular-nums">
                      Vytvořen: {formatCzechDate(u.createdAt)} ·{' '}
                      {u.authProvider === 'both'
                        ? 'Google + Heslo'
                        : u.authProvider === 'password'
                          ? 'Heslo'
                          : 'Google'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12 md:items-center">
                    <div className="md:col-span-4">
                      <input
                        type="text"
                        aria-label={`Jméno pro ${u.email}`}
                        value={draft.name}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [u.uid]: { ...draft, name: e.target.value },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
                      />
                    </div>

                    <div className="md:col-span-3">
                      <select
                        aria-label={`Role pro ${u.email}`}
                        value={draft.role}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [u.uid]: { ...draft, role: e.target.value as UserRole },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {getRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-3">
                      <select
                        aria-label={`Jednotka pro ${u.email}`}
                        value={draft.stationId}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [u.uid]: { ...draft, stationId: e.target.value },
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
                      >
                        <option value="">Nepřiřazeno k žádné jednotce</option>
                        {stations.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 md:col-span-2">
                      <button
                        type="button"
                        disabled={!dirty || savingUid === u.uid}
                        onClick={() => void handleSaveUser(u)}
                        className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Uložit</span>
                      </button>

                      {!isSelf && (
                        <button
                          type="button"
                          disabled={savingUid === u.uid}
                          onClick={() => setPendingDelete(u)}
                          title="Odstranit uživatele"
                          aria-label={`Odstranit uživatele ${u.name}`}
                          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Stations Overview */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 border-b border-slate-100 px-6 py-4">
          <Building2 className="h-4 w-4 text-slate-500" />
          <h2 className="text-base font-semibold text-slate-900">
            Registrované jednotky ({stations.length})
          </h2>
        </div>

        <div className="divide-y divide-slate-100">
          {stations.map((st) => (
            <div
              key={st.id}
              className="flex flex-col justify-between gap-2 px-6 py-3.5 sm:flex-row sm:items-center"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {st.name}
                  {st.code ? (
                    <span className="ml-2 text-xs font-normal text-slate-500">{st.code}</span>
                  ) : null}
                </div>
                <div className="text-xs text-slate-500">
                  {st.address || 'Bez zadané adresy'} · ID: <span className="font-mono">{st.id}</span>
                </div>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600 tabular-nums">
                <span>{st.memberCount} členů</span>
                <span>{st.equipmentCount} ks vybavení</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Odstranit uživatelský účet?"
        description={
          pendingDelete
            ? `Účet uživatele ${pendingDelete.name} (${pendingDelete.email}) bude trvale odstraněn. Historie jím provedených kontrol zůstane zachována.`
            : ''
        }
        confirmLabel="Odstranit účet"
        cancelLabel="Zrušit"
        destructive
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};

export default AdminUsersView;

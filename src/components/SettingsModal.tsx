import React, { useEffect, useState } from 'react';
import { AlertCircle, Building2, MapPin, Plus, Trash2, User as UserIcon, X } from 'lucide-react';
import { StationLocation, StationSettings, User } from '../types';
import {
  autoCorrectPlacePrefix,
  formatCodeReplacements,
  isValidPlacePrefix,
  suggestPlacePrefix,
} from '../utils';

interface SettingsModalProps {
  open: boolean;
  user: User;
  stationSettings: StationSettings;
  locationUsageCounts?: Record<string, number>;
  onSave: (payload: {
    userName: string;
    userEmail: string;
    stationSettings: StationSettings;
  }) => Promise<void>;
  onClose: () => void;
}

const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  user,
  stationSettings,
  locationUsageCounts = {},
  onSave,
  onClose,
}) => {
  const [userName, setUserName] = useState(user.name);
  const [userEmail, setUserEmail] = useState(user.email);
  const [stationName, setStationName] = useState(stationSettings.stationName);
  const [stationCode, setStationCode] = useState(stationSettings.stationCode);
  const [stationAddress, setStationAddress] = useState(stationSettings.stationAddress);
  const [warningDaysInput, setWarningDaysInput] = useState(
    String(stationSettings.warningDaysBeforeDue)
  );
  const [locations, setLocations] = useState<StationLocation[]>(
    stationSettings.locations?.map((loc) => ({ ...loc })) ?? []
  );
  const [newLocationInput, setNewLocationInput] = useState('');
  const [prefixHint, setPrefixHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUserName(user.name);
    setUserEmail(user.email);
    setStationName(stationSettings.stationName);
    setStationCode(stationSettings.stationCode);
    setStationAddress(stationSettings.stationAddress);
    setWarningDaysInput(String(stationSettings.warningDaysBeforeDue));
    const used = new Set<string>();
    const hydrated = (stationSettings.locations ?? []).map((loc) => {
      const existingPrefix = (loc.codePrefix || '').trim().toUpperCase();
      const resolvedPrefix =
        isValidPlacePrefix(existingPrefix) && !used.has(existingPrefix)
          ? existingPrefix
          : suggestPlacePrefix(loc.name, used);
      used.add(resolvedPrefix);
      return { ...loc, codePrefix: resolvedPrefix };
    });
    setLocations(hydrated);
    setNewLocationInput('');
    setPrefixHint(null);
    setError(null);
  }, [open, user, stationSettings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleAddLocation = () => {
    const trimmed = newLocationInput.trim();
    if (!trimmed) return;
    if (locations.some((loc) => loc.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(`Umístění „${trimmed}“ je již v seznamu.`);
      return;
    }
    setError(null);
    setPrefixHint(null);
    setLocations((prev) => {
      const used = prev.map((l) => l.codePrefix || '').filter(Boolean);
      const suggested = suggestPlacePrefix(trimmed, used);
      return [
        ...prev,
        {
          id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          codePrefix: suggested,
          sortOrder: prev.length,
        },
      ];
    });
    setNewLocationInput('');
  };

  const handleUpdateLocation = (id: string, value: string) => {
    setLocations((prev) =>
      prev.map((loc) => (loc.id === id ? { ...loc, name: value } : loc))
    );
  };

  const handleUpdateLocationPrefix = (id: string, rawValue: string) => {
    const { prefix: sanitized, replacements } = autoCorrectPlacePrefix(rawValue);
    if (replacements.length > 0) {
      setPrefixHint(
        `Podobný znak automaticky opraven: ${formatCodeReplacements(replacements)} (převádíme O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V).`
      );
    } else {
      setPrefixHint(null);
    }
    setLocations((prev) =>
      prev.map((loc) => (loc.id === id ? { ...loc, codePrefix: sanitized } : loc))
    );
  };

  const handleRemoveLocation = (id: string) => {
    if (locations.length <= 1) return;
    if ((locationUsageCounts[id] ?? 0) > 0) return;
    setLocations((prev) => prev.filter((loc) => loc.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = userName.trim();
    const trimmedEmail = userEmail.trim();
    const trimmedStation = stationName.trim();
    const parsedDays = Number.parseInt(warningDaysInput, 10);

    // Include any pending typed location if user clicked Save without pressing Add
    const usedBeforeMerge = locations.map((l) => l.codePrefix || '').filter(Boolean);
    const mergedLocations: StationLocation[] = newLocationInput.trim()
      ? [
          ...locations,
          {
            id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: newLocationInput.trim(),
            codePrefix: suggestPlacePrefix(newLocationInput.trim(), usedBeforeMerge),
            sortOrder: locations.length,
          },
        ]
      : locations;

    const seenLocs = new Set<string>();
    const seenPrefixes = new Set<string>();
    const cleanedLocations: StationLocation[] = [];
    for (const loc of mergedLocations) {
      const trimmed = loc.name.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenLocs.has(key)) {
        setError(`Umístění „${trimmed}“ je v seznamu uvedeno vícekrát.`);
        return;
      }
      seenLocs.add(key);

      const prefix = (loc.codePrefix || '').trim().toUpperCase();
      if (!isValidPlacePrefix(prefix)) {
        setError(
          `Umístění „${trimmed}“ musí mít 2znakový prefix z povolených znaků (0–9 a 17 písmen bez O, Q, I, L, Z, S, G, B, U).`
        );
        return;
      }
      if (seenPrefixes.has(prefix)) {
        setError(
          `Prefix „${prefix}“ je použit u více umístění. Každé umístění musí mít unikátní 2znakový prefix.`
        );
        return;
      }
      seenPrefixes.add(prefix);

      cleanedLocations.push({
        id: loc.id.startsWith('new-') ? '' : loc.id,
        name: trimmed,
        codePrefix: prefix,
        sortOrder: cleanedLocations.length,
      });
    }

    if (!trimmedName) {
      setError('Vyplňte jméno uživatele.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Zadejte platnou e-mailovou adresu.');
      return;
    }
    if (!trimmedStation) {
      setError('Vyplňte název jednotky.');
      return;
    }
    if (!Number.isFinite(parsedDays) || parsedDays < 0 || parsedDays > 60) {
      setError('Předstih upozornění před kontrolou musí být v rozmezí 0 až 60 dní.');
      return;
    }
    if (cleanedLocations.length === 0) {
      setError('Zadejte alespoň jedno umístění (např. CAS 30R, Člun, Jednotka · Garáž).');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        userName: trimmedName,
        userEmail: trimmedEmail,
        stationSettings: {
          stationName: trimmedStation,
          stationCode: stationCode.trim(),
          stationAddress: stationAddress.trim(),
          warningDaysBeforeDue: parsedDays,
          onboardingCompleted: true,
          locations: cleanedLocations,
        },
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepodařilo se uložit nastavení.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 id="settings-modal-title" className="text-base font-semibold text-slate-900">
              Nastavení uživatele a jednotky
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Základní údaje účtu správce a konfigurace hasičské jednotky (JSDH).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít nastavení"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-6">
            {/* User Profile Section */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <UserIcon className="h-4 w-4 text-slate-400" />
                <span>Profil uživatele</span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-user-name"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Jméno a příjmení
                  </label>
                  <input
                    id="settings-user-name"
                    type="text"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    required
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-user-email"
                    className="block text-sm font-medium text-slate-700"
                  >
                    E-mail
                  </label>
                  <input
                    id="settings-user-email"
                    type="email"
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    required
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>
              </div>
            </section>

            <hr className="border-slate-100" />

            {/* Station Settings Section */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Building2 className="h-4 w-4 text-slate-400" />
                <span>Nastavení jednotky</span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-station-name"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Název jednotky (JSDH)
                  </label>
                  <input
                    id="settings-station-name"
                    type="text"
                    value={stationName}
                    onChange={(e) => setStationName(e.target.value)}
                    placeholder="např. JSDH Horní Lhota"
                    required
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-station-code"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Označení / kategorie JPO
                  </label>
                  <input
                    id="settings-station-code"
                    type="text"
                    value={stationCode}
                    onChange={(e) => setStationCode(e.target.value)}
                    placeholder="např. JPO II / JPO III"
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-station-address"
                  className="block text-sm font-medium text-slate-700"
                >
                  Adresa jednotky / zbrojnice
                </label>
                <input
                  id="settings-station-address"
                  type="text"
                  value={stationAddress}
                  onChange={(e) => setStationAddress(e.target.value)}
                  placeholder="např. Hasičská 120, Praha"
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-warning-days"
                  className="block text-sm font-medium text-slate-700"
                >
                  Upozornění před termínem kontroly (dny)
                </label>
                <input
                  id="settings-warning-days"
                  type="number"
                  min={0}
                  max={60}
                  value={warningDaysInput}
                  onChange={(e) => setWarningDaysInput(e.target.value)}
                  required
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none sm:w-40"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Položky s blížícím se termínem v tomto intervalu se automaticky označí jako „Vyžaduje kontrolu“.
                </p>
              </div>
            </section>

            <hr className="border-slate-100" />

            {/* Station & Vehicle Locations Section */}
            <section className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <MapPin className="h-4 w-4 text-slate-400" />
                  <span>Umístění v jednotce / vozidla</span>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {locations.length} položek
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Každé umístění má vlastní 2znakový prefix pro generování 6znakových kódů vybavení (0–9 a 17 písmen; podobné znaky O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V se opraví automaticky). Stávající kódy položek zůstávají beze změny.
              </p>

              {prefixHint && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {prefixHint}
                </p>
              )}

              <div className="space-y-2">
                {locations.map((loc, index) => {
                  const assignedCount = locationUsageCounts[loc.id] ?? 0;
                  const cannotDelete = locations.length <= 1 || assignedCount > 0;
                  const prefixValue = (loc.codePrefix || '').toUpperCase();
                  const isPrefixInvalid = !isValidPlacePrefix(prefixValue);
                  const isPrefixDuplicate =
                    prefixValue.length === 2 &&
                    locations.filter(
                      (other) => (other.codePrefix || '').trim().toUpperCase() === prefixValue
                    ).length > 1;
                  return (
                    <div key={loc.id} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={prefixValue}
                        onChange={(e) => handleUpdateLocationPrefix(loc.id, e.target.value)}
                        maxLength={2}
                        placeholder="CA"
                        title="2znakový prefix pro kódy vybavení v tomto umístění"
                        aria-label={`Prefix kódu pro umístění ${index + 1}`}
                        className={`w-16 shrink-0 rounded-xl border px-2 py-2 text-center font-mono text-sm font-semibold tracking-widest uppercase focus:ring-2 focus:outline-none ${
                          isPrefixInvalid || isPrefixDuplicate
                            ? 'border-red-400 bg-red-50/50 text-red-700 focus:border-red-600 focus:ring-red-600/15'
                            : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-red-600 focus:bg-white focus:ring-red-600/15'
                        }`}
                      />
                      <input
                        type="text"
                        value={loc.name}
                        onChange={(e) => handleUpdateLocation(loc.id, e.target.value)}
                        placeholder="Název umístění nebo vozidla"
                        aria-label={`Umístění ${index + 1}`}
                        className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                      />
                      {assignedCount > 0 && (
                        <span className="shrink-0 font-mono text-xs text-slate-500 tabular-nums">
                          {assignedCount} ks
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={cannotDelete}
                        onClick={() => handleRemoveLocation(loc.id)}
                        title={
                          assignedCount > 0
                            ? `Nelze odebrat — přiřazeno k ${assignedCount} položkám vybavení`
                            : 'Odebrat umístění'
                        }
                        aria-label={`Odebrat umístění ${loc.name || index + 1}`}
                        className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex gap-2 pt-1">
                <input
                  id="settings-new-location"
                  type="text"
                  value={newLocationInput}
                  onChange={(e) => setNewLocationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddLocation();
                    }
                  }}
                  placeholder="Přidat nové umístění (např. CAS 20, Člun, Sklad CHS)..."
                  className="block w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:bg-white focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddLocation}
                  disabled={!newLocationInput.trim()}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Přidat</span>
                </button>
              </div>
            </section>
          </div>

          <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-slate-100 pt-5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              Zrušit
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] whitespace-nowrap rounded-xl bg-red-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
            >
              {saving ? 'Ukládání...' : 'Uložit nastavení'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SettingsModal;

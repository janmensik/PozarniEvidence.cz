import React, { useState } from 'react';
import { AlertCircle, Building2, Flame, LogOut, MapPin, Plus, Trash2 } from 'lucide-react';
import { StationLocation, StationSettings, User } from '../types';
import {
  autoCorrectPlacePrefix,
  formatCodeReplacements,
  isValidPlacePrefix,
  suggestPlacePrefix,
} from '../utils';

interface StationOnboardingProps {
  user: User;
  initialSettings: StationSettings;
  onComplete: (payload: {
    userName: string;
    userEmail: string;
    stationSettings: StationSettings;
  }) => Promise<void>;
  onLogout: () => Promise<void>;
}

const SUGGESTED_PLACES = [
  'CAS 20',
  'DA (Dopravní automobil)',
  'Jednotka · Garáž',
  'Jednotka · Sklad',
  'Technický přívěs',
];

const StationOnboarding: React.FC<StationOnboardingProps> = ({
  user,
  initialSettings,
  onComplete,
  onLogout,
}) => {
  const [stationName, setStationName] = useState(
    initialSettings.stationName &&
      initialSettings.stationName !== 'Nová hasičská stanice' &&
      initialSettings.stationName !== 'Nová jednotka'
      ? initialSettings.stationName
      : ''
  );
  const [stationCode, setStationCode] = useState(initialSettings.stationCode || '');
  const [stationAddress, setStationAddress] = useState(initialSettings.stationAddress || '');
  const [warningDaysInput, setWarningDaysInput] = useState(
    String(initialSettings.warningDaysBeforeDue ?? 3)
  );
  const [locations, setLocations] = useState<StationLocation[]>(() => {
    const used = new Set<string>();
    return (initialSettings.locations ?? []).map((l) => {
      const p = (l.codePrefix || '').trim().toUpperCase();
      const resolved = isValidPlacePrefix(p) && !used.has(p) ? p : suggestPlacePrefix(l.name, used);
      used.add(resolved);
      return { ...l, codePrefix: resolved };
    });
  });
  const [newPlaceInput, setNewPlaceInput] = useState('');
  const [prefixHint, setPrefixHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const addPlace = (rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    if (locations.some((loc) => loc.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(`Umístění „${trimmed}“ je již přidáno.`);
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
  };

  const handleUpdatePrefix = (id: string, rawValue: string) => {
    const { prefix: sanitized, replacements } = autoCorrectPlacePrefix(rawValue);
    if (replacements.length > 0) {
      setPrefixHint(
        `Podobný znak automaticky opraven: ${formatCodeReplacements(replacements)} (převádíme O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V).`
      );
    } else {
      setPrefixHint(null);
    }
    setLocations((prev) =>
      prev.map((item) => (item.id === id ? { ...item, codePrefix: sanitized } : item))
    );
  };

  const handleAddPlaceClick = () => {
    addPlace(newPlaceInput);
    setNewPlaceInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedStation = stationName.trim();
    if (!trimmedStation) {
      setError('Zadejte název Vaší jednotky (JSDH).');
      return;
    }

    const parsedDays = Number.parseInt(warningDaysInput, 10);
    if (!Number.isFinite(parsedDays) || parsedDays < 0 || parsedDays > 60) {
      setError('Předstih upozornění musí být číslo mezi 0 a 60 dny.');
      return;
    }

    const usedBeforeMerge = locations.map((l) => l.codePrefix || '').filter(Boolean);
    const merged = newPlaceInput.trim()
      ? [
          ...locations,
          {
            id: '',
            name: newPlaceInput.trim(),
            codePrefix: suggestPlacePrefix(newPlaceInput.trim(), usedBeforeMerge),
            sortOrder: locations.length,
          },
        ]
      : locations;

    const seen = new Set<string>();
    const seenPrefixes = new Set<string>();
    const cleanedLocations: StationLocation[] = [];
    for (const loc of merged) {
      const n = loc.name.trim();
      if (!n) continue;
      const key = n.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const prefix = (loc.codePrefix || '').trim().toUpperCase();
      if (!isValidPlacePrefix(prefix)) {
        setError(
          `Umístění „${n}“ musí mít 2znakový prefix z povolených znaků (0–9 a 17 písmen bez O, Q, I, L, Z, S, G, B, U).`
        );
        return;
      }
      if (seenPrefixes.has(prefix)) {
        setError(`Prefix „${prefix}“ je použit u více umístění. Zvolte unikátní prefix.`);
        return;
      }
      seenPrefixes.add(prefix);

      cleanedLocations.push({
        id: '',
        name: n,
        codePrefix: prefix,
        sortOrder: cleanedLocations.length,
      });
    }

    if (cleanedLocations.length === 0) {
      setError('Přidejte alespoň jedno umístění (např. vozidlo CAS, garáž nebo sklad).');
      return;
    }

    setSaving(true);
    try {
      await onComplete({
        userName: user.name,
        userEmail: user.email,
        stationSettings: {
          stationName: trimmedStation,
          stationCode: stationCode.trim(),
          stationAddress: stationAddress.trim(),
          warningDaysBeforeDue: parsedDays,
          onboardingCompleted: true,
          locations: cleanedLocations,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepodařilo se uložit nastavení jednotky.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-600 text-white">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold tracking-tight text-slate-900">PožárníEvidence</div>
              <div className="text-xs text-slate-500">
                Přihlášen(a): {user.name} ({user.email}) · Správce
              </div>
            </div>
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
          <div className="border-b border-slate-100 pb-5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-red-700">
              <Building2 className="h-4 w-4" />
              <span>Založení nové jednotky (JSDH)</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
              Nastavte svou jednotku od nuly
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Jste správcem této nové jednotky. Zadejte její název a výchozí umístění (vozidla, sklady, garáž). Poté budete moci přidávat vybavení a pozvat ostatní členy týmu.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="onboard-station-name"
                  className="block text-sm font-medium text-slate-700"
                >
                  Název jednotky (JSDH) *
                </label>
                <input
                  id="onboard-station-name"
                  type="text"
                  value={stationName}
                  onChange={(e) => setStationName(e.target.value)}
                  placeholder="např. JSDH Horní Lhota"
                  required
                  autoFocus
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="onboard-station-code"
                  className="block text-sm font-medium text-slate-700"
                >
                  Kategorie JPO / označení
                </label>
                <input
                  id="onboard-station-code"
                  type="text"
                  value={stationCode}
                  onChange={(e) => setStationCode(e.target.value)}
                  placeholder="např. JPO III"
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="onboard-station-address"
                  className="block text-sm font-medium text-slate-700"
                >
                  Adresa zbrojnice (volitelné)
                </label>
                <input
                  id="onboard-station-address"
                  type="text"
                  value={stationAddress}
                  onChange={(e) => setStationAddress(e.target.value)}
                  placeholder="např. Hasičská 42, Horní Lhota"
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="onboard-warning-days"
                  className="block text-sm font-medium text-slate-700"
                >
                  Upozornění předem (dny)
                </label>
                <input
                  id="onboard-warning-days"
                  type="number"
                  min={0}
                  max={60}
                  value={warningDaysInput}
                  onChange={(e) => setWarningDaysInput(e.target.value)}
                  required
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
              </div>
            </div>

            <hr className="border-slate-100" />

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <MapPin className="h-4 w-4 text-red-600" />
                  <span>Umístění v jednotce / vozidla *</span>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {locations.length} přidáno
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Přidejte vozidla a prostory jednotky. Každé umístění má unikátní 2znakový prefix, kterým začínají 6znakové kódy vybavení (0–9 a 17 písmen; podobné znaky O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V se opraví automaticky).
              </p>

              {prefixHint && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {prefixHint}
                </p>
              )}

              {/* Quick suggestion buttons */}
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_PLACES.map((place) => {
                  const alreadyAdded = locations.some(
                    (l) => l.name.trim().toLowerCase() === place.toLowerCase()
                  );
                  return (
                    <button
                      key={place}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => addPlace(place)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{place}</span>
                    </button>
                  );
                })}
              </div>

              {locations.length > 0 && (
                <div className="space-y-2 pt-1">
                  {locations.map((loc, idx) => {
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
                          onChange={(e) => handleUpdatePrefix(loc.id, e.target.value)}
                          maxLength={2}
                          placeholder="CA"
                          title="2znakový prefix kódu"
                          aria-label={`Prefix kódu pro umístění ${idx + 1}`}
                          className={`w-16 shrink-0 rounded-xl border px-2 py-2 text-center font-mono text-sm font-semibold tracking-widest uppercase focus:ring-2 focus:outline-none ${
                            isPrefixInvalid || isPrefixDuplicate
                              ? 'border-red-400 bg-red-50/50 text-red-700 focus:border-red-600 focus:ring-red-600/15'
                              : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-red-600 focus:bg-white focus:ring-red-600/15'
                          }`}
                        />
                        <input
                          type="text"
                          value={loc.name}
                          onChange={(e) =>
                            setLocations((prev) =>
                              prev.map((item) =>
                                item.id === loc.id ? { ...item, name: e.target.value } : item
                              )
                            )
                          }
                          aria-label={`Umístění ${idx + 1}`}
                          className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setLocations((prev) => prev.filter((item) => item.id !== loc.id))
                          }
                          aria-label={`Odebrat ${loc.name}`}
                          className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPlaceInput}
                  onChange={(e) => setNewPlaceInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddPlaceClick();
                    }
                  }}
                  placeholder="Vlastní umístění (např. CAS 30, Sklad výstroje)..."
                  className="block w-full rounded-xl border border-slate-300 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:bg-white focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddPlaceClick}
                  disabled={!newPlaceInput.trim()}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Přidat</span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end border-t border-slate-100 pt-5">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] whitespace-nowrap rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
              >
                {saving ? 'Zakládání jednotky...' : 'Dokončit nastavení a vstoupit'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default StationOnboarding;

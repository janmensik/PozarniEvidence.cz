import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { ArrowRight, Camera, Keyboard, Search, X } from 'lucide-react';
import { Equipment, EquipmentCategory, GlobalEquipmentModel } from '../types';
import {
  autoCorrectEquipmentId,
  diagnoseEquipmentId,
  formatCodeReplacements,
  getLegacyTypeLabel,
  getStatusLabel,
  getStatusTextClass,
  isValidEquipmentId,
  matchEquipmentSuggestions,
  parseScannedEquipmentId,
  sanitizeEquipmentId,
} from '../utils';

interface ScannerProps {
  inventory?: Equipment[];
  categoryMap?: Record<string, EquipmentCategory>;
  modelMap?: Record<string, GlobalEquipmentModel>;
  existingIds?: string[];
  onScan: (equipmentId: string) => void;
  onClose: () => void;
}

const Scanner: React.FC<ScannerProps> = ({
  inventory = [],
  categoryMap = {},
  modelMap = {},
  existingIds = [],
  onScan,
  onClose,
}) => {
  const [mode, setMode] = useState<'camera' | 'manual'>('camera');
  const [manualQuery, setManualQuery] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showAllOnEmpty, setShowAllOnEmpty] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const scannerRef = useRef<Html5QrcodeScanner | null>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const suggestionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const allKnownIds = useMemo(() => {
    if (inventory.length > 0) {
      return inventory.map((item) => item.id);
    }
    return existingIds;
  }, [inventory, existingIds]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (mode !== 'camera') return;
    setCameraError(null);

    let active = true;
    try {
      const scanner = new Html5QrcodeScanner(
        'fireguard-qr-reader',
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          rememberLastUsedCamera: true,
        },
        false
      );
      scannerRef.current = scanner;

      scanner.render(
        (decodedText) => {
          if (!active) return;
          const parsedId = parseScannedEquipmentId(decodedText);
          active = false;
          scanner
            .clear()
            .catch(() => {})
            .finally(() => {
              onScanRef.current(parsedId || decodedText.trim());
            });
        },
        () => {
          // Per-frame scan misses are expected; ignore noise.
        }
      );
    } catch {
      setCameraError(
        'Nepodařilo se spustit fotoaparát. Zkontrolujte oprávnění prohlížeče nebo zadejte kód ručně.'
      );
    }

    return () => {
      active = false;
      if (scannerRef.current) {
        const instance = scannerRef.current;
        scannerRef.current = null;
        instance.clear().catch(() => {});
      }
    };
  }, [mode]);

  const trimmedQuery = manualQuery.trim();
  const isCodeLikeInput = /^[A-Za-z0-9]{1,6}$/.test(trimmedQuery);
  const cleanedCode = isCodeLikeInput ? sanitizeEquipmentId(trimmedQuery) : '';
  const liveCorrection = isCodeLikeInput ? autoCorrectEquipmentId(cleanedCode) : null;
  const exactManualMatch =
    cleanedCode.length === 6 &&
    allKnownIds.some((id) => id.trim().toUpperCase() === cleanedCode);

  const suggestions = useMemo(() => {
    if (inventory.length === 0) return [];
    if (!trimmedQuery && !showAllOnEmpty) return [];
    return matchEquipmentSuggestions(trimmedQuery, inventory, categoryMap, modelMap, 10);
  }, [inventory, categoryMap, modelMap, trimmedQuery, showAllOnEmpty]);

  // Reset highlighted suggestion when query changes
  useEffect(() => {
    setActiveIndex(-1);
  }, [trimmedQuery]);

  useEffect(() => {
    if (activeIndex >= 0 && suggestionRefs.current[activeIndex]) {
      suggestionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const hasAutoCorrectedCodeMatch = useMemo(
    () => suggestions.some((s) => s.matchedByAutoCorrectedCode),
    [suggestions]
  );

  // Only show lookalike auto-correction notice when input actually looks like an item code
  // (prevents false-positive notices when typing Czech words like "hadice" or "přilba")
  const showLookalikeNotice =
    !manualError &&
    Boolean(liveCorrection?.wasCorrected) &&
    !exactManualMatch &&
    (hasAutoCorrectedCodeMatch || (cleanedCode.length === 6 && suggestions.length === 0));

  const showSuggestBox =
    inventory.length > 0 && (trimmedQuery.length > 0 || showAllOnEmpty);

  const handleSelectSuggestion = (item: Equipment) => {
    setManualError(null);
    onScan(item.id);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!trimmedQuery && !showAllOnEmpty && inventory.length > 0) {
        setShowAllOnEmpty(true);
        setActiveIndex(0);
        return;
      }
      if (suggestions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
      }
    } else if (e.key === 'ArrowUp') {
      if (suggestions.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // If the user highlighted a suggestion via keyboard, open it directly
    if (activeIndex >= 0 && suggestions[activeIndex]) {
      handleSelectSuggestion(suggestions[activeIndex].item);
      return;
    }

    if (!trimmedQuery) {
      setManualError('Zadejte 6znakový kód ze štítku, název nebo typ vybavení.');
      return;
    }

    // 1. If input is a 6-character code, run full code matching & GF(27) validation
    if (isCodeLikeInput && isValidEquipmentId(cleanedCode)) {
      const existsExact = allKnownIds.some((id) => id.trim().toUpperCase() === cleanedCode);
      if (existsExact) {
        setManualError(null);
        onScan(cleanedCode);
        return;
      }

      const corrected = autoCorrectEquipmentId(cleanedCode);
      const existsCorrected =
        corrected.wasCorrected &&
        allKnownIds.some((id) => id.trim().toUpperCase() === corrected.id);

      if (existsCorrected) {
        setManualError(null);
        onScan(cleanedCode);
        return;
      }

      // If it matched exactly 1 item by text (e.g., 6-letter word like "hadice"), open that item
      if (suggestions.length === 1) {
        handleSelectSuggestion(suggestions[0].item);
        return;
      }
      if (suggestions.length > 1) {
        setActiveIndex(0);
        setManualError('Vyberte konkrétní položku ze seznamu návrhů níže.');
        return;
      }

      const diag = diagnoseEquipmentId(corrected.id);
      if (diag.checkCharMismatch || !diag.validStructured) {
        setManualError(
          corrected.wasCorrected
            ? `Kód „${cleanedCode}“ (po opravě podobných znaků „${corrected.id}“) nebyl nalezen a neprošel kontrolním znakem — pravděpodobně jde o překlep. Zkontrolujte prosím štítek.`
            : `Kód „${cleanedCode}“ nebyl nalezen a neprošel kontrolním znakem — pravděpodobně jde o překlep. Zkontrolujte prosím štítek.`
        );
        return;
      }

      setManualError(null);
      onScan(cleanedCode);
      return;
    }

    // 2. Partial code / name / type search
    if (suggestions.length === 1) {
      handleSelectSuggestion(suggestions[0].item);
      return;
    }

    if (suggestions.length > 1) {
      setActiveIndex(0);
      setManualError('Nalezeno více položek — vyberte konkrétní vybavení ze seznamu níže.');
      return;
    }

    setManualError(
      'Nenalezena žádná položka odpovídající zadání. Zkuste jiný název, typ nebo přesný 6znakový kód.'
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanner-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 id="scanner-modal-title" className="text-base font-semibold text-slate-900">
              Identifikace vybavení
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Naskenujte QR štítek nebo vyhledejte kód, název či typ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít skener"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('camera')}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              mode === 'camera'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Fotoaparát</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              mode === 'manual'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span>Ruční zadání</span>
          </button>
        </div>

        {mode === 'camera' ? (
          <div className="mt-4">
            {cameraError ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={() => setMode('manual')}
                  className="mt-3 text-xs font-semibold text-red-700 underline"
                >
                  Přepnout na ruční zadání ID
                </button>
              </div>
            ) : (
              <>
                <div
                  id="fireguard-qr-reader"
                  className="min-h-[260px] w-full overflow-hidden rounded-xl bg-slate-50"
                />
                <p className="mt-3 text-center text-xs text-slate-500">
                  Namiřte fotoaparát na QR štítek na vybavení. Po načtení se ihned otevře kontrola.
                </p>
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleManualSubmit} className="mt-5 flex min-h-0 flex-col space-y-3.5">
            <div>
              <label htmlFor="manual-eq-id" className="block text-sm font-medium text-slate-700">
                Kód štítku, název nebo typ vybavení
              </label>
              <div className="relative mt-1.5">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="manual-eq-id"
                  type="text"
                  role="combobox"
                  aria-expanded={showSuggestBox}
                  aria-controls="manual-eq-suggestions"
                  aria-activedescendant={
                    activeIndex >= 0 && suggestions[activeIndex]
                      ? `manual-eq-option-${suggestions[activeIndex].item.id}`
                      : undefined
                  }
                  aria-autocomplete="list"
                  autoComplete="off"
                  autoFocus
                  value={manualQuery}
                  onChange={(e) => {
                    setManualQuery(e.target.value);
                    setManualError(null);
                    if (!e.target.value.trim()) {
                      setShowAllOnEmpty(false);
                    }
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder="např. CA7M4R, dýchací přístroj, hadice…"
                  className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-9 pl-10 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                />
                {manualQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualQuery('');
                      setManualError(null);
                      setShowAllOnEmpty(false);
                    }}
                    aria-label="Vymazat zadání"
                    className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {manualError && <p className="mt-1.5 text-xs text-red-600">{manualError}</p>}

              {showLookalikeNotice && liveCorrection && (
                <p className="mt-1.5 text-xs text-amber-700">
                  Podobné znaky budou při vyhledání automaticky opraveny:{' '}
                  <span className="font-mono font-semibold">
                    {formatCodeReplacements(liveCorrection.replacements)}
                  </span>{' '}
                  → <span className="font-mono font-semibold">{liveCorrection.id}</span>
                </p>
              )}

              {!manualError && !showLookalikeNotice && !showSuggestBox && (
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Pište část 6znakového kódu, název, typ/kategorii, model nebo umístění. Podobné znaky v kódu (O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V) se opravují automaticky.
                </p>
              )}
            </div>

            {/* Suggest box with ranked partial matches */}
            {showSuggestBox && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50 px-3 py-1.5 text-[11px] font-medium text-slate-500">
                  <span>
                    {suggestions.length > 0
                      ? `Návrhy z inventáře (${suggestions.length})`
                      : 'Žádná shoda v inventáři'}
                  </span>
                  {suggestions.length > 0 && (
                    <span className="hidden text-slate-400 sm:inline">↑↓ výběr · Enter otevřít</span>
                  )}
                </div>

                {suggestions.length > 0 ? (
                  <div
                    id="manual-eq-suggestions"
                    role="listbox"
                    className="max-h-60 divide-y divide-slate-100 overflow-y-auto bg-white"
                  >
                    {suggestions.map((entry, idx) => {
                      const { item } = entry;
                      const catName =
                        categoryMap[item.categoryId]?.name ?? getLegacyTypeLabel(item.type);
                      const modName = modelMap[item.modelId]?.name;
                      const isActive = idx === activeIndex;

                      return (
                        <button
                          key={item.id}
                          ref={(el) => {
                            suggestionRefs.current[idx] = el;
                          }}
                          id={`manual-eq-option-${item.id}`}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handleSelectSuggestion(item)}
                          className={`flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors ${
                            isActive ? 'bg-red-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                                {item.id}
                              </span>
                              {item.inventoryNumber && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  ev.č. {item.inventoryNumber}
                                </span>
                              )}
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={`text-[11px] font-semibold ${getStatusTextClass(item.status)}`}
                              >
                                {getStatusLabel(item.status)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                              {item.name}
                            </div>
                            <div className="truncate text-xs text-slate-500">
                              {catName}
                              {modName && modName !== item.name ? ` · ${modName}` : ''}
                              {item.location ? ` · ${item.location}` : ''}
                            </div>
                          </div>
                          <ArrowRight
                            className={`h-4 w-4 shrink-0 transition-colors ${
                              isActive ? 'text-red-600' : 'text-slate-300'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="bg-white px-3.5 py-4 text-center text-xs text-slate-500">
                    {isCodeLikeInput && cleanedCode.length === 6
                      ? `Položka s kódem „${cleanedCode}“ není v inventáři. Klikněte na „Vyhledat vybavení“ pro ověření nebo přidání nového štítku.`
                      : `Pro „${trimmedQuery}“ nebyla v inventáři nalezena žádná shoda.`}
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700"
            >
              <Search className="h-4 w-4" />
              <span>
                {activeIndex >= 0 && suggestions[activeIndex]
                  ? `Otevřít ${suggestions[activeIndex].item.id}`
                  : 'Vyhledat vybavení'}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default Scanner;

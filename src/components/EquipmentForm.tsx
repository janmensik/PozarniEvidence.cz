import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckSquare,
  Copy,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Unlock,
  UserCheck,
} from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import { COMMON_PERFORMER_ROLES } from '../data/performerRoles';
import {
  Equipment,
  EquipmentCategory,
  EquipmentFormData,
  GlobalEquipmentModel,
  PeriodicalCheckTask,
  StationLocation,
} from '../types';
import {
  autoCorrectEquipmentId,
  diagnoseEquipmentId,
  formatCodeReplacements,
  formatIntervalDays,
  formatTaskPrimaryInterval,
  generateEquipmentId,
  isStructuredEquipmentId,
  isValidEquipmentId,
  isValidPlacePrefix,
  sanitizeEquipmentId,
} from '../utils';

interface EquipmentFormProps {
  initialData?: Equipment;
  duplicateFrom?: Equipment;
  initialId?: string;
  existingIds: string[];
  categories: EquipmentCategory[];
  models: GlobalEquipmentModel[];
  stationLocations: StationLocation[];
  isAdmin: boolean;
  canManageLocations: boolean;
  canChangeCode: boolean;
  embedded?: boolean;
  onSubmit: (data: EquipmentFormData) => void;
  onCancel: () => void;
  onDelete?: (item: Equipment) => void;
  onDuplicate?: (item: Equipment) => void;
  onEditModelInCatalog?: (modelId: string) => void;
  onManageLocations?: () => void;
}

const INTERVAL_PRESETS = [
  { label: '7 dní', days: 7 },
  { label: '14 dní', days: 14 },
  { label: '30 dní', days: 30 },
  { label: '90 dní', days: 90 },
  { label: '180 dní', days: 180 },
  { label: '365 dní', days: 365 },
];

const NEW_MODEL_SENTINEL = '__CREATE_NEW_MODEL__';

const createEmptyCustomTask = (defaultInterval = 30): PeriodicalCheckTask => ({
  id: `custom-task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  title: '',
  intervalDays: defaultInterval,
  kind: 'check',
  afterEachUsage: false,
  performedByRole: '',
  instructions: '',
});

const EquipmentForm: React.FC<EquipmentFormProps> = ({
  initialData,
  duplicateFrom,
  initialId,
  existingIds,
  categories,
  models,
  stationLocations,
  isAdmin,
  canManageLocations,
  canChangeCode,
  embedded = false,
  onSubmit,
  onCancel,
  onDelete,
  onDuplicate,
  onEditModelInCatalog,
  onManageLocations,
}) => {
  const sourceItem = initialData ?? duplicateFrom;
  const defaultCategoryId = sourceItem?.categoryId || categories[0]?.id || '';
  const initialModelsForCat = models.filter((m) => m.categoryId === defaultCategoryId);
  const defaultModelId =
    sourceItem?.modelId ||
    initialModelsForCat[0]?.id ||
    (isAdmin ? NEW_MODEL_SENTINEL : '');

  const initialCat = categories.find((c) => c.id === defaultCategoryId);
  const initialMod = models.find((m) => m.id === defaultModelId);

  const resolvedInitialLocationId = (() => {
    if (
      sourceItem?.locationId &&
      stationLocations.some((loc) => loc.id === sourceItem.locationId)
    ) {
      return sourceItem.locationId;
    }
    if (sourceItem?.location) {
      const byName = stationLocations.find(
        (loc) => loc.name.trim().toLowerCase() === sourceItem.location.trim().toLowerCase()
      );
      if (byName) return byName.id;
      return '__LEGACY__';
    }
    if (initialId && initialId.length >= 2) {
      const prefixFromScan = initialId.slice(0, 2).toUpperCase();
      const byPrefix = stationLocations.find(
        (loc) => (loc.codePrefix || '').trim().toUpperCase() === prefixFromScan
      );
      if (byPrefix) return byPrefix.id;
    }
    return stationLocations[0]?.id || '';
  })();

  const initialLocationObj = stationLocations.find((loc) => loc.id === resolvedInitialLocationId);

  const [id, setId] = useState(() => {
    if (initialData?.id) return initialData.id;
    if (initialId && isStructuredEquipmentId(initialId)) {
      return initialId.trim().toUpperCase();
    }
    return generateEquipmentId(existingIds, initialLocationObj?.codePrefix);
  });
  const [idWasEditedManually, setIdWasEditedManually] = useState(
    Boolean(initialData || (initialId && isStructuredEquipmentId(initialId)))
  );
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [modelSelection, setModelSelection] = useState(defaultModelId);
  const [newModelName, setNewModelName] = useState('');
  const [newModelManufacturer, setNewModelManufacturer] = useState('');
  const [name, setName] = useState(sourceItem?.name || initialMod?.name || '');
  const [nameWasEditedManually, setNameWasEditedManually] = useState(Boolean(sourceItem));
  // Intentionally leave Evidenční číslo and Výrobní číslo empty when creating a copy
  const [inventoryNumber, setInventoryNumber] = useState(initialData?.inventoryNumber || '');
  const [serialNumber, setSerialNumber] = useState(initialData?.serialNumber || '');
  const [locationId, setLocationId] = useState(resolvedInitialLocationId);
  const legacyLocationName =
    resolvedInitialLocationId === '__LEGACY__' ? sourceItem?.location?.trim() || '' : '';
  const [frequencyInput, setFrequencyInput] = useState(
    String(
      sourceItem?.maintenanceFrequency ??
        initialMod?.checkIntervalDays ??
        initialCat?.defaultCheckIntervalDays ??
        30
    )
  );
  const [notes, setNotes] = useState(sourceItem?.notes || '');
  const [customChecks, setCustomChecks] = useState<PeriodicalCheckTask[] | null>(
    Array.isArray(sourceItem?.customChecks)
      ? sourceItem.customChecks.map((t) => ({ ...t }))
      : null
  );
  const [error, setError] = useState<string | null>(null);
  const [codeAutoCorrectHint, setCodeAutoCorrectHint] = useState<string | null>(null);
  const [isCodeUnlocked, setIsCodeUnlocked] = useState(false);
  const [showUnlockCodeConfirm, setShowUnlockCodeConfirm] = useState(false);
  const [pendingAutoGeneratePrefix, setPendingAutoGeneratePrefix] = useState<string | null>(null);
  const [pendingRenamePayload, setPendingRenamePayload] = useState<EquipmentFormData | null>(null);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === categoryId) || null,
    [categories, categoryId]
  );

  const categoryModels = useMemo(
    () =>
      models
        .filter((m) => m.categoryId === categoryId)
        .sort((a, b) => a.name.localeCompare(b.name, 'cs')),
    [models, categoryId]
  );

  const isCreatingNewModel = isAdmin && modelSelection === NEW_MODEL_SENTINEL;

  const selectedModel = useMemo(
    () => (isCreatingNewModel ? null : models.find((m) => m.id === modelSelection) || null),
    [isCreatingNewModel, models, modelSelection]
  );

  const globalTasks = selectedModel
    ? selectedModel.periodicalChecks
    : selectedCategory?.defaultTasks ?? [];

  const hasTimedTasks = (customChecks ?? globalTasks).some((task) => task.intervalDays > 0);

  const handleCategoryChange = (nextCategoryId: string) => {
    setCategoryId(nextCategoryId);
    setError(null);
    const nextCat = categories.find((c) => c.id === nextCategoryId);
    const nextModels = models
      .filter((m) => m.categoryId === nextCategoryId)
      .sort((a, b) => a.name.localeCompare(b.name, 'cs'));

    if (nextModels.length > 0) {
      const firstModel = nextModels[0];
      setModelSelection(firstModel.id);
      setFrequencyInput(String(firstModel.checkIntervalDays));
      if (!nameWasEditedManually) {
        setName(firstModel.name);
      }
    } else {
      setModelSelection(isAdmin ? NEW_MODEL_SENTINEL : '');
      setFrequencyInput(String(nextCat?.defaultCheckIntervalDays ?? 30));
      if (!nameWasEditedManually) {
        setName('');
      }
    }
  };

  const handleModelChange = (nextModelValue: string) => {
    setModelSelection(nextModelValue);
    setError(null);

    if (isAdmin && nextModelValue === NEW_MODEL_SENTINEL) {
      if (selectedCategory) {
        setFrequencyInput(String(selectedCategory.defaultCheckIntervalDays));
      }
      if (!nameWasEditedManually) {
        setName(newModelName);
      }
      return;
    }

    const chosen = models.find((m) => m.id === nextModelValue);
    if (chosen) {
      setFrequencyInput(String(chosen.checkIntervalDays));
      if (!nameWasEditedManually) {
        setName(chosen.name);
      }
    }
  };

  const handleNewModelNameChange = (val: string) => {
    setNewModelName(val);
    if (!nameWasEditedManually) {
      setName(val);
    }
  };

  const selectedLocationObj = useMemo(
    () => stationLocations.find((loc) => loc.id === locationId) || null,
    [stationLocations, locationId]
  );

  const selectedLocationPrefix = useMemo(() => {
    const p = (selectedLocationObj?.codePrefix || '').trim().toUpperCase();
    return isValidPlacePrefix(p) ? p : null;
  }, [selectedLocationObj]);

  const idDiagnostics = useMemo(() => diagnoseEquipmentId(id), [id]);
  const isKeepingExistingId = Boolean(initialData && id.trim().toUpperCase() === initialData.id.toUpperCase());
  const hasMovedPlaceOnEdit =
    Boolean(initialData) &&
    locationId !== resolvedInitialLocationId &&
    Boolean(selectedLocationPrefix);
  const showMovePlaceCodePrompt =
    hasMovedPlaceOnEdit &&
    Boolean(selectedLocationPrefix) &&
    id.slice(0, 2).toUpperCase() !== selectedLocationPrefix;

  const handleLocationChange = (nextLocationId: string) => {
    setLocationId(nextLocationId);
    setError(null);
    if (!initialData && !idWasEditedManually) {
      const nextLoc = stationLocations.find((loc) => loc.id === nextLocationId);
      setId(generateEquipmentId(existingIds, nextLoc?.codePrefix));
    }
  };

  const isExistingItem = Boolean(initialData);
  const isCodeLocked = isExistingItem && (!canChangeCode || !isCodeUnlocked);

  const handleGenerateId = () => {
    if (isCodeLocked) return;
    setId(generateEquipmentId(existingIds, selectedLocationObj?.codePrefix));
    setIdWasEditedManually(false);
    setCodeAutoCorrectHint(null);
    setError(null);
  };

  const handleConfirmUnlockCode = () => {
    setShowUnlockCodeConfirm(false);
    if (!canChangeCode) return;
    setIsCodeUnlocked(true);
    setCodeAutoCorrectHint(null);
    setError(null);
    if (pendingAutoGeneratePrefix) {
      const nextCode = generateEquipmentId(existingIds, pendingAutoGeneratePrefix);
      setId(nextCode);
      setIdWasEditedManually(true);
      setPendingAutoGeneratePrefix(null);
    }
  };

  const handleRelockOriginalCode = () => {
    if (!initialData) return;
    setId(initialData.id);
    setIdWasEditedManually(true);
    setIsCodeUnlocked(false);
    setPendingAutoGeneratePrefix(null);
    setCodeAutoCorrectHint(null);
    setError(null);
  };

  const handleEnableCustomChecks = () => {
    const base =
      globalTasks.length > 0
        ? // Keep the task IDs, which link each task to its recorded dates
          globalTasks.map((t) => ({ ...t }))
        : [createEmptyCustomTask(Number.parseInt(frequencyInput, 10) || 30)];
    setCustomChecks(base);
  };

  const handleResetCustomChecks = () => {
    setCustomChecks(null);
  };

  const handleAddCustomTask = () => {
    setCustomChecks((prev) => [
      ...(prev ?? []),
      createEmptyCustomTask(Number.parseInt(frequencyInput, 10) || 30),
    ]);
  };

  const handleUpdateCustomTask = (taskId: string, patch: Partial<PeriodicalCheckTask>) => {
    setCustomChecks((prev) =>
      prev ? prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) : prev
    );
  };

  const handleRemoveCustomTask = (taskId: string) => {
    setCustomChecks((prev) => (prev ? prev.filter((t) => t.id !== taskId) : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const normalizedId = sanitizeEquipmentId(id);
    const keepingOriginal = Boolean(
      initialData && normalizedId === initialData.id.trim().toUpperCase()
    );

    if (keepingOriginal) {
      if (!isValidEquipmentId(normalizedId)) {
        setError('ID vybavení musí mít přesně 6 znaků.');
        return;
      }
    } else {
      if (isExistingItem && !canChangeCode) {
        setError('Změnu kódu (QR štítku) existujícího vybavení může provést pouze Technik nebo Admin.');
        return;
      }
      const diag = diagnoseEquipmentId(normalizedId);
      if (!diag.validLegacyFormat) {
        setError('ID vybavení musí mít přesně 6 znaků.');
        return;
      }
      if (diag.excludedChars.length > 0) {
        setError(
          `Nový kód nesmí obsahovat zaměnitelná písmena (${diag.excludedChars.join(', ')}). Nahrazují se automaticky: O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V.`
        );
        return;
      }
      if (!diag.validStructured) {
        setError(
          diag.expectedCheckChar
            ? `Neplatný kontrolní znak na 6. pozici (očekáváno „${diag.expectedCheckChar}“). Opravte kód nebo vygenerujte nový.`
            : 'Neplatný 6znakový kód. Vygenerujte prosím kód pomocí tlačítka vedle pole.'
        );
        return;
      }
    }

    const isDuplicate =
      existingIds.some((existing) => existing.toUpperCase() === normalizedId) &&
      normalizedId !== initialData?.id;
    if (isDuplicate) {
      setError('Toto ID již v inventáři existuje. Zadejte nebo vygenerujte unikátní ID.');
      return;
    }

    if (!categoryId) {
      setError('Vyberte kategorii vybavení.');
      return;
    }

    const trimmedNewModelName = newModelName.trim();
    if (isCreatingNewModel && !trimmedNewModelName) {
      setError('Zadejte přesný název nového modelu (např. ECHO CS-281WES).');
      return;
    }

    if (!isCreatingNewModel && !modelSelection) {
      setError(
        'Vyberte model z globálního seznamu. Nové globální modely může přidávat pouze globální Admin.'
      );
      return;
    }

    const trimmedName = (name.trim() || trimmedNewModelName).trim();
    if (!trimmedName) {
      setError('Vyplňte název / označení kusu.');
      return;
    }

    const selectedLocationObj = stationLocations.find((loc) => loc.id === locationId);
    const resolvedLocationName =
      selectedLocationObj?.name.trim() ||
      (locationId === '__LEGACY__' ? legacyLocationName : '');
    if (!resolvedLocationName) {
      setError('Vyberte umístění vybavení.');
      return;
    }

    const parsedFrequency = Number.parseInt(frequencyInput, 10);
    if (!Number.isFinite(parsedFrequency) || parsedFrequency < 1 || parsedFrequency > 3650) {
      setError('Interval údržby musí být celé číslo mezi 1 a 3650 dny.');
      return;
    }

    const sanitizedCustomChecks: PeriodicalCheckTask[] | null =
      customChecks === null
        ? null
        : customChecks
            .map((t) => {
              const parsedDays = Number(t.intervalDays);
              const safeDays = Number.isFinite(parsedDays)
                ? Math.max(0, Math.min(3650, Math.round(parsedDays)))
                : 0;
              return {
                ...t,
                title: t.title.trim(),
                intervalDays: safeDays,
                afterEachUsage: Boolean(t.afterEachUsage),
                performedByRole: t.performedByRole?.trim() || undefined,
                instructions: t.instructions?.trim() || undefined,
              };
            })
            .filter((t) => t.title.length > 0);

    const payload: EquipmentFormData = {
      id: normalizedId,
      name: trimmedName,
      inventoryNumber: inventoryNumber.trim() || undefined,
      serialNumber: serialNumber.trim() || undefined,
      categoryId,
      modelId: isCreatingNewModel ? '' : modelSelection,
      newModelName: isCreatingNewModel ? trimmedNewModelName : undefined,
      newModelManufacturer: isCreatingNewModel ? newModelManufacturer.trim() || undefined : undefined,
      locationId: selectedLocationObj ? selectedLocationObj.id : null,
      location: resolvedLocationName,
      maintenanceFrequency: parsedFrequency,
      notes: notes.trim(),
      customChecks: sanitizedCustomChecks,
    };

    if (isExistingItem && !keepingOriginal) {
      setPendingRenamePayload(payload);
      return;
    }

    onSubmit(payload);
  };

  return (
    <div className={embedded ? '' : 'mx-auto max-w-3xl'}>
      {!embedded && (
        <button
          type="button"
          onClick={onCancel}
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Zpět do inventáře</span>
        </button>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="border-b border-slate-100 pb-5">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            {initialData
              ? 'Upravit vybavení'
              : duplicateFrom
                ? 'Přidat nové vybavení (kopie)'
                : 'Přidat nové vybavení'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {duplicateFrom && !initialData
              ? `Předvyplněno podle položky „${duplicateFrom.name}“ (${duplicateFrom.id}). Doplňte případně ev.č. a výrobní číslo — nový kus se uloží až po kliknutí na „Přidat do inventáře“.`
              : isAdmin
                ? 'Vyberte kategorii a přesný model z globálního katalogu, případně založte nový globální model.'
                : 'Vyberte kategorii a přesný model z globálního katalogu. Periodické kontroly můžete volitelně přizpůsobit přímo pro tento kus.'}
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
          {/* Section 1: Category & Global Model */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="eq-category" className="block text-sm font-medium text-slate-700">
                  Typ / kategorie vybavení
                </label>
                <select
                  id="eq-category"
                  value={categoryId}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} (výchozí {formatIntervalDays(cat.defaultCheckIntervalDays)})
                    </option>
                  ))}
                </select>
                {selectedCategory && (
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    Výchozí pro typ: kontrola každých{' '}
                    {formatIntervalDays(selectedCategory.defaultCheckIntervalDays)} ·{' '}
                    {selectedCategory.defaultTasks.length} kontrolních bodů
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="eq-model" className="block text-sm font-medium text-slate-700">
                  Přesný model (globální seznam)
                </label>
                <select
                  id="eq-model"
                  value={modelSelection}
                  onChange={(e) => handleModelChange(e.target.value)}
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                >
                  {categoryModels.length === 0 && !isAdmin && (
                    <option value="">V této kategorii zatím není žádný globální model</option>
                  )}
                  {categoryModels.map((mod) => (
                    <option key={mod.id} value={mod.id}>
                      {mod.name} ({formatIntervalDays(mod.checkIntervalDays)})
                    </option>
                  ))}
                  {isAdmin && (
                    <option value={NEW_MODEL_SENTINEL}>
                      + Vytvořit nový globální model v této kategorii...
                    </option>
                  )}
                </select>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                  {isAdmin ? (
                    !isCreatingNewModel ? (
                      <button
                        type="button"
                        onClick={() => handleModelChange(NEW_MODEL_SENTINEL)}
                        className="inline-flex items-center gap-1 font-medium text-red-600 hover:text-red-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Přidat nový globální model</span>
                      </button>
                    ) : (
                      <span className="text-slate-500">
                        Vytvoří se globální položka pod typem {selectedCategory?.name}
                      </span>
                    )
                  ) : (
                    <span className="text-slate-400">Globální katalog spravuje Admin</span>
                  )}

                  {selectedModel && isAdmin && onEditModelInCatalog && (
                    <button
                      type="button"
                      onClick={() => onEditModelInCatalog(selectedModel.id)}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Upravit model</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Inline New Global Model Creation (Admin only) */}
            {isAdmin && isCreatingNewModel && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Nový globální model v kategorii {selectedCategory?.name}
                  </h2>
                  <span className="text-xs text-slate-500">
                    Zdědí výchozí interval a kontroly kategorie
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="new-model-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Přesný název modelu *
                    </label>
                    <input
                      id="new-model-name"
                      type="text"
                      value={newModelName}
                      onChange={(e) => handleNewModelNameChange(e.target.value)}
                      placeholder="např. ECHO CS-281WES"
                      required
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-model-mfr"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Výrobce (volitelné)
                    </label>
                    <input
                      id="new-model-mfr"
                      type="text"
                      value={newModelManufacturer}
                      onChange={(e) => setNewModelManufacturer(e.target.value)}
                      placeholder="např. ECHO"
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Periodical Checks: Inherited Global OR Custom Per-Item Override */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <CheckSquare className="h-3.5 w-3.5 text-slate-500" />
                  <span>
                    {customChecks !== null
                      ? 'Vlastní periodické kontroly pro tento kus'
                      : selectedModel
                        ? `Globální kontroly pro ${selectedModel.name}`
                        : `Výchozí kontroly pro typ ${selectedCategory?.name ?? ''}`}
                  </span>
                </div>

                {customChecks === null ? (
                  <button
                    type="button"
                    onClick={handleEnableCustomChecks}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>Přizpůsobit kontroly pro tento kus</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddCustomTask}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Přidat úkon</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetCustomChecks}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Použít globální</span>
                    </button>
                  </div>
                )}
              </div>

              {customChecks === null ? (
                globalTasks.length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600">
                    {globalTasks.map((task) => {
                      const primaryInterval = formatTaskPrimaryInterval(task);
                      return (
                        <li key={task.id} className="space-y-0.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="truncate font-medium text-slate-700">
                              {task.title}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                              {task.kind === 'maintenance' ? 'Údržba' : 'Kontrola'}
                              {primaryInterval ? ` · ${primaryInterval}` : ''}
                              {task.afterEachUsage && (
                                <>
                                  {' '}
                                  ·{' '}
                                  <span className="font-sans font-semibold text-amber-700">
                                    Po použití
                                  </span>
                                </>
                              )}
                            </span>
                          </div>
                          {task.performedByRole && (
                            <div className="flex items-center gap-1 text-[11px] text-slate-400">
                              <UserCheck className="h-3 w-3 shrink-0" />
                              <span>Provádí: {task.performedByRole}</span>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-slate-400">
                    Tento model nemá v globálním katalogu zadané žádné kontrolní body. Kliknutím na „Přizpůsobit kontroly“ můžete zadat vlastní úkony jednotky.
                  </p>
                )
              ) : (
                <div className="mt-3 space-y-2.5">
                  <p className="text-xs text-slate-500">
                    Tyto úkony platí pouze pro tento konkrétní kus ve Vaší jednotce a neovlivní globální katalog.
                  </p>
                  {customChecks.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                      Žádné vlastní úkony. Přidejte úkon nebo se vraťte ke globálním kontrolám.
                    </div>
                  ) : (
                    customChecks.map((task, idx) => (
                      <div
                        key={task.id}
                        className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                          <input
                            type="text"
                            value={task.title}
                            onChange={(e) =>
                              handleUpdateCustomTask(task.id, { title: e.target.value })
                            }
                            placeholder={`Úkon #${idx + 1} (např. Kontrola baterie)`}
                            required
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 sm:col-span-6 focus:border-red-600 focus:outline-none"
                          />
                          <select
                            value={task.kind}
                            onChange={(e) =>
                              handleUpdateCustomTask(task.id, {
                                kind: e.target.value as 'check' | 'maintenance',
                              })
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 sm:col-span-3 focus:border-red-600 focus:outline-none"
                          >
                            <option value="check">Kontrola</option>
                            <option value="maintenance">Údržba</option>
                          </select>
                          <div className="flex items-center gap-1.5 sm:col-span-3">
                            <input
                              type="number"
                              min={0}
                              max={3650}
                              title="Perioda (dny), 0 = před/po použití"
                              value={task.intervalDays}
                              onChange={(e) => {
                                const parsed =
                                  e.target.value === '' ? 0 : Number.parseInt(e.target.value, 10);
                                handleUpdateCustomTask(task.id, {
                                  intervalDays: Number.isFinite(parsed) ? Math.max(0, parsed) : 0,
                                });
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-red-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomTask(task.id)}
                              aria-label="Odebrat vlastní úkon"
                              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                          <input
                            type="text"
                            list="custom-performer-roles"
                            value={task.performedByRole || ''}
                            onChange={(e) =>
                              handleUpdateCustomTask(task.id, { performedByRole: e.target.value })
                            }
                            placeholder="Kdo provádí (volitelné)"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400 sm:col-span-5 focus:border-red-600 focus:outline-none"
                          />
                          <input
                            type="text"
                            value={task.instructions || ''}
                            onChange={(e) =>
                              handleUpdateCustomTask(task.id, { instructions: e.target.value })
                            }
                            placeholder="Poznámka / postup (volitelné)"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 placeholder:text-slate-400 sm:col-span-5 focus:border-red-600 focus:outline-none"
                          />
                          <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 sm:col-span-2">
                            <input
                              type="checkbox"
                              checked={Boolean(task.afterEachUsage)}
                              onChange={(e) =>
                                handleUpdateCustomTask(task.id, {
                                  afterEachUsage: e.target.checked,
                                })
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 accent-red-600"
                            />
                            <span className="whitespace-nowrap">Po použití</span>
                          </label>
                        </div>
                      </div>
                    ))
                  )}
                  <datalist id="custom-performer-roles">
                    {COMMON_PERFORMER_ROLES.map((role) => (
                      <option key={role} value={role} />
                    ))}
                  </datalist>
                </div>
              )}
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Section 2: Station Instance Details */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label htmlFor="eq-id" className="block text-sm font-medium text-slate-700">
                  ID kusu / QR kód (6 znaků)
                </label>
                {isExistingItem && canChangeCode && !isCodeUnlocked && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingAutoGeneratePrefix(null);
                      setShowUnlockCodeConfirm(true);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 transition-colors hover:text-amber-900"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    <span>Změnit kód…</span>
                  </button>
                )}
                {isExistingItem && isCodeUnlocked && initialData && (
                  <button
                    type="button"
                    onClick={handleRelockOriginalCode}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Zamknout a vrátit ({initialData.id})</span>
                  </button>
                )}
              </div>

              {isCodeLocked ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <span
                    id="eq-id"
                    className="font-mono text-sm font-semibold tracking-widest text-slate-700 uppercase tabular-nums"
                  >
                    {id}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                    <Lock className="h-3.5 w-3.5" />
                    <span>Uzamčeno</span>
                  </span>
                </div>
              ) : (
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="eq-id"
                    type="text"
                    value={id}
                    onChange={(e) => {
                      const corrected = autoCorrectEquipmentId(e.target.value);
                      setId(corrected.id);
                      setIdWasEditedManually(true);
                      setCodeAutoCorrectHint(
                        corrected.wasCorrected
                          ? `Automaticky upraveno: ${formatCodeReplacements(corrected.replacements)}`
                          : null
                      );
                      setError(null);
                    }}
                    maxLength={6}
                    required
                    className={`block w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm font-semibold tracking-widest text-slate-900 uppercase focus:ring-2 focus:outline-none ${
                      isExistingItem
                        ? 'border-amber-400 bg-amber-50/30 focus:border-amber-600 focus:ring-amber-600/15'
                        : 'border-slate-300 bg-white focus:border-red-600 focus:ring-red-600/15'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={handleGenerateId}
                    title={
                      selectedLocationPrefix
                        ? `Vygenerovat nový kód s prefixem ${selectedLocationPrefix}`
                        : 'Vygenerovat nový kód'
                    }
                    aria-label="Vygenerovat nový kód"
                    className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>
              )}

              {isExistingItem && isCodeUnlocked && initialData && (
                <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-950">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    Pozor: měníte kód vytištěný na QR štítku. Původní nalepený QR štítek (
                    <span className="font-mono font-semibold">{initialData.id}</span>) přestane po
                    uložení fungovat — vytiskněte a nalepte nový.
                  </span>
                </div>
              )}

              <div className="mt-1.5 text-xs">
                {isCodeLocked ? (
                  <p className="text-slate-500">
                    {canChangeCode
                      ? 'Kód je uzamčen, protože je vytištěný na QR štítku vybavení. Pro změnu klikněte na „Změnit kód…“.'
                      : 'Kód a QR štítek jsou uzamčeny. Změnu kódu existující položky může provést pouze Technik nebo Admin.'}
                  </p>
                ) : isKeepingExistingId ? (
                  <p className="text-slate-500">
                    {idDiagnostics.validStructured
                      ? `Prefix ${id.slice(0, 2)} · kontrolní znak v pořádku.`
                      : 'Původní kód položky zůstává zachován.'}
                  </p>
                ) : idDiagnostics.excludedChars.length > 0 ? (
                  <p className="text-red-600">
                    Zakázaná zaměnitelná písmena: {idDiagnostics.excludedChars.join(', ')} (nahrazují se: O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V).
                  </p>
                ) : idDiagnostics.checkCharMismatch && idDiagnostics.expectedCheckChar ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-amber-700">
                    <span>
                      Poslední znak neodpovídá kontrolnímu znaku (očekáváno{' '}
                      <span className="font-mono font-semibold">
                        {idDiagnostics.expectedCheckChar}
                      </span>
                      ).
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setId(`${id.slice(0, 5)}${idDiagnostics.expectedCheckChar}`)
                      }
                      className="font-semibold text-red-700 underline hover:text-red-800"
                    >
                      Opravit znak
                    </button>
                  </div>
                ) : idDiagnostics.validStructured ? (
                  <p className="text-emerald-700">
                    {selectedLocationPrefix && id.startsWith(selectedLocationPrefix)
                      ? `Prefix ${selectedLocationPrefix} (${selectedLocationObj?.name}) · kontrolní znak OK`
                      : `Kód v pořádku · prefix ${id.slice(0, 2)} · kontrolní znak OK`}
                  </p>
                ) : (
                  <p className="text-slate-400">
                    Formát: 2 znaky místa + 3 náhodné + 1 kontrolní (0–9 a 17 písmen; O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V se opraví automaticky).
                  </p>
                )}
                {!isCodeLocked && codeAutoCorrectHint && (
                  <p className="mt-1 text-amber-700">{codeAutoCorrectHint}</p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="eq-name" className="block text-sm font-medium text-slate-700">
                Označení kusu v jednotce
              </label>
              <input
                id="eq-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameWasEditedManually(true);
                }}
                placeholder="např. ECHO CS-281WES #1"
                required
                className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="eq-inventory-number"
                className="block text-sm font-medium text-slate-700"
              >
                Evidenční číslo (ev.č.)
                <span className="ml-1.5 text-xs font-normal text-slate-400">volitelné</span>
              </label>
              <input
                id="eq-inventory-number"
                type="text"
                value={inventoryNumber}
                onChange={(e) => setInventoryNumber(e.target.value)}
                maxLength={100}
                placeholder="např. EV-2024-015"
                className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="eq-serial-number"
                className="block text-sm font-medium text-slate-700"
              >
                Výrobní číslo
                <span className="ml-1.5 text-xs font-normal text-slate-400">volitelné</span>
              </label>
              <input
                id="eq-serial-number"
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                maxLength={100}
                placeholder="např. SN 8492014"
                className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label htmlFor="eq-location" className="block text-sm font-medium text-slate-700">
                Umístění v jednotce / ve vozidle
              </label>
              {canManageLocations && onManageLocations && (
                <button
                  type="button"
                  onClick={onManageLocations}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 transition-colors hover:text-red-600"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Upravit seznam umístění</span>
                </button>
              )}
            </div>
            <select
              id="eq-location"
              value={locationId}
              onChange={(e) => handleLocationChange(e.target.value)}
              required
              className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            >
              {!locationId && (
                <option value="" disabled>
                  Vyberte umístění...
                </option>
              )}
              {stationLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.codePrefix ? `[${loc.codePrefix}] ` : ''}
                  {loc.name}
                </option>
              ))}
              {legacyLocationName && (
                <option value="__LEGACY__">{legacyLocationName} (původní)</option>
              )}
            </select>

            {showMovePlaceCodePrompt && selectedLocationObj && selectedLocationPrefix && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
                <p className="min-w-0 flex-1 leading-relaxed">
                  Přesouváte položku do{' '}
                  <span className="font-semibold">{selectedLocationObj.name}</span> (prefix{' '}
                  <span className="font-mono font-semibold">{selectedLocationPrefix}</span>).
                  Původní vytištěný kód <span className="font-mono font-semibold">{id}</span>{' '}
                  zůstává zachován
                  {canChangeCode
                    ? ', nebo jej můžete jako Technik/Admin změnit na nový kód a vytisknout nový QR štítek.'
                    : ' (změnu kódu a QR štítku může provést pouze Technik nebo Admin).'}
                </p>
                {canChangeCode && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!isCodeUnlocked) {
                        setPendingAutoGeneratePrefix(selectedLocationPrefix);
                        setShowUnlockCodeConfirm(true);
                      } else {
                        const nextCode = generateEquipmentId(existingIds, selectedLocationPrefix);
                        setId(nextCode);
                        setIdWasEditedManually(true);
                        setError(null);
                      }
                    }}
                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Změnit kód ({selectedLocationPrefix}…)</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="eq-freq" className="block text-sm font-medium text-slate-700">
              Interval pravidelné kontroly tohoto kusu (dny)
            </label>
            <input
              id="eq-freq"
              type="number"
              inputMode="numeric"
              min={1}
              max={3650}
              value={frequencyInput}
              onChange={(e) => setFrequencyInput(e.target.value)}
              required
              className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none sm:w-48"
            />
            {hasTimedTasks && (
              <p className="mt-1.5 text-xs text-slate-500">
                {initialData
                  ? 'Termíny tohoto kusu se řídí intervaly jednotlivých úkonů výše.'
                  : 'Úkony s tímto nebo kratším intervalem se začnou počítat ode dneška. U delších zůstane termín neznámý, dokud nezadáte datum posledního provedení.'}
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {INTERVAL_PRESETS.map((preset) => {
                const active = Number(frequencyInput) === preset.days;
                return (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => setFrequencyInput(String(preset.days))}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="eq-notes" className="block text-sm font-medium text-slate-700">
              Poznámky ke konkrétnímu kusu
            </label>
            <textarea
              id="eq-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Datum nákupu, příslušenství nebo specifické poznámky..."
              className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            />
          </div>

          <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            {initialData && (onDelete || onDuplicate) ? (
              <div className="flex flex-wrap items-center gap-2">
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(initialData)}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Vyřadit položku</span>
                  </button>
                )}
                {onDuplicate && (
                  <button
                    type="button"
                    onClick={() => onDuplicate(initialData)}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    <Copy className="h-4 w-4" />
                    <span>Vytvořit kopii</span>
                  </button>
                )}
              </div>
            ) : (
              <div />
            )}

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[42px] whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Zrušit
              </button>
              <button
                type="submit"
                className="min-h-[42px] whitespace-nowrap rounded-xl bg-red-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                {initialData ? 'Uložit změny' : 'Přidat do inventáře'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={showUnlockCodeConfirm && Boolean(initialData) && canChangeCode}
        title="Změnit kód a QR štítek položky?"
        description={
          initialData
            ? `Kód „${initialData.id}“ je vytištěný na QR štítku nalepeném přímo na vybavení. Pokud kód změníte, stávající nalepený QR štítek přestane fungovat a bude nutné vytisknout a nalepit nový štítek. Historie kontrol zůstane zachována pod novým kódem. Opravdu chcete odemknout změnu kódu?`
            : ''
        }
        confirmLabel="Odemknout změnu kódu"
        cancelLabel="Ponechat původní"
        destructive
        onConfirm={handleConfirmUnlockCode}
        onCancel={() => {
          setShowUnlockCodeConfirm(false);
          setPendingAutoGeneratePrefix(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingRenamePayload && initialData)}
        title={
          initialData && pendingRenamePayload
            ? `Potvrdit změnu kódu ${initialData.id} → ${pendingRenamePayload.id}?`
            : 'Potvrdit změnu kódu?'
        }
        description={
          initialData && pendingRenamePayload
            ? `Stávající nalepený QR štítek „${initialData.id}“ přestane po uložení fungovat. Po uložení ihned vytiskněte a nalepte nový QR štítek „${pendingRenamePayload.id}“ na vybavení. Celá historie kontrol bude převedena na nový kód.`
            : ''
        }
        confirmLabel="Potvrdit změnu kódu"
        cancelLabel="Zrušit"
        destructive
        onConfirm={() => {
          if (!pendingRenamePayload) return;
          const toSubmit = pendingRenamePayload;
          setPendingRenamePayload(null);
          onSubmit(toSubmit);
        }}
        onCancel={() => setPendingRenamePayload(null)}
      />
    </div>
  );
};

export default EquipmentForm;

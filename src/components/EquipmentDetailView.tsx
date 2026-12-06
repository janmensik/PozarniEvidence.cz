import React, { Suspense, useMemo } from 'react';
import { differenceInCalendarDays, isValid, parseISO } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  History,
  Info,
  LayoutList,
  OctagonAlert,
  Pencil,
  QrCode,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  CheckFormData,
  Equipment,
  EquipmentCategory,
  EquipmentFormData,
  GlobalEquipmentModel,
  MaintenanceLog,
  StationLocation,
} from '../types';
import {
  formatCzechDate,
  formatIntervalDays,
  formatTaskPrimaryInterval,
  getLegacyTypeLabel,
  getStatusLabel,
  getStatusTextClass,
} from '../utils';
import CheckForm from './CheckForm';
import EquipmentForm from './EquipmentForm';
import { lazyWithRetry } from '../lib/lazyWithRetry';

const MaintenanceHistory = lazyWithRetry(() => import('./MaintenanceHistory'));
const QRCodePanel = lazyWithRetry(() =>
  import('./QRCodeModal').then((m) => ({ default: m.QRCodePanel }))
);

export type EquipmentDetailTab = 'overview' | 'check' | 'history' | 'edit' | 'qr';

interface EquipmentDetailViewProps {
  equipment: Equipment;
  activeTab: EquipmentDetailTab;
  onTabChange: (tab: EquipmentDetailTab) => void;
  returnLabel: string;
  onBack: () => void;
  stationName?: string;
  categories: EquipmentCategory[];
  models: GlobalEquipmentModel[];
  categoryMap: Record<string, EquipmentCategory>;
  modelMap: Record<string, GlobalEquipmentModel>;
  equipmentMap: Record<string, Equipment>;
  existingIds: string[];
  stationLocations: StationLocation[];
  latestLog?: MaintenanceLog | null;
  historyRefreshNonce: number;
  defaultPerformer: string;
  isAdmin: boolean;
  canManageLocations: boolean;
  canEditEquipment: boolean;
  canChangeCode: boolean;
  onPerformCheck: (log: CheckFormData) => Promise<void> | void;
  onUpdateEquipment: (data: EquipmentFormData) => Promise<void> | void;
  onDeleteEquipment: (item: Equipment) => void;
  onDuplicateEquipment: (item: Equipment) => void;
  onEditModelInCatalog: (modelId: string) => void;
  onManageLocations?: () => void;
}

function formatDaysNoun(absDays: number): string {
  if (absDays === 1) return 'den';
  if (absDays >= 2 && absDays <= 4) return 'dny';
  return 'dní';
}

function getDaysCountdown(nextCheckDate: string | null): {
  primaryText: string;
  toneClass: string;
  diffDays: number | null;
} {
  if (!nextCheckDate) {
    return {
      primaryText: 'Nenastaveno',
      toneClass: 'text-slate-500',
      diffDays: null,
    };
  }
  const parsed = parseISO(nextCheckDate);
  if (!isValid(parsed)) {
    return {
      primaryText: 'Nenastaveno',
      toneClass: 'text-slate-500',
      diffDays: null,
    };
  }
  const diff = differenceInCalendarDays(parsed, new Date());
  if (diff < 0) {
    const abs = Math.abs(diff);
    return {
      primaryText: `${abs} ${formatDaysNoun(abs)} po termínu`,
      toneClass: 'text-red-600',
      diffDays: diff,
    };
  }
  if (diff === 0) {
    return {
      primaryText: 'Dnes',
      toneClass: 'text-amber-700',
      diffDays: 0,
    };
  }
  if (diff <= 3) {
    return {
      primaryText: `Za ${diff} ${formatDaysNoun(diff)}`,
      toneClass: 'text-amber-700',
      diffDays: diff,
    };
  }
  return {
    primaryText: `${diff} ${formatDaysNoun(diff)}`,
    toneClass: 'text-slate-900',
    diffDays: diff,
  };
}

function getMissingCheckState(equipment: Equipment): {
  isMissing: boolean;
  severity: 'danger' | 'warning' | 'ok';
  headline: string;
  detail: string;
  ctaLabel: string;
} {
  if (equipment.status === 'Overdue') {
    const countdown = getDaysCountdown(equipment.nextCheckDate);
    return {
      isMissing: true,
      severity: 'danger',
      headline: 'Chybí pravidelná kontrola (po termínu)',
      detail: equipment.nextCheckDate
        ? `Termín kontroly byl ${formatCzechDate(equipment.nextCheckDate)} (${countdown.primaryText}). Pro obnovení plné evidence zapište kontrolu.`
        : 'Položka je po termínu pravidelné kontroly.',
      ctaLabel: 'Provést kontrolu',
    };
  }
  if (equipment.status === 'Out of Service') {
    return {
      isMissing: true,
      severity: 'danger',
      headline: 'Vybavení je mimo provoz',
      detail:
        'Položka je vyřazena z výjezdu. Po odstranění závady zapište novou kontrolu pro návrat do provozu.',
      ctaLabel: 'Zapsat kontrolu',
    };
  }
  if (equipment.status === 'Needs Repair') {
    return {
      isMissing: true,
      severity: 'warning',
      headline: 'Vyžaduje opravu nebo servisní zásah',
      detail:
        'Při poslední kontrole byla zaznamenána závada. Po opravě potvrďte provozuschopnost novou kontrolou.',
      ctaLabel: 'Zapsat kontrolu',
    };
  }
  if (!equipment.lastCheckDate) {
    return {
      isMissing: true,
      severity: 'warning',
      headline: 'Chybí první vstupní kontrola',
      detail: equipment.nextCheckDate
        ? `U této položky zatím nebyla zapsána žádná kontrola. Plánovaný termín: ${formatCzechDate(equipment.nextCheckDate)}.`
        : 'U této položky zatím nebyla zapsána žádná kontrola.',
      ctaLabel: 'Zapsat první kontrolu',
    };
  }
  if (equipment.status === 'Needs Check') {
    const countdown = getDaysCountdown(equipment.nextCheckDate);
    return {
      isMissing: true,
      severity: 'warning',
      headline: 'Blíží se termín pravidelné kontroly',
      detail: equipment.nextCheckDate
        ? `Příští kontrola je naplánována na ${formatCzechDate(equipment.nextCheckDate)} (${countdown.primaryText}).`
        : 'Je potřeba provést plánovanou kontrolu.',
      ctaLabel: 'Provést kontrolu',
    };
  }
  return {
    isMissing: false,
    severity: 'ok',
    headline: 'Žádná chybějící kontrola',
    detail: equipment.nextCheckDate
      ? `Všechny předepsané kontroly jsou v termínu do ${formatCzechDate(equipment.nextCheckDate)}.`
      : 'Vybavení je v pořádku.',
    ctaLabel: 'Provést kontrolu',
  };
}

const EquipmentDetailView: React.FC<EquipmentDetailViewProps> = ({
  equipment,
  activeTab,
  onTabChange,
  returnLabel,
  onBack,
  stationName,
  categories,
  models,
  categoryMap,
  modelMap,
  equipmentMap,
  existingIds,
  stationLocations,
  latestLog,
  historyRefreshNonce,
  defaultPerformer,
  isAdmin,
  canManageLocations,
  canEditEquipment,
  canChangeCode,
  onPerformCheck,
  onUpdateEquipment,
  onDeleteEquipment,
  onDuplicateEquipment,
  onEditModelInCatalog,
  onManageLocations,
}) => {
  const category = categoryMap[equipment.categoryId];
  const model = modelMap[equipment.modelId];
  const categoryName = category?.name ?? getLegacyTypeLabel(equipment.type);

  const tasks = useMemo(
    () =>
      Array.isArray(equipment.customChecks)
        ? equipment.customChecks
        : model?.periodicalChecks ?? category?.defaultTasks ?? [],
    [equipment.customChecks, model, category]
  );

  const hasCustomChecks = Array.isArray(equipment.customChecks);
  const maintenanceNotes = model?.maintenanceNotes || category?.defaultMaintenanceNotes;
  const countdown = getDaysCountdown(equipment.nextCheckDate);
  const missingCheck = getMissingCheckState(equipment);

  const effectiveTab: EquipmentDetailTab =
    activeTab === 'edit' && !canEditEquipment ? 'overview' : activeTab;

  const tabs: Array<{
    id: EquipmentDetailTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: 'Přehled', icon: LayoutList },
    { id: 'check', label: 'Provést kontrolu', icon: ClipboardCheck },
    { id: 'history', label: 'Historie kontrol', icon: History },
    ...(canEditEquipment ? [{ id: 'edit' as const, label: 'Upravit', icon: Pencil }] : []),
    { id: 'qr', label: 'QR štítek', icon: QrCode },
  ];

  const StatusIcon =
    equipment.status === 'Good'
      ? CheckCircle2
      : equipment.status === 'Out of Service'
        ? OctagonAlert
        : equipment.status === 'Needs Repair'
          ? Wrench
          : AlertTriangle;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Back navigation */}
      <div className="no-print flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{returnLabel}</span>
        </button>
      </div>

      {/* Item Header + Primary Action + Segmented Tab Bar */}
      <div className="no-print space-y-4">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {equipment.id}
              </span>
              {equipment.inventoryNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">
                    ev.č. {equipment.inventoryNumber}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{categoryName}</span>
              {equipment.location && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{equipment.location}</span>
                </>
              )}
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-balance text-slate-900">
              {equipment.name}
            </h1>
          </div>

          {effectiveTab !== 'check' && (
            <button
              type="button"
              onClick={() => onTabChange('check')}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 self-start whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 sm:self-auto"
            >
              <ClipboardCheck className="h-4 w-4" />
              <span>Provést kontrolu</span>
            </button>
          )}
        </div>

        {/* Interactive Tab Bar */}
        <div
          role="tablist"
          aria-label="Sekce položky vybavení"
          className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? 'text-red-600' : 'text-slate-400'}`}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: QUICK OVERVIEW */}
      {effectiveTab === 'overview' && (
        <div role="tabpanel" aria-label="Přehled položky" className="space-y-5">
          {/* Missing / Overdue / Attention Banner */}
          {missingCheck.isMissing && (
            <div
              role="alert"
              className={`flex flex-col justify-between gap-3 rounded-2xl border px-5 py-4 sm:flex-row sm:items-center ${
                missingCheck.severity === 'danger'
                  ? 'border-red-200 bg-red-50/75 text-red-950'
                  : 'border-amber-200 bg-amber-50/75 text-amber-950'
              }`}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className={`mt-0.5 h-5 w-5 shrink-0 ${
                    missingCheck.severity === 'danger' ? 'text-red-600' : 'text-amber-600'
                  }`}
                />
                <div>
                  <div className="text-sm font-semibold">{missingCheck.headline}</div>
                  <p className="mt-0.5 text-xs leading-relaxed opacity-90">
                    {missingCheck.detail}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onTabChange('check')}
                className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 sm:self-auto"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                <span>{missingCheck.ctaLabel}</span>
              </button>
            </div>
          )}

          {/* 3-Column Operational Status Strip */}
          <section
            aria-label="Klíčový stav položky"
            className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0"
          >
            {/* Status of item */}
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Stav položky</div>
              <div
                className={`mt-2 flex items-center gap-2 text-lg font-bold tracking-tight ${getStatusTextClass(equipment.status)}`}
              >
                <StatusIcon className="h-5 w-5 shrink-0" />
                <span>{getStatusLabel(equipment.status)}</span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                Poslední kontrola:{' '}
                {equipment.lastCheckDate
                  ? formatCzechDate(equipment.lastCheckDate)
                  : 'Zatím neproběhla'}
              </div>
            </div>

            {/* Days left till next check */}
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Do příští kontroly</div>
              <div
                className={`mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums ${countdown.toneClass}`}
              >
                {countdown.primaryText}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                Termín: {formatCzechDate(equipment.nextCheckDate)} · Interval{' '}
                {formatIntervalDays(equipment.maintenanceFrequency)}
              </div>
            </div>

            {/* Missing check status */}
            <div className="p-5">
              <div className="text-xs font-medium text-slate-500">Pravidelné kontroly</div>
              <div
                className={`mt-2 text-base font-bold tracking-tight ${
                  missingCheck.severity === 'danger'
                    ? 'text-red-600'
                    : missingCheck.severity === 'warning'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {missingCheck.isMissing
                  ? equipment.status === 'Overdue'
                    ? 'Chybí kontrola'
                    : !equipment.lastCheckDate
                      ? 'Chybí 1. kontrola'
                      : 'Vyžaduje pozornost'
                  : 'Vše v termínu'}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
                {tasks.length}{' '}
                {tasks.length === 1
                  ? 'předepsaný úkon'
                  : tasks.length >= 2 && tasks.length <= 4
                    ? 'předepsané úkony'
                    : 'předepsaných úkonů'}
                {hasCustomChecks ? ' (vlastní nastavení)' : ''}
              </div>
            </div>
          </section>

          {/* Basic Identification & Details (Flat single-elevation surface with hairline dividers) */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 className="text-base font-semibold text-slate-900">Základní identifikace</h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onTabChange('qr')}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-slate-600 hover:text-slate-900"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>QR štítek</span>
                </button>
                {canEditEquipment && (
                  <button
                    type="button"
                    onClick={() => onTabChange('edit')}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Upravit</span>
                  </button>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-1 gap-x-8 gap-y-4 px-6 py-5 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs font-medium text-slate-500">Název vybavení</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{equipment.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Kód štítku (ID)</dt>
                <dd className="mt-1 font-mono text-sm font-semibold tracking-wider text-slate-900 tabular-nums">
                  {equipment.id}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Evidenční číslo (ev.č.)</dt>
                <dd className="mt-1 font-mono text-sm text-slate-900 tabular-nums">
                  {equipment.inventoryNumber || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Umístění</dt>
                <dd className="mt-1 text-sm font-medium text-slate-900">
                  {equipment.location || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Typ / kategorie</dt>
                <dd className="mt-1 text-sm text-slate-900">{categoryName}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Model / výrobce</dt>
                <dd className="mt-1 text-sm text-slate-900">
                  {model
                    ? model.manufacturer
                      ? `${model.name} · ${model.manufacturer}`
                      : model.name
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Výrobní číslo</dt>
                <dd className="mt-1 font-mono text-sm text-slate-900 tabular-nums">
                  {equipment.serialNumber || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Interval kontrol</dt>
                <dd className="mt-1 text-sm text-slate-900 tabular-nums">
                  {formatIntervalDays(equipment.maintenanceFrequency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Evidováno od</dt>
                <dd className="mt-1 text-sm text-slate-900 tabular-nums">
                  {formatCzechDate(equipment.createdAt)}
                </dd>
              </div>
            </dl>

            {/* Notes */}
            {(equipment.notes?.trim() || maintenanceNotes) && (
              <div className="space-y-2.5 border-t border-slate-100 px-6 py-4">
                {equipment.notes?.trim() && (
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-700">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <span className="font-semibold text-slate-900">Poznámka ke kusu: </span>
                      {equipment.notes}
                    </div>
                  </div>
                )}
                {maintenanceNotes && (
                  <div className="flex items-start gap-2.5 text-xs leading-relaxed text-slate-600">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <span className="font-semibold text-slate-800">Pokyny pro model: </span>
                      {maintenanceNotes}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Prescribed checks overview */}
            {tasks.length > 0 && (
              <div className="border-t border-slate-100 px-6 py-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-slate-400" />
                    <h3 className="text-sm font-semibold text-slate-900">
                      Předepsané kontroly a údržba ({tasks.length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onTabChange('check')}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700"
                  >
                    <span>Zapsat kontrolu</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <ul className="mt-3 divide-y divide-slate-100">
                  {tasks.map((task) => {
                    const primaryInterval = formatTaskPrimaryInterval(task);
                    return (
                      <li key={task.id} className="py-2.5 first:pt-1 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-sm font-medium text-slate-800">{task.title}</span>
                          <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                            {task.kind === 'maintenance' ? 'Údržba' : 'Kontrola'}
                            {primaryInterval ? ` · ${primaryInterval}` : ''}
                            {task.afterEachUsage ? ' · Po použití' : ''}
                          </span>
                        </div>
                        {task.performedByRole && (
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                            <UserCheck className="h-3 w-3 shrink-0 text-slate-400" />
                            <span>{task.performedByRole}</span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Latest inspection preview */}
            <div className="flex flex-col justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-6 py-4 sm:flex-row sm:items-center">
              <div className="min-w-0 text-xs text-slate-600">
                {latestLog ? (
                  <>
                    <span className="font-semibold text-slate-800">Poslední zápis:</span>{' '}
                    <span className="tabular-nums">
                      {formatCzechDate(latestLog.checkDate, 'd. M. yyyy')}
                    </span>{' '}
                    · {latestLog.performedBy} ·{' '}
                    <span className={`font-semibold ${getStatusTextClass(latestLog.statusAfter)}`}>
                      {getStatusLabel(latestLog.statusAfter)}
                    </span>
                    {latestLog.notes ? ` — ${latestLog.notes}` : ''}
                  </>
                ) : (
                  <span>Pro tuto položku zatím nebyla zaznamenána žádná kontrola.</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onTabChange('history')}
                className="inline-flex shrink-0 items-center gap-1 self-start whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700 sm:self-auto"
              >
                <span>Historie kontrol</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: PERFORM & MARK CHECK */}
      {effectiveTab === 'check' && (
        <div role="tabpanel" aria-label="Provést kontrolu">
          <CheckForm
            key={`check-${equipment.id}-${historyRefreshNonce}`}
            equipment={equipment}
            category={category}
            model={model}
            defaultPerformer={defaultPerformer}
            embedded
            onSubmit={onPerformCheck}
            onCancel={() => onTabChange('overview')}
          />
        </div>
      )}

      {/* TAB 3: CHECK HISTORY */}
      {effectiveTab === 'history' && (
        <div role="tabpanel" aria-label="Historie kontrol">
          <Suspense
            fallback={
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-500">
                Načítání historie kontrol…
              </div>
            }
          >
            <MaintenanceHistory
              key={`history-${equipment.id}-${historyRefreshNonce}`}
              equipmentMap={equipmentMap}
              categoryMap={categoryMap}
              modelMap={modelMap}
              equipment={equipment}
              embedded
              onSelectEquipmentCheck={() => onTabChange('check')}
            />
          </Suspense>
        </div>
      )}

      {/* TAB 4: EDIT ITEM */}
      {effectiveTab === 'edit' && canEditEquipment && (
        <div role="tabpanel" aria-label="Upravit položku">
          <EquipmentForm
            key={`edit-${equipment.id}`}
            initialData={equipment}
            existingIds={existingIds}
            categories={categories}
            models={models}
            stationLocations={stationLocations}
            isAdmin={isAdmin}
            canManageLocations={canManageLocations}
            canChangeCode={canChangeCode}
            embedded
            onSubmit={onUpdateEquipment}
            onCancel={() => onTabChange('overview')}
            onDelete={onDeleteEquipment}
            onDuplicate={onDuplicateEquipment}
            onEditModelInCatalog={onEditModelInCatalog}
            onManageLocations={onManageLocations}
          />
        </div>
      )}

      {/* TAB 5: QR CODE */}
      {effectiveTab === 'qr' && (
        <div role="tabpanel" aria-label="QR štítek">
          <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6">
            <div className="no-print mb-4 border-b border-slate-100 pb-4">
              <h2 className="text-base font-semibold text-slate-900">QR štítek položky</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Naskenování štítku otevře přímo tuto kartu vybavení pro rychlou kontrolu.
              </p>
            </div>
            <Suspense
              fallback={
                <div className="py-12 text-center text-sm text-slate-500">
                  Načítání QR štítku…
                </div>
              }
            >
              <QRCodePanel
                equipment={equipment}
                categoryName={categoryName}
                modelName={model?.name}
                stationName={stationName}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
};

export default EquipmentDetailView;

import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  ArrowLeft,
  CheckCircle2,
  History,
  Info,
  OctagonAlert,
  Pencil,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  CheckFormData,
  CheckOutcome,
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
} from '../types';
import {
  formatCzechDate,
  formatTaskPrimaryInterval,
  getStatusLabel,
  getStatusTextClass,
  getTaskDueClass,
  getTaskDueLabel,
} from '../utils';
import { getTaskDueDate, getTaskSchedule, type ScheduledTask } from '../taskSchedule';

interface CheckFormProps {
  equipment: Equipment;
  category?: EquipmentCategory;
  model?: GlobalEquipmentModel;
  warningDaysBeforeDue: number;
  defaultPerformer?: string;
  embedded?: boolean;
  onSubmit: (log: CheckFormData) => void;
  onCancel: () => void;
  onOpenHistory?: () => void;
  onEdit?: () => void;
}

const OUTCOME_OPTIONS: {
  value: CheckOutcome;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
}[] = [
  {
    value: 'Good',
    label: 'V pořádku',
    description: 'Plně funkční a připraveno k zásahu',
    icon: CheckCircle2,
    activeClass: 'border-emerald-600 bg-emerald-50/70 text-emerald-900',
  },
  {
    value: 'Needs Repair',
    label: 'Vyžaduje opravu',
    description: 'Zjištěna závada vyžadující servis',
    icon: Wrench,
    activeClass: 'border-amber-600 bg-amber-50/70 text-amber-900',
  },
  {
    value: 'Out of Service',
    label: 'Mimo provoz',
    description: 'Vyřazeno z výjezdu do vyřešení',
    icon: OctagonAlert,
    activeClass: 'border-red-600 bg-red-50/70 text-red-900',
  },
];

const CheckForm: React.FC<CheckFormProps> = ({
  equipment,
  category,
  model,
  warningDaysBeforeDue,
  defaultPerformer = '',
  embedded = false,
  onSubmit,
  onCancel,
  onOpenHistory,
  onEdit,
}) => {
  const schedule = useMemo(
    () =>
      getTaskSchedule(
        equipment,
        model?.periodicalChecks ?? category?.defaultTasks,
        warningDaysBeforeDue
      ),
    [equipment, model, category, warningDaysBeforeDue]
  );
  const { dueNow, later } = useMemo(() => {
    // A counted task that was never done belongs to the first check of a new item
    const isDueNow = (entry: ScheduledTask) =>
      entry.state === 'overdue' ||
      entry.state === 'due' ||
      (entry.state === 'ok' && !entry.lastDoneAt);
    const byDueDate = (a: ScheduledTask, b: ScheduledTask) =>
      (a.nextDueAt ?? '').localeCompare(b.nextDueAt ?? '');
    return {
      dueNow: schedule.filter(isDueNow).sort(byDueDate),
      later: schedule.filter((entry) => !isDueNow(entry)),
    };
  }, [schedule]);

  const todayInputValue = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);

  const [checkDateInput, setCheckDateInput] = useState(todayInputValue);
  const [performedBy, setPerformedBy] = useState(defaultPerformer);
  const [notes, setNotes] = useState('');
  const [statusAfter, setStatusAfter] = useState<CheckOutcome>('Good');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [taskError, setTaskError] = useState(false);

  const effectiveCheckDate = useMemo(() => {
    if (!checkDateInput || checkDateInput === todayInputValue) {
      return new Date();
    }
    const [year, month, day] = checkDateInput.split('-').map(Number);
    if (!year || !month || !day) return new Date();
    const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [checkDateInput, todayInputValue]);

  const maintenanceNotes = model?.maintenanceNotes || category?.defaultMaintenanceNotes;

  const toggleTask = (id: string) => {
    setTaskError(false);
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const allDueChecked = dueNow.every(({ task }) => checkedIds.includes(task.id));
  const toggleAllDue = () => {
    setTaskError(false);
    const dueIds = dueNow.map(({ task }) => task.id);
    setCheckedIds((prev) => {
      const others = prev.filter((id) => !dueIds.includes(id));
      return allDueChecked ? others : [...others, ...dueIds];
    });
  };

  const renderTasks = (entries: ScheduledTask[]) => (
    <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
      {entries.map((entry) => {
        const { task } = entry;
        const checked = checkedIds.includes(task.id);
        const primaryInterval = formatTaskPrimaryInterval(task);
        const checkIso = effectiveCheckDate.toISOString();
        const newDueAt = getTaskDueDate(task, {
          lastDoneAt: entry.lastDoneAt && entry.lastDoneAt > checkIso ? entry.lastDoneAt : checkIso,
          startsAt: null,
        });
        return (
          <label
            key={task.id}
            className="flex cursor-pointer items-start gap-3 bg-white px-4 py-3 transition-colors hover:bg-slate-50"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggleTask(task.id)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-red-600"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span
                  className={`text-sm ${checked ? 'font-medium text-slate-900' : 'text-slate-700'}`}
                >
                  {task.title}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                  {task.kind === 'maintenance' ? 'Údržba' : 'Kontrola'}
                  {primaryInterval ? ` · ${primaryInterval}` : ''}
                  {task.afterEachUsage && (
                    <>
                      {' '}
                      ·{' '}
                      <span className="font-sans font-semibold text-amber-700">Po použití</span>
                    </>
                  )}
                </span>
              </div>
              {entry.state !== 'usage' && (
                <p className="mt-0.5 text-xs font-medium tabular-nums">
                  {checked ? (
                    <span className="text-emerald-700">Nový termín {formatCzechDate(newDueAt)}</span>
                  ) : (
                    <span className={getTaskDueClass(entry.state)}>
                      {getTaskDueLabel(entry)}
                      {entry.nextDueAt ? ` (${formatCzechDate(entry.nextDueAt)})` : ''}
                    </span>
                  )}
                </p>
              )}
              {task.performedByRole && (
                <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>Kdo provádí: {task.performedByRole}</span>
                </div>
              )}
              {task.instructions && (
                <p className="mt-0.5 text-xs text-slate-500">{task.instructions}</p>
              )}
            </div>
          </label>
        );
      })}
    </div>
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPerformer = performedBy.trim();
    if (!trimmedPerformer || !checkDateInput) return;
    if (statusAfter === 'Good' && checkedIds.length === 0) {
      setTaskError(true);
      return;
    }

    const finalDate =
      checkDateInput === format(new Date(), 'yyyy-MM-dd') ? new Date() : effectiveCheckDate;

    onSubmit({
      checkDate: finalDate.toISOString(),
      performedBy: trimmedPerformer,
      notes: notes.trim(),
      statusAfter,
      completedTaskIds: checkedIds,
    });
  };

  return (
    <div className={embedded ? '' : 'mx-auto max-w-2xl'}>
      {!embedded && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Zpět</span>
          </button>

          <div className="flex items-center gap-2">
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <History className="h-3.5 w-3.5" />
                <span>Historie kontrol</span>
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Upravit položku</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7">
        {!embedded ? (
          <div className="border-b border-slate-100 pb-5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {equipment.id}
              </span>
              {equipment.inventoryNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">ev.č. {equipment.inventoryNumber}</span>
                </>
              )}
              {equipment.serialNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600">Výr. č.: {equipment.serialNumber}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{category?.name ?? 'Ostatní'}</span>
              {model && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-700">{model.name}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{equipment.location}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${getStatusTextClass(equipment.status)}`}>
                Aktuálně: {getStatusLabel(equipment.status)}
              </span>
            </div>
            <h1 className="mt-1.5 text-xl font-bold tracking-tight text-slate-900">
              Detail a kontrola — {equipment.name}
            </h1>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Poslední kontrola: {formatCzechDate(equipment.lastCheckDate)}
            </p>
          </div>
        ) : (
          <div className="border-b border-slate-100 pb-4">
            <h2 className="text-base font-semibold text-slate-900">Zapsat novou kontrolu</h2>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Poslední kontrola: {formatCzechDate(equipment.lastCheckDate)}
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          {/* Item-specific & model maintenance notes */}
          {(equipment.notes?.trim() || maintenanceNotes) && (
            <div className="space-y-2.5">
              {equipment.notes?.trim() && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/60 px-4 py-3 text-xs leading-relaxed text-amber-950">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <span className="font-semibold">Poznámka ke kusu: </span>
                    {equipment.notes}
                  </div>
                </div>
              )}
              {maintenanceNotes && (
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs leading-relaxed text-slate-600">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <span className="font-semibold text-slate-800">Pokyny pro model: </span>
                    {maintenanceNotes}
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Provedené úkony ({checkedIds.length}/{schedule.length})
              {Array.isArray(equipment.customChecks) && (
                <span className="ml-2 text-xs font-medium text-amber-700">
                  · vlastní kontroly kusu
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500">
              Označte jen to, co jste opravdu provedli. Nový termín dostanou jen označené úkony.
            </p>

            {dueNow.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-700">K provedení</h3>
                  <button
                    type="button"
                    onClick={toggleAllDue}
                    className="text-xs font-medium text-red-600 hover:text-red-700"
                  >
                    {allDueChecked ? 'Zrušit označení' : 'Označit vše k provedení'}
                  </button>
                </div>
                {renderTasks(dueNow)}
              </div>
            )}

            {later.length > 0 && (
              <details className="group mt-3" open={dueNow.length === 0}>
                <summary className="cursor-pointer text-xs font-semibold text-slate-700 hover:text-slate-900">
                  Další úkony ({later.length})
                </summary>
                <div className="mt-1.5">{renderTasks(later)}</div>
              </details>
            )}

            {taskError && (
              <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                Pro výsledek „V pořádku“ označte alespoň jeden provedený úkon.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="check-date" className="block text-sm font-medium text-slate-700">
                Datum kontroly
              </label>
              <input
                id="check-date"
                type="date"
                value={checkDateInput}
                onChange={(e) => setCheckDateInput(e.target.value)}
                required
                className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="check-performer" className="block text-sm font-medium text-slate-700">
                Kontrolu provedl
              </label>
              <input
                id="check-performer"
                type="text"
                value={performedBy}
                onChange={(e) => setPerformedBy(e.target.value)}
                placeholder="Jméno a příjmení hasiče"
                required
                className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
              />
            </div>
          </div>

          <fieldset>
            <legend className="block text-sm font-medium text-slate-700">Výsledek kontroly</legend>
            <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {OUTCOME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = statusAfter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setStatusAfter(option.value)}
                    aria-pressed={isSelected}
                    className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
                      isSelected
                        ? option.activeClass
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="mt-2 text-sm font-semibold">{option.label}</span>
                    <span className="mt-0.5 text-xs opacity-80">{option.description}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div>
            <label htmlFor="check-notes" className="block text-sm font-medium text-slate-700">
              Poznámky ke kontrole
              {statusAfter !== 'Good' && (
                <span className="ml-1 text-xs font-normal text-slate-500">
                  (doporučeno popsat závadu)
                </span>
              )}
            </label>
            <textarea
              id="check-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Naměřené hodnoty, stav baterie/tlaku, zjištěné závady nebo vyměněné díly..."
              className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-5">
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
              Zapsat kontrolu
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CheckForm;

import React, { useState } from 'react';
import { format } from 'date-fns';
import { ArrowRight, CalendarClock, UserCheck } from 'lucide-react';
import type { ScheduledTask } from '../taskSchedule';
import {
  formatCzechDate,
  formatTaskSchedule,
  getTaskDueClass,
  getTaskDueLabel,
} from '../utils';

interface TaskScheduleTableProps {
  schedule: ScheduledTask[];
  canEnterDates: boolean;
  onSetTaskDate: (taskId: string, lastDoneAt: string) => Promise<boolean>;
  onOpenCheck: () => void;
}

const TaskScheduleTable: React.FC<TaskScheduleTableProps> = ({
  schedule,
  canEnterDates,
  onSetTaskDate,
  onOpenCheck,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateInput, setDateInput] = useState('');
  const [saving, setSaving] = useState(false);

  const openEditor = (entry: ScheduledTask) => {
    setEditingId(entry.task.id);
    setDateInput(entry.lastDoneAt ? format(new Date(entry.lastDoneAt), 'yyyy-MM-dd') : '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId || !dateInput) return;
    setSaving(true);
    const saved = await onSetTaskDate(editingId, new Date(`${dateInput}T12:00:00`).toISOString());
    setSaving(false);
    if (saved) setEditingId(null);
  };

  return (
    <div className="border-t border-slate-100 px-6 py-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-slate-400" />
          <h3 className="text-sm font-semibold text-slate-900">
            Termíny úkonů ({schedule.length})
          </h3>
        </div>
        <button
          type="button"
          onClick={onOpenCheck}
          className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700"
        >
          <span>Zapsat kontrolu</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <ul className="mt-3 divide-y divide-slate-100">
        {schedule.map((entry) => {
          const { task } = entry;
          const isTimed = entry.state !== 'usage';
          return (
            <li key={task.id} className="py-3 first:pt-1 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm font-medium text-slate-800">{task.title}</span>
                {isTimed && (
                  <span
                    className={`shrink-0 text-xs font-semibold tabular-nums ${getTaskDueClass(entry.state)}`}
                  >
                    {getTaskDueLabel(entry)}
                    {entry.nextDueAt ? ` · ${formatCzechDate(entry.nextDueAt)}` : ''}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                <span>
                  {task.kind === 'maintenance' ? 'Údržba' : 'Kontrola'} · {formatTaskSchedule(task)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Naposledy:{' '}
                  {entry.lastDoneAt ? formatCzechDate(entry.lastDoneAt) : 'bez záznamu'}
                  {entry.enteredBy &&
                    ` (zadal(a) ${entry.enteredBy} ${formatCzechDate(entry.enteredAt ?? null)})`}
                </span>
                {canEnterDates && isTimed && editingId !== task.id && (
                  <button
                    type="button"
                    onClick={() => openEditor(entry)}
                    aria-label={`${entry.lastDoneAt ? 'Upravit' : 'Zadat'} datum: ${task.title}`}
                    className="font-semibold text-red-600 hover:text-red-700"
                  >
                    {entry.lastDoneAt ? 'Upravit datum' : 'Zadat datum'}
                  </button>
                )}
              </div>
              {task.performedByRole && (
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                  <UserCheck className="h-3 w-3 shrink-0 text-slate-400" />
                  <span>{task.performedByRole}</span>
                </div>
              )}
              {editingId === task.id && (
                <form onSubmit={handleSubmit} className="mt-2 flex flex-wrap items-center gap-2">
                  <label htmlFor="task-last-done" className="text-xs font-medium text-slate-700">
                    Naposledy provedeno
                  </label>
                  <input
                    id="task-last-done"
                    type="date"
                    min="2000-01-01"
                    max={format(new Date(), 'yyyy-MM-dd')}
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    required
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-red-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[32px] rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    Uložit
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Zrušit
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default TaskScheduleTable;

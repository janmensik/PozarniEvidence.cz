import { addDays, differenceInCalendarDays, parseISO } from 'date-fns';
import type { Equipment, PeriodicalCheckTask, TaskDate } from './types.ts';

/** Stands in for the task list of an item that has no task with an interval. */
export const GENERAL_TASK_ID = 'general-check';

export type TaskDueState = 'overdue' | 'due' | 'ok' | 'unknown' | 'usage';

export interface ScheduledTask {
  task: PeriodicalCheckTask;
  lastDoneAt: string | null;
  nextDueAt: string | null;
  /** 'usage' marks tasks done before or after use, which have no due date */
  state: TaskDueState;
  enteredBy?: string;
  enteredAt?: string;
}

/** Tasks that apply to one item, always including at least one task with an interval. */
export function resolveEquipmentTasks(
  item: Pick<Equipment, 'customChecks' | 'maintenanceFrequency'>,
  modelTasks: PeriodicalCheckTask[] | undefined
): PeriodicalCheckTask[] {
  const tasks = item.customChecks ?? modelTasks ?? [];
  if (tasks.some((task) => task.intervalDays > 0)) return tasks;
  return [
    {
      id: GENERAL_TASK_ID,
      title: 'Pravidelná kontrola',
      intervalDays: item.maintenanceFrequency,
      kind: 'check',
    },
    ...tasks,
  ];
}

/** Due date from the last completion or, for a task never done, from the day counting started. */
export function getTaskDueDate(
  task: Pick<PeriodicalCheckTask, 'intervalDays'>,
  date: TaskDate | undefined
): string | null {
  const base = date?.lastDoneAt ?? date?.startsAt;
  return base && task.intervalDays > 0
    ? addDays(parseISO(base), task.intervalDays).toISOString()
    : null;
}

/** Dates for a new item: tasks up to its base interval start counting, longer ones stay unknown. */
export function getInitialTaskDates(
  item: Pick<Equipment, 'customChecks' | 'maintenanceFrequency' | 'lastCheckDate' | 'createdAt'>,
  modelTasks: PeriodicalCheckTask[] | undefined
): Record<string, TaskDate> {
  return Object.fromEntries(
    resolveEquipmentTasks(item, modelTasks)
      .filter((task) => task.intervalDays > 0 && task.intervalDays <= item.maintenanceFrequency)
      .map((task) => [
        task.id,
        {
          lastDoneAt: item.lastCheckDate,
          startsAt: item.lastCheckDate ? null : item.createdAt,
        },
      ])
  );
}

export function getTaskSchedule(
  item: Pick<Equipment, 'customChecks' | 'maintenanceFrequency' | 'taskDates'>,
  modelTasks: PeriodicalCheckTask[] | undefined,
  warningDaysBeforeDue: number,
  now: Date = new Date()
): ScheduledTask[] {
  return resolveEquipmentTasks(item, modelTasks).map((task) => {
    const date = item.taskDates?.[task.id];
    const nextDueAt = getTaskDueDate(task, date);
    let state: TaskDueState = 'usage';
    if (task.intervalDays > 0) {
      const days = nextDueAt ? differenceInCalendarDays(parseISO(nextDueAt), now) : null;
      if (days === null) state = 'unknown';
      else if (days < 0) state = 'overdue';
      else state = days <= warningDaysBeforeDue ? 'due' : 'ok';
    }
    return {
      task,
      lastDoneAt: date?.lastDoneAt ?? null,
      nextDueAt,
      state,
      enteredBy: date?.enteredBy,
      enteredAt: date?.enteredAt,
    };
  });
}

/** The task with the earliest due date, which decides the due date of the whole item. */
export function getMostUrgentTask(schedule: ScheduledTask[]): ScheduledTask | null {
  return schedule.reduce<ScheduledTask | null>((earliest, entry) => {
    if (!entry.nextDueAt) return earliest;
    return !earliest || entry.nextDueAt < earliest.nextDueAt! ? entry : earliest;
  }, null);
}

/** Tasks that every given task list contains, matched by title because IDs differ by model. */
export function getSharedTasks(taskLists: PeriodicalCheckTask[][]): PeriodicalCheckTask[] {
  const [first = [], ...rest] = taskLists;
  const otherTitles = rest.map((tasks) => new Set(tasks.map((task) => task.title)));
  return first.filter((task) => otherTitles.every((titles) => titles.has(task.title)));
}

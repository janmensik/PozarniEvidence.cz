import { describe, expect, it } from 'vitest';
import {
  GENERAL_TASK_ID,
  getInitialTaskDates,
  getMostUrgentTask,
  getSharedTasks,
  getTaskSchedule,
  resolveEquipmentTasks,
} from '../taskSchedule.ts';
import type { PeriodicalCheckTask, TaskDate } from '../types.ts';

const task = (id: string, intervalDays: number): PeriodicalCheckTask => ({
  id,
  title: `Úkon ${id}`,
  intervalDays,
  kind: 'check',
});
const done = (lastDoneAt: string): TaskDate => ({ lastDoneAt, startsAt: null });

describe('Task schedule', () => {
  const tasks = [task('use', 0), task('month', 30), task('half', 180), task('year', 365)];
  const now = new Date('2026-06-01T12:00:00.000Z');

  it('derives the state of each task from its own date', () => {
    const schedule = getTaskSchedule(
      {
        maintenanceFrequency: 30,
        taskDates: {
          month: done('2026-05-03T08:00:00.000Z'),
          half: done('2025-10-01T08:00:00.000Z'),
        },
      },
      tasks,
      3,
      now
    );
    expect(schedule.map((entry) => entry.state)).toEqual(['usage', 'due', 'overdue', 'unknown']);
    expect(getMostUrgentTask(schedule)?.task.id).toBe('half');
  });

  it('prefers custom tasks and adds a general one when no task has an interval', () => {
    const custom = { customChecks: [task('own', 14)], maintenanceFrequency: 30 };
    expect(resolveEquipmentTasks(custom, tasks).map((t) => t.id)).toEqual(['own']);

    const untimed = resolveEquipmentTasks({ maintenanceFrequency: 90 }, [task('use', 0)]);
    expect(untimed.map((t) => [t.id, t.intervalDays])).toEqual([
      [GENERAL_TASK_ID, 90],
      ['use', 0],
    ]);
  });

  it('gives initial dates only to tasks up to the base interval of the item', () => {
    const dates = getInitialTaskDates(
      {
        maintenanceFrequency: 180,
        lastCheckDate: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      tasks
    );
    expect(Object.keys(dates)).toEqual(['month', 'half']);
    expect(dates.half).toEqual({ lastDoneAt: null, startsAt: '2026-01-01T00:00:00.000Z' });
  });

  it('finds tasks shared by title across models', () => {
    const otherModel = [{ ...task('month', 60), id: 'm2-1' }, task('extra', 7)];
    expect(getSharedTasks([tasks, otherModel]).map((t) => t.id)).toEqual(['month']);
    expect(getSharedTasks([])).toEqual([]);
  });
});

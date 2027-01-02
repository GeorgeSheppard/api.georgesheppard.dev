import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { latestLessonTime, scheduleLessons } from './schedule.js';

describe('lesson schedule', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([
    ['2027-01-02T06:29:59.999Z', '2027-01-01T06:30:00.000Z'],
    ['2027-01-02T06:30:00.000Z', '2027-01-02T06:30:00.000Z'],
    ['2027-01-02T23:00:00.000Z', '2027-01-02T06:30:00.000Z'],
  ])('at %s the latest lesson time is %s', (now, expected) => {
    expect(latestLessonTime(new Date(now)).toISOString()).toBe(expected);
  });

  it('runs at once, then once a day at 06:30 UTC until stopped', () => {
    vi.setSystemTime('2027-01-02T20:00:00Z');
    const runs: string[] = [];
    const stop = scheduleLessons(() => runs.push(new Date().toISOString()));

    vi.advanceTimersByTime(2 * 86_400_000);
    expect(runs).toEqual([
      '2027-01-02T20:00:00.000Z',
      '2027-01-03T06:30:00.000Z',
      '2027-01-04T06:30:00.000Z',
    ]);

    stop();
    vi.advanceTimersByTime(86_400_000);
    expect(runs).toHaveLength(3);
  });
});

import { describe, expect, it } from 'vitest';
import { lessonsDue } from './schedule.js';
import { countLessonsPerWeek, listSubjects, nextSubject } from './subjects.js';

const start = new Date('2027-01-20T06:30:00Z');
const daysLater = (days: number) => new Date(start.getTime() + days * 86_400_000);

describe('subjects', () => {
  it('lists what was added, then anything else on the map', () => {
    const chess = { name: 'Chess', lessonsPerWeek: 0 };
    expect(listSubjects([chess], ['Maths', 'Chess'])).toEqual([
      chess,
      { name: 'Maths', lessonsPerWeek: 2 },
    ]);
  });

  it.each([
    [[3, 2, 1, 0], 6],
    [[4, 3, 2], 9],
    [[1], 1],
    [[7, 7], 14],
  ])('gives each subject its lessons every week: %j', (numbers, total) => {
    const subjects = numbers.map((lessonsPerWeek, i) => ({ name: `s${i}`, lessonsPerWeek }));
    expect(countLessonsPerWeek(subjects)).toBe(total);

    const days: string[][] = [];
    for (let day = 0; day < 28; day++) {
      const today: string[] = [];
      while (today.length < lessonsDue(total, daysLater(day))) {
        const lastWeek = [...days.slice(-6).flat(), ...today];
        today.push(nextSubject(subjects, lastWeek, today)!.name);
      }
      days.push(today);
    }
    for (const week of [0, 7, 14, 21].map((day) => days.slice(day, day + 7).flat())) {
      expect(subjects.map(({ name }) => week.filter((s) => s === name).length)).toEqual(numbers);
    }
    expect(days.every((today) => new Set(today).size === today.length)).toBe(true);
    const perDay = days.map((today) => today.length);
    expect(Math.max(...perDay) - Math.min(...perDay)).toBeLessThanOrEqual(1);
  });

  it('has nothing to teach when everything is paused', () => {
    expect(nextSubject([{ name: 'Chess', lessonsPerWeek: 0 }], [], [])).toBeUndefined();
  });
});

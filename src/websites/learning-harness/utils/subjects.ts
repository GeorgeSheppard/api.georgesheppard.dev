import type { Subject } from '@core/types/lesson.js';

const DEFAULT_LESSONS_PER_WEEK = 2;

/** Everything the learner has added, and every subject that has topics. */
export function listSubjects(saved: Subject[], onMap: string[]): Subject[] {
  const unsaved = [...new Set(onMap)].filter(
    (subject) => !saved.some(({ name }) => name === subject)
  );
  return [...saved, ...unsaved.map((name) => ({ name, lessonsPerWeek: DEFAULT_LESSONS_PER_WEEK }))];
}

export const countLessonsPerWeek = (subjects: Subject[]) =>
  subjects.reduce((total, { lessonsPerWeek }) => total + lessonsPerWeek, 0);

/** The subject furthest behind its lessons for the week, and not one from today if it can. */
export function nextSubject(
  subjects: Subject[],
  lastWeek: (string | null)[],
  today: (string | null)[]
): Subject | undefined {
  const lead = ({ name, lessonsPerWeek }: Subject) =>
    (lastWeek.filter((subject) => subject === name).length + 1) / lessonsPerWeek;
  const isToday = ({ name }: Subject) => Number(today.includes(name));
  return subjects
    .filter(({ lessonsPerWeek }) => lessonsPerWeek > 0)
    .sort(
      (a, b) => isToday(a) - isToday(b) || lead(a) - lead(b) || b.lessonsPerWeek - a.lessonsPerWeek
    )[0];
}

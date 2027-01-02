import type { Subject } from '@core/types/lesson.js';

const WEIGHTS: Record<Subject['frequency'], number> = {
  often: 3,
  sometimes: 2,
  rarely: 1,
  paused: 0,
};

/** Every area of the map is a subject, and so is anything the learner has added. */
export function listSubjects(saved: Subject[], areas: string[]): Subject[] {
  const unsaved = [...new Set(areas)].filter((area) => !saved.some(({ name }) => name === area));
  return [...saved, ...unsaved.map((name): Subject => ({ name, frequency: 'sometimes' }))];
}

/** The subject furthest behind its share of the recent lessons. */
export function nextSubject(subjects: Subject[], taught: string[]): string | undefined {
  const lead = ({ name, frequency }: Subject) =>
    (taught.filter((area) => area === name).length + 1) / WEIGHTS[frequency];
  return subjects
    .filter(({ frequency }) => frequency !== 'paused')
    .sort((a, b) => lead(a) - lead(b) || WEIGHTS[b.frequency] - WEIGHTS[a.frequency])[0]?.name;
}

import type { Subject } from '@core/types/lesson.js';
import { findDelivery, setExtraLessonRequested } from '../queries/delivery.js';
import { findEarlierLessons } from '../queries/lessons.js';
import { findOpenPlacements } from '../queries/placement.js';
import { findStoredMap } from '../queries/topics.js';
import type { EarlierLesson } from '../utils/lesson-plan.js';
import { latestLessonTime, lessonsDue } from '../utils/schedule.js';
import { countLessonsPerWeek, listSubjects, nextSubject } from '../utils/subjects.js';
import { daysBetween } from '../utils/topic-map.js';
import type { Run } from './shared.js';

const MAX_UNANSWERED = 3;
// How long a subject's new topics wait for its placement quiz to be answered
const PLACEMENT_WAIT_DAYS = 3;

export interface LessonChoice {
  subject: Subject;
  isExtra: boolean;
  earlier: EarlierLesson[];
}

/** Picks the subject of the lesson to write now, or says why there is none. Does not ask Claude. */
export async function chooseLesson(
  { db, userId }: Run,
  saved: Subject[],
  now: Date
): Promise<LessonChoice | 'nothing-due' | 'waiting-for-answers'> {
  const [delivery, map, placements, earlier] = await Promise.all([
    findDelivery(db),
    findStoredMap(db, userId),
    findOpenPlacements(db, userId),
    findEarlierLessons(db, userId),
  ]);
  const isExtra = !!delivery?.lessonRequested;

  const subjects = listSubjects(
    saved,
    map.topics.map(({ subject }) => subject)
  );
  const active = subjects.filter(({ lessonsPerWeek }) => lessonsPerWeek > 0);
  const placed = active.filter(
    ({ name }) =>
      !placements.some(
        ({ subject, quiz }) =>
          subject === name && (!quiz || daysBetween(quiz.createdUtc, now) < PLACEMENT_WAIT_DAYS)
      )
  );

  const perWeek = countLessonsPerWeek(placed);
  const regular = earlier.filter(({ extra }) => !extra);
  const today = regular.filter(({ createdUtc }) => createdUtc >= latestLessonTime(now));
  if (!isExtra && today.length >= lessonsDue(perWeek, now)) return 'nothing-due';

  // Three days' worth
  const maxUnanswered = Math.max(MAX_UNANSWERED, Math.ceil((perWeek * 3) / 7));
  const recent = earlier.slice(0, maxUnanswered);
  if (recent.length === maxUnanswered && recent.every(({ answeredUtc }) => !answeredUtc)) {
    return 'waiting-for-answers';
  }

  const requested = map.topics.find(({ lessonRequested }) => lessonRequested)?.subject;
  const lastWeek = regular.filter(({ createdUtc }) => daysBetween(createdUtc, now) < 7);
  const nameOf = (lesson: { subject: string | null }) => lesson.subject;
  const subject =
    subjects.find(({ name }) => name === requested) ??
    nextSubject(placed.length ? placed : active, lastWeek.map(nameOf), today.map(nameOf));
  if (!subject) {
    await setExtraLessonRequested(db, userId, false);
    return 'nothing-due';
  }
  return { subject, isExtra, earlier: earlier.filter((lesson) => lesson.subject === subject.name) };
}

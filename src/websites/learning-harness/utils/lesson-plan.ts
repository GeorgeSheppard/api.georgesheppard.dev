import type { LessonPurpose } from '@core/types/lesson.js';
import type { Topic, TopicMap } from '../schemas.js';
import { daysBetween } from './topic-map.js';

const MAX_REVIEWS = 4;
const LESSONS_BETWEEN_APPLYING = 6;
const MAX_NEW_TOPICS_A_WEEK = 3;

export interface LessonPlan {
  purpose: LessonPurpose;
  /** Topics to teach one of, or to apply together */
  topicIds: string[];
  /** Older topics to ask about, most overdue first */
  reviewTopicIds: string[];
  finishesUnit: boolean;
}

export const isLearned = ({ status }: Topic) => status === 'ready' || status === 'solid';
export interface EarlierLesson {
  purpose: LessonPurpose | null;
  createdUtc: Date;
}

// Lessons from before the weekly pattern have no purpose, and each taught something new
const isNewTopic = ({ purpose }: EarlierLesson) => !purpose || purpose === 'new-topic';
const ids = (topics: Topic[]) => topics.map(({ id }) => id);

/**
 * Alternates new topics with reviews, then applies them: 3 new, 3 review and 1 apply a week.
 * Reviews take the place of new topics while more are due than one lesson can hold, and once
 * extra lessons have used up the week's new topics.
 */
export function planLesson(
  { topics, unit }: TopicMap,
  /** Newest first */
  earlier: EarlierLesson[],
  now: Date
): LessonPlan {
  const toReview = topics
    .filter(({ reviewDueUtc }) => reviewDueUtc)
    .sort((a, b) => a.reviewDueUtc!.localeCompare(b.reviewDueUtc!));
  const due = toReview.filter(({ reviewDueUtc }) => daysBetween(now, new Date(reviewDueUtc!)) <= 0);
  const reviews = (atLeast: number, atMost: number) =>
    ids(toReview).slice(0, Math.min(Math.max(due.length, atLeast), atMost));

  const teach = (topicIds: string[]): LessonPlan => ({
    purpose: 'new-topic',
    topicIds,
    // A spare, in case the lesson teaches the first
    reviewTopicIds: reviews(2, 2),
    finishesUnit: false,
  });

  const requested = topics.filter(({ lessonRequested }) => lessonRequested);
  if (requested.length) return teach(ids(requested));

  const inUnit = topics.filter(({ id }) => unit?.topicIds.includes(id));
  const learnedInUnit = inUnit.filter(isLearned);
  const finishesUnit = inUnit.length > 0 && learnedInUnit.length === inUnit.length;
  const toApply = learnedInUnit.length > 1 ? learnedInUnit : topics.filter(isLearned);
  const lastApplied = earlier.findIndex(({ purpose }) => purpose === 'apply');
  const lessonsSinceApplying = lastApplied === -1 ? earlier.length : lastApplied;
  if (finishesUnit || (lessonsSinceApplying >= LESSONS_BETWEEN_APPLYING && toApply.length > 1)) {
    return { purpose: 'apply', topicIds: ids(toApply), reviewTopicIds: [], finishesUnit };
  }

  const taughtLast = earlier.length > 0 && isNewTopic(earlier[0]);
  const newThisWeek = earlier.filter(
    (lesson) => isNewTopic(lesson) && daysBetween(lesson.createdUtc, now) < 7
  ).length;
  const hasEnoughNew = newThisWeek >= MAX_NEW_TOPICS_A_WEEK || due.length > MAX_REVIEWS;
  if (toReview.length && (taughtLast || hasEnoughNew)) {
    return {
      purpose: 'review',
      topicIds: [],
      reviewTopicIds: reviews(2, MAX_REVIEWS),
      finishesUnit: false,
    };
  }

  const canTeach = (topic: Topic) => topic.open && !isLearned(topic);
  const next = inUnit.filter(canTeach);
  return teach(ids(next.length ? next : topics.filter(canTeach)));
}

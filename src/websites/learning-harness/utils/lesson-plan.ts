import type { LessonPurpose, Subject } from '@core/types/lesson.js';
import type { Topic, TopicMap } from '../schemas.js';
import { daysBetween } from './topic-map.js';

const MAX_REVIEWS = 4;
const LESSONS_BETWEEN_APPLYING = 6;
const NEW_TOPIC_SHARE = 3 / 7;

export interface LessonPlan {
  subject: string;
  purpose: LessonPurpose;
  /** Topics to teach one of, or to apply together */
  topicIds: string[];
  /** Older topics to ask about, most overdue first */
  reviewTopicIds: string[];
  /** The learner picked the topic */
  isRequested?: boolean;
  /** The unit whose final task this is */
  finishesUnitId?: string;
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
 * Alternates a subject's new topics with reviews, then applies them: of 7 lessons, 3 are new, 3
 * review and 1 applies. Reviews take the place of new topics while more are due than one lesson can
 * hold, and once extra lessons have used up the week's new topics.
 */
export function planLesson(
  /** Only the subject's topics */
  { topics, units }: TopicMap,
  { name: subject, lessonsPerWeek }: Subject,
  /** In this subject, newest first */
  earlier: EarlierLesson[],
  now: Date
): LessonPlan {
  const toReview = topics
    .filter(({ reviewDueUtc }) => reviewDueUtc)
    .sort((a, b) => a.reviewDueUtc!.localeCompare(b.reviewDueUtc!));
  const due = toReview.filter(({ reviewDueUtc }) => daysBetween(now, new Date(reviewDueUtc!)) <= 0);
  const reviews = (atLeast: number, atMost: number) =>
    ids(toReview).slice(0, Math.min(Math.max(due.length, atLeast), atMost));

  const teach = (toTeach: Topic[]): LessonPlan => ({
    subject,
    purpose: 'new-topic',
    topicIds: ids(toTeach),
    // A spare, in case the lesson teaches the first
    reviewTopicIds: reviews(2, 2),
  });

  const requested = topics.filter(({ lessonRequested }) => lessonRequested);
  if (requested.length) return { ...teach(requested), isRequested: true };

  const inUnit = (topicIds: string[]) => topics.filter(({ id }) => topicIds.includes(id));
  const learnedIn = (topicIds: string[]) => inUnit(topicIds).filter(isLearned);

  const finished = units.find(
    ({ topicIds }) => topicIds.length > 0 && learnedIn(topicIds).length === topicIds.length
  );
  if (finished) {
    return {
      subject,
      purpose: 'apply',
      topicIds: finished.topicIds,
      reviewTopicIds: [],
      finishesUnitId: finished.id,
    };
  }

  const lastApplied = earlier.findIndex(({ purpose }) => purpose === 'apply');
  const lessonsSinceApplying = lastApplied === -1 ? earlier.length : lastApplied;
  if (lessonsSinceApplying >= LESSONS_BETWEEN_APPLYING) {
    const inFirstUnit = learnedIn(units[0]?.topicIds ?? []);
    const toApply = inFirstUnit.length > 1 ? inFirstUnit : topics.filter(isLearned);
    if (toApply.length > 1) {
      return { subject, purpose: 'apply', topicIds: ids(toApply), reviewTopicIds: [] };
    }
  }

  const taughtLast = earlier.length > 0 && isNewTopic(earlier[0]);
  const newThisWeek = earlier.filter(
    (lesson) => isNewTopic(lesson) && daysBetween(lesson.createdUtc, now) < 7
  ).length;
  const hasEnoughNew =
    newThisWeek >= Math.max(1, Math.round(lessonsPerWeek * NEW_TOPIC_SHARE)) ||
    due.length > MAX_REVIEWS;
  if (toReview.length && (taughtLast || hasEnoughNew)) {
    return { subject, purpose: 'review', topicIds: [], reviewTopicIds: reviews(2, MAX_REVIEWS) };
  }

  const canTeach = (topic: Topic) => topic.open && !isLearned(topic);
  const next = units.flatMap(({ topicIds }) => inUnit(topicIds)).filter(canTeach);
  return teach(next.length ? next : topics.filter(canTeach));
}

import type { LessonPurpose, Subject } from '@core/types/lesson.js';
import type { Topic, TopicMap } from '../schemas.js';
import { nextSubject } from './subjects.js';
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
  /** The subject to teach from, unless the learner picked the topic */
  subject?: string;
  /** The unit whose final task this is */
  finishesUnitId?: string;
}

export const isLearned = ({ status }: Topic) => status === 'ready' || status === 'solid';

export interface EarlierLesson {
  purpose: LessonPurpose | null;
  topicId: string | null;
  createdUtc: Date;
}

// Lessons from before the weekly pattern have no purpose, and each taught something new
const isNewTopic = ({ purpose }: EarlierLesson) => !purpose || purpose === 'new-topic';
const ids = (topics: Topic[]) => topics.map(({ id }) => id);

/**
 * Alternates new topics with reviews, then applies them: 3 new, 3 review and 1 apply a week.
 * Reviews take the place of new topics while more are due than one lesson can hold, and once
 * extra lessons have used up the week's new topics. New topics are shared out between subjects.
 */
export function planLesson(
  { topics, units }: TopicMap,
  subjects: Subject[],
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

  const teach = (topicIds: string[], subject?: string): LessonPlan => ({
    purpose: 'new-topic',
    topicIds,
    // A spare, in case the lesson teaches the first
    reviewTopicIds: reviews(2, 2),
    subject,
  });

  const requested = topics.filter(({ lessonRequested }) => lessonRequested);
  if (requested.length) return teach(ids(requested));

  const isPaused = (area: string) =>
    subjects.some(({ name, frequency }) => name === area && frequency === 'paused');
  const inUnit = (topicIds: string[]) => topics.filter(({ id }) => topicIds.includes(id));
  const learnedIn = (topicIds: string[]) => inUnit(topicIds).filter(isLearned);

  const finished = units.find(
    ({ topicIds }) => topicIds.length > 0 && learnedIn(topicIds).length === topicIds.length
  );
  if (finished) {
    return {
      purpose: 'apply',
      topicIds: finished.topicIds,
      reviewTopicIds: [],
      finishesUnitId: finished.id,
    };
  }

  const lastApplied = earlier.findIndex(({ purpose }) => purpose === 'apply');
  const lessonsSinceApplying = lastApplied === -1 ? earlier.length : lastApplied;
  if (lessonsSinceApplying >= LESSONS_BETWEEN_APPLYING) {
    const [furthest = []] = units
      .filter(({ area }) => !isPaused(area))
      .map(({ topicIds }) => learnedIn(topicIds))
      .sort((a, b) => b.length - a.length);
    const toApply = furthest.length > 1 ? furthest : topics.filter(isLearned);
    if (toApply.length > 1) {
      return { purpose: 'apply', topicIds: ids(toApply), reviewTopicIds: [] };
    }
  }

  const taughtLast = earlier.length > 0 && isNewTopic(earlier[0]);
  const newThisWeek = earlier.filter(
    (lesson) => isNewTopic(lesson) && daysBetween(lesson.createdUtc, now) < 7
  ).length;
  const hasEnoughNew =
    newThisWeek >= MAX_NEW_TOPICS_A_WEEK ||
    due.length > MAX_REVIEWS ||
    subjects.every(({ frequency }) => frequency === 'paused');
  if (toReview.length && (taughtLast || hasEnoughNew)) {
    return {
      purpose: 'review',
      topicIds: [],
      reviewTopicIds: reviews(2, MAX_REVIEWS),
    };
  }

  const canTeach = (topic: Topic) => topic.open && !isLearned(topic);
  const teachable = topics.filter((topic) => canTeach(topic) && !isPaused(topic.area));
  const teachableIn = (subject: string) => {
    const unit = units.find(({ area }) => area === subject);
    const next = unit ? inUnit(unit.topicIds).filter(canTeach) : [];
    return next.length ? next : teachable.filter(({ area }) => area === subject);
  };
  // A subject without a unit gets one planned, which can add topics to the map
  const available = subjects.filter(
    ({ name }) => teachableIn(name).length > 0 || !units.some(({ area }) => area === name)
  );
  const taught = earlier
    .filter(isNewTopic)
    .flatMap(({ topicId }) => topics.find(({ id }) => id === topicId)?.area ?? []);
  const subject = nextSubject(available, taught);
  return subject ? teach(ids(teachableIn(subject)), subject) : teach(ids(teachable));
}

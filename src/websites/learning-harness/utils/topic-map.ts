import type { MapChange, TopicLink } from '@core/types/lesson.js';
import type { Evidence, StoredMap } from '../queries/topics.js';
import type { Topic, TopicMap } from '../schemas.js';

const SURE_PERCENT = 70;
const DAY_MS = 86_400_000;
const SOLID_AFTER_DAYS = 7;
const RECHECK_DAYS = 7;
const RECHECK_CONFIDENT_MISTAKE_DAYS = 3;
// After the first, second and every later right answer
const REVIEW_GAPS_DAYS = [7, 30, 90];

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

// Whole days, so a quiz answered a few hours earlier in the day a week later still counts
export const daysBetween = (from: Date, to: Date) =>
  Math.floor(to.getTime() / DAY_MS) - Math.floor(from.getTime() / DAY_MS);

export interface Progress {
  /** Right answers with confidence, each at least a week apart, since the last wrong one */
  rights: number;
  /** Was right with confidence at any time, which opens the topics that build on it for good */
  opened: boolean;
  reviewDue?: Date;
}

/** A lesson or quiz only counts as right when every answer on the topic was, with confidence. */
export function progressOf(evidence: Evidence[]): Progress {
  const byLesson = new Map<string, Evidence[]>();
  for (const entry of evidence) {
    byLesson.set(entry.lessonId, [...(byLesson.get(entry.lessonId) ?? []), entry]);
  }

  const progress: Progress = { rights: 0, opened: false };
  let lastCounted: Date | undefined;
  for (const entries of byLesson.values()) {
    const [{ answeredUtc }] = entries;
    const wrong = entries.filter(({ result }) => result === 'wrong');

    if (wrong.length) {
      const wasSure = wrong.some(({ confidence }) => confidence >= SURE_PERCENT);
      progress.rights = 0;
      lastCounted = undefined;
      progress.reviewDue = addDays(
        answeredUtc,
        wasSure ? RECHECK_CONFIDENT_MISTAKE_DAYS : RECHECK_DAYS
      );
    } else if (
      entries.every(({ result, confidence }) => result === 'right' && confidence >= SURE_PERCENT)
    ) {
      progress.opened = true;
      if (lastCounted && daysBetween(lastCounted, answeredUtc) < SOLID_AFTER_DAYS) continue;
      lastCounted = answeredUtc;
      progress.rights += 1;
      const gap = REVIEW_GAPS_DAYS[Math.min(progress.rights, REVIEW_GAPS_DAYS.length) - 1];
      progress.reviewDue = addDays(answeredUtc, gap);
    } else {
      progress.reviewDue = addDays(answeredUtc, RECHECK_DAYS);
    }
  }
  return progress;
}

export function toTopicMap({ topics, links, evidence, written, units }: StoredMap): TopicMap {
  const evidenceOn = (topicId: string) => evidence.filter((entry) => entry.topicId === topicId);
  const progress = new Map(topics.map(({ id }) => [id, progressOf(evidenceOn(id))]));

  const statusOf = (topicId: string): Topic['status'] => {
    const rights = progress.get(topicId)?.rights ?? 0;
    if (rights) return rights > 1 ? 'solid' : 'ready';
    const taught = written.some((lesson) => lesson.topicId === topicId && lesson.kind === 'lesson');
    return taught || evidenceOn(topicId).length ? 'learning' : 'new';
  };

  return {
    links,
    units: units.map(({ id, name, subject, outcome, task }) => ({
      id,
      name,
      subject,
      outcome,
      task,
      topicIds: topics.filter(({ unitId }) => unitId === id).map((topic) => topic.id),
    })),
    topics: topics.map(
      ({ id, name, summary, subject, area, lessonRequested, quizRequested }): Topic => ({
        id,
        name,
        summary,
        subject,
        area,
        status: statusOf(id),
        open: links.every(({ from, to }) => to !== id || progress.get(from)?.opened),
        reviewDueUtc: progress.get(id)?.reviewDue?.toISOString(),
        lessonRequested,
        quizRequested,
        openQuizId: written.find(
          ({ topicId, kind, answered }) => topicId === id && kind === 'quiz' && !answered
        )?.id,
        evidence: evidenceOn(id).map(({ lessonId, result, confidence, note, answeredUtc }) => ({
          lessonId,
          result,
          confidence,
          note,
          answeredUtc: answeredUtc.toISOString(),
        })),
      })
    ),
  };
}

/** One subject's topics and units, and the links between its topics. */
export function inSubject({ topics, links, units }: TopicMap, subject: string): TopicMap {
  const inside = topics.filter((topic) => topic.subject === subject);
  const isInside = (topicId: string) => inside.some(({ id }) => id === topicId);
  return {
    topics: inside,
    links: links.filter(({ from, to }) => isInside(from) && isInside(to)),
    units: units.filter((unit) => unit.subject === subject),
  };
}

/** Keeps only what fits the map: new topic ids, links between known topics, and no loops. */
export function cleanMapChange(
  map: { topics: { id: string }[]; links: TopicLink[] },
  change: MapChange
): MapChange {
  const known = new Set(map.topics.map(({ id }) => id));
  const topics = change.topics.filter(({ id }) => !known.has(id) && known.add(id));

  const isSame = (a: TopicLink) => (b: TopicLink) => a.from === b.from && a.to === b.to;
  const removeLinks = change.removeLinks.filter((link) => map.links.some(isSame(link)));
  const links = map.links.filter((link) => !removeLinks.some(isSame(link)));

  const leadsTo = (from: string, to: string): boolean =>
    from === to || links.some((link) => link.from === from && leadsTo(link.to, to));
  const addLinks = change.addLinks.filter((link) => {
    if (!known.has(link.from) || !known.has(link.to)) return false;
    if (links.some(isSame(link)) || leadsTo(link.to, link.from)) return false;
    links.push(link);
    return true;
  });

  return { topics, addLinks, removeLinks, reason: change.reason };
}

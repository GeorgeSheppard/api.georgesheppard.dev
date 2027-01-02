import type { MapChange, TopicLink } from '@core/types/lesson.js';
import type { Evidence, StoredMap } from '../queries/topics.js';
import type { Topic, TopicMap } from '../schemas.js';

const LESSONS_TO_BE_SOLID = 2;
const SURE_PERCENT = 70;

/**
 * Right in two different lessons or quizzes since the last wrong answer, and sure the latest time.
 * A lesson only counts as right when every answer on the topic was.
 */
export function isSolid(evidence: Evidence[]): boolean {
  const byLesson = new Map<string, Evidence[]>();
  for (const entry of evidence) {
    byLesson.set(entry.lessonId, [...(byLesson.get(entry.lessonId) ?? []), entry]);
  }
  const lessons = [...byLesson.values()];
  const isRight = (entries: Evidence[]) => entries.every(({ result }) => result === 'right');

  const latest = lessons.at(-1);
  if (!latest || !isRight(latest)) return false;
  if (!latest.every(({ confidence }) => confidence >= SURE_PERCENT)) return false;

  const isWrong = (entries: Evidence[]) => entries.some(({ result }) => result === 'wrong');
  const lastWrong = lessons.map(isWrong).lastIndexOf(true);
  return lessons.slice(lastWrong + 1).filter(isRight).length >= LESSONS_TO_BE_SOLID;
}

export function toTopicMap({ topics, links, evidence, written }: StoredMap): TopicMap {
  const evidenceOn = (topicId: string) => evidence.filter((entry) => entry.topicId === topicId);
  const solid = new Set(topics.map(({ id }) => id).filter((id) => isSolid(evidenceOn(id))));

  return {
    links,
    topics: topics.map(({ id, name, summary, area, lessonRequested, quizRequested }): Topic => {
      const shown = evidenceOn(id);
      const taught = written.some(({ topicId, kind }) => topicId === id && kind === 'lesson');
      return {
        id,
        name,
        summary,
        area,
        status: solid.has(id) ? 'solid' : shown.length || taught ? 'learning' : 'new',
        ready: !solid.has(id) && links.every(({ from, to }) => to !== id || solid.has(from)),
        lessonRequested,
        quizRequested,
        openQuizId: written.find(
          ({ topicId, kind, answered }) => topicId === id && kind === 'quiz' && !answered
        )?.id,
        evidence: shown.map(({ lessonId, result, confidence, note, answeredUtc }) => ({
          lessonId,
          result,
          confidence,
          note,
          answeredUtc: answeredUtc.toISOString(),
        })),
      };
    }),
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

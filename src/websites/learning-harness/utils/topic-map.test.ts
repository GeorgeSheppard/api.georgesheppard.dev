import { describe, expect, it } from 'vitest';
import type { AnswerResult } from '@core/types/lesson.js';
import type { Evidence, StoredMap, TopicRow } from '../queries/topics.js';
import { cleanMapChange, isSolid, toTopicMap } from './topic-map.js';

const answer = (
  lessonId: string,
  result: AnswerResult,
  confidence: number,
  topicId = 'loops'
): Evidence => ({
  userId: 'learner',
  lessonId,
  questionId: 'q1',
  topicId,
  result,
  confidence,
  note: '',
  answeredUtc: new Date('2027-01-02T10:00:00Z'),
});

const topic = (id: string): TopicRow => ({
  userId: 'learner',
  id,
  name: id,
  summary: id,
  area: 'Systems',
  lessonRequested: false,
  quizRequested: false,
  createdUtc: new Date(),
});

describe('isSolid', () => {
  it.each<[string, Evidence[], boolean]>([
    ['no answers', [], false],
    ['one right lesson', [answer('a', 'right', 100)], false],
    [
      'two right answers in one lesson',
      [answer('a', 'right', 100), answer('a', 'right', 100)],
      false,
    ],
    [
      'two right lessons, sure at the end',
      [answer('a', 'right', 10), answer('b', 'right', 70)],
      true,
    ],
    [
      'two right lessons, unsure at the end',
      [answer('a', 'right', 90), answer('b', 'right', 69)],
      false,
    ],
    [
      'partly right at the end',
      [answer('a', 'right', 90), answer('b', 'right', 90), answer('c', 'partly', 90)],
      false,
    ],
    [
      'a partly right answer in between',
      [answer('a', 'right', 90), answer('b', 'partly', 90), answer('c', 'right', 90)],
      true,
    ],
    [
      'one right lesson after a wrong one',
      [answer('a', 'right', 90), answer('b', 'wrong', 90), answer('c', 'right', 90)],
      false,
    ],
    [
      'a right and a wrong answer in the last lesson',
      [answer('a', 'right', 90), answer('b', 'right', 90), answer('b', 'wrong', 90)],
      false,
    ],
  ])('%s', (_, evidence, expected) => expect(isSolid(evidence)).toBe(expected));
});

describe('toTopicMap', () => {
  it('works out status, readiness and open quizzes', () => {
    const map: StoredMap = {
      topics: ['loops', 'delays', 'leverage', 'stocks'].map(topic),
      links: [
        { from: 'loops', to: 'delays' },
        { from: 'delays', to: 'leverage' },
      ],
      evidence: [answer('a', 'right', 90), answer('b', 'right', 90)],
      written: [
        { id: 'l1', kind: 'lesson', topicId: 'delays', answered: false },
        { id: 'z1', kind: 'quiz', topicId: 'stocks', answered: false },
        { id: 'z2', kind: 'quiz', topicId: 'loops', answered: true },
      ],
    };
    expect(toTopicMap(map).topics).toMatchObject([
      { id: 'loops', status: 'solid', ready: false, openQuizId: undefined },
      { id: 'delays', status: 'learning', ready: true },
      { id: 'leverage', status: 'new', ready: false },
      { id: 'stocks', status: 'new', ready: true, openQuizId: 'z1' },
    ]);
  });
});

describe('cleanMapChange', () => {
  it('drops known topics, unknown ends, repeats and loops', () => {
    const map = {
      topics: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      links: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
    };
    const added = { id: 'd', name: 'D', summary: 'D', area: 'X' };
    expect(
      cleanMapChange(map, {
        topics: [added, added, { ...added, id: 'a' }],
        addLinks: [
          { from: 'c', to: 'd' },
          { from: 'd', to: 'a' },
          { from: 'a', to: 'b' },
          { from: 'a', to: 'nowhere' },
          { from: 'd', to: 'd' },
        ],
        removeLinks: [{ from: 'c', to: 'a' }],
        reason: 'Gap',
      })
    ).toEqual({
      topics: [added],
      addLinks: [{ from: 'c', to: 'd' }],
      removeLinks: [],
      reason: 'Gap',
    });
  });

  it('lets a link turn round when the old one is removed', () => {
    const change = {
      topics: [],
      addLinks: [{ from: 'b', to: 'a' }],
      removeLinks: [{ from: 'a', to: 'b' }],
      reason: 'Wrong way round',
    };
    const map = { topics: [{ id: 'a' }, { id: 'b' }], links: [{ from: 'a', to: 'b' }] };
    expect(cleanMapChange(map, change)).toEqual(change);
  });
});

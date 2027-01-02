import { describe, expect, it } from 'vitest';
import type { AnswerResult } from '@core/types/lesson.js';
import type { Evidence, StoredMap, TopicRow } from '../queries/topics.js';
import { cleanMapChange, progressOf, toTopicMap } from './topic-map.js';

const answer = (
  lessonId: string,
  result: AnswerResult,
  confidence: number,
  topicId = 'loops',
  day = '2027-01-02'
): Evidence => ({
  userId: 'learner',
  lessonId,
  questionId: 'q1',
  topicId,
  result,
  confidence,
  note: '',
  answeredUtc: new Date(`${day}T10:00:00Z`),
});

const topic = (id: string): TopicRow => ({
  userId: 'learner',
  id,
  name: id,
  summary: id,
  subject: 'Systems',
  area: 'Loops',
  unitId: null,
  lessonRequested: false,
  quizRequested: false,
  createdUtc: new Date(),
});

describe('progressOf', () => {
  const on = (day: string, result: AnswerResult, confidence = 90) =>
    answer(day, result, confidence, 'loops', day);

  it.each<[string, Evidence[], number, boolean, string | undefined]>([
    ['no answers', [], 0, false, undefined],
    ['right but unsure', [on('2027-01-01', 'right', 69)], 0, false, '2027-01-08'],
    ['partly right', [on('2027-01-01', 'partly')], 0, false, '2027-01-08'],
    ['right and sure', [on('2027-01-01', 'right', 70)], 1, true, '2027-01-08'],
    [
      'right again too soon',
      [on('2027-01-01', 'right'), on('2027-01-07', 'right')],
      1,
      true,
      '2027-01-08',
    ],
    [
      'right again a week later',
      [on('2027-01-01', 'right'), on('2027-01-08', 'right')],
      2,
      true,
      '2027-02-07',
    ],
    [
      'right a third time',
      [on('2027-01-01', 'right'), on('2027-01-08', 'right'), on('2027-02-07', 'right')],
      3,
      true,
      '2027-05-08',
    ],
    [
      'partly right between two right answers',
      [on('2027-01-01', 'right'), on('2027-01-08', 'partly'), on('2027-01-15', 'right')],
      2,
      true,
      '2027-02-14',
    ],
    [
      'wrong after being solid',
      [on('2027-01-01', 'right'), on('2027-01-08', 'right'), on('2027-02-07', 'wrong', 20)],
      0,
      true,
      '2027-02-14',
    ],
    ['wrong and sure', [on('2027-01-01', 'wrong', 70)], 0, false, '2027-01-04'],
    [
      'right after a wrong answer',
      [on('2027-01-01', 'right'), on('2027-01-08', 'wrong'), on('2027-01-11', 'right')],
      1,
      true,
      '2027-01-18',
    ],
    [
      'right and wrong in one lesson',
      [on('2027-01-01', 'right'), on('2027-01-01', 'wrong', 40)],
      0,
      false,
      '2027-01-08',
    ],
  ])('%s', (_, evidence, rights, opened, due) => {
    const progress = progressOf(evidence);
    expect(progress).toMatchObject({ rights, opened });
    expect(progress.reviewDue?.toISOString().slice(0, 10)).toBe(due);
  });

  it('counts a week in days, not hours', () => {
    const early = { ...on('2027-01-08', 'right'), answeredUtc: new Date('2027-01-08T06:45:00Z') };
    expect(progressOf([on('2027-01-01', 'right'), early]).rights).toBe(2);
  });
});

describe('toTopicMap', () => {
  it('works out status, what is open, the unit and open quizzes', () => {
    const unit = {
      id: 'u1',
      userId: 'learner',
      name: 'Loops at work',
      subject: 'Systems',
      outcome: 'Spot them',
      task: 'Draw one',
      createdUtc: new Date(),
      finishedUtc: null,
    };
    const map: StoredMap = {
      topics: [
        { ...topic('loops'), unitId: 'u1' },
        { ...topic('delays'), unitId: 'u1' },
        { ...topic('leverage'), unitId: 'finished' },
        topic('stocks'),
        topic('limits'),
      ],
      links: [
        { from: 'loops', to: 'delays' },
        { from: 'delays', to: 'leverage' },
        { from: 'stocks', to: 'limits' },
      ],
      units: [unit],
      evidence: [
        answer('a', 'right', 90),
        answer('b', 'right', 90, 'stocks'),
        answer('c', 'right', 90, 'loops', '2027-01-09'),
        answer('d', 'wrong', 90, 'stocks', '2027-01-10'),
      ],
      written: [
        { id: 'l1', kind: 'lesson', topicId: 'delays', answered: false },
        { id: 'z1', kind: 'quiz', topicId: 'limits', answered: false },
        { id: 'z2', kind: 'quiz', topicId: 'loops', answered: true },
      ],
    };
    const { topics, units } = toTopicMap(map);
    expect(topics).toMatchObject([
      { id: 'loops', status: 'solid', open: true, openQuizId: undefined },
      { id: 'delays', status: 'learning', open: true, reviewDueUtc: undefined },
      { id: 'leverage', status: 'new', open: false },
      { id: 'stocks', status: 'learning', reviewDueUtc: '2027-01-13T10:00:00.000Z' },
      { id: 'limits', status: 'new', open: true, openQuizId: 'z1' },
    ]);
    expect(units).toEqual([
      {
        id: 'u1',
        name: 'Loops at work',
        subject: 'Systems',
        outcome: 'Spot them',
        task: 'Draw one',
        topicIds: ['loops', 'delays'],
      },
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
    const added = { id: 'd', name: 'D', summary: 'D', subject: 'X', area: 'X' };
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

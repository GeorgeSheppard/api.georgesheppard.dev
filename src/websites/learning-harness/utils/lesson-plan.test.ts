import { describe, expect, it } from 'vitest';
import type { Subject } from '@core/types/lesson.js';
import type { Topic, TopicMap } from '../schemas.js';
import { EarlierLesson, planLesson } from './lesson-plan.js';

const now = new Date('2027-01-20T06:30:00Z');

const topic = (id: string, more: Partial<Topic> = {}): Topic => ({
  id,
  name: id,
  summary: id,
  area: 'Systems',
  status: 'new',
  open: true,
  lessonRequested: false,
  quizRequested: false,
  evidence: [],
  ...more,
});
const learned = (id: string, due: string) =>
  topic(id, { status: 'ready', reviewDueUtc: `${due}T20:00:00.000Z` });
const unitOf = (area: string, topicIds: string[]) => ({
  id: `${area} unit`,
  name: 'Unit',
  area,
  outcome: 'Do it',
  task: 'Make it',
  topicIds,
});
const mapOf = (topics: Topic[], unitTopics?: string[]): TopicMap => ({
  topics,
  links: [],
  units: unitTopics ? [unitOf('Systems', unitTopics)] : [],
});

const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const after = (...purposes: EarlierLesson['purpose'][]) =>
  purposes.map((purpose, index) => ({
    purpose,
    topicId: null,
    createdUtc: daysAgo(index + 1),
  }));

const often: Subject = { name: 'Systems', frequency: 'often' };
const plan = (map: TopicMap, earlier: EarlierLesson[], on = now) =>
  planLesson(map, [often], earlier, on);

describe('planLesson', () => {
  const ahead = [topic('next'), topic('closed', { open: false }), topic('elsewhere')];

  it('teaches from the unit first, then from the rest of the map', () => {
    expect(plan(mapOf(ahead, ['next', 'closed']), [], now)).toEqual({
      purpose: 'new-topic',
      topicIds: ['next'],
      reviewTopicIds: [],
      subject: 'Systems',
    });
    expect(plan(mapOf(ahead, ['closed']), after('new-topic'), now).topicIds).toEqual([
      'next',
      'elsewhere',
    ]);
  });

  it('settles into three new, three review and one apply', () => {
    const map = mapOf([...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-24')]);
    const earlier: EarlierLesson[] = [];
    for (let day = 14; day > 0; day--) {
      const { purpose } = plan(map, earlier, daysAgo(day));
      earlier.unshift({ purpose, topicId: null, createdUtc: daysAgo(day) });
    }
    const week = ['new-topic', 'review', 'new-topic', 'review', 'new-topic', 'review', 'apply'];
    expect(earlier.map(({ purpose }) => purpose).reverse()).toEqual([...week, ...week]);
  });

  it('fills extra lessons with reviews once the week has three new topics', () => {
    const map = mapOf([...ahead, learned('a', '2027-01-25')]);
    const earlier = after('review', 'new-topic', 'review', 'new-topic', 'new-topic', 'review');
    expect(plan(map, earlier, now).purpose).toBe('review');
    expect(plan(map, earlier.slice(0, 4), now).purpose).toBe('new-topic');
    const lastWeek = earlier.map((lesson) => ({ ...lesson, createdUtc: daysAgo(7) }));
    expect(plan(map, lastWeek, now).purpose).toBe('new-topic');
  });

  it('reviews what is due today, most overdue first, or looks back when nothing is', () => {
    const topics = [
      learned('later', '2027-01-21'),
      learned('today', '2027-01-20'),
      learned('overdue', '2027-01-02'),
      learned('much-later', '2027-03-01'),
      learned('yesterday', '2027-01-19'),
    ];
    expect(plan(mapOf(topics), after(null), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['overdue', 'yesterday', 'today'],
    });
    expect(plan(mapOf([topics[0], topics[3]]), after(null), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['later', 'much-later'],
    });
  });

  it('puts reviews before new topics when they fall behind', () => {
    const due = ['a', 'b', 'c', 'd', 'e'].map((id) => learned(id, '2027-01-10'));
    expect(plan(mapOf([...ahead, ...due]), after('review'), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['a', 'b', 'c', 'd'],
    });
    expect(plan(mapOf([...ahead, ...due.slice(1)]), after('review'), now)).toMatchObject({
      purpose: 'new-topic',
      reviewTopicIds: ['b', 'c'],
    });
  });

  it('ends the unit with its task as soon as every topic in it is learned', () => {
    const map = mapOf(
      [...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-25')],
      ['a', 'b']
    );
    expect(plan(map, after('new-topic'), now)).toEqual({
      purpose: 'apply',
      topicIds: ['a', 'b'],
      reviewTopicIds: [],
      finishesUnitId: 'Systems unit',
    });
  });

  it('teaches a requested topic next whatever the pattern says', () => {
    const map = mapOf([
      learned('a', '2027-01-01'),
      topic('asked', { lessonRequested: true, open: false }),
    ]);
    expect(plan(map, after('new-topic'), now)).toMatchObject({
      purpose: 'new-topic',
      topicIds: ['asked'],
      reviewTopicIds: ['a'],
    });
  });

  it('shares new topics out between subjects, and leaves paused ones alone', () => {
    const areas = { a: 'Agents', b: 'Product', c: 'Maths', d: 'Chess' };
    const map: TopicMap = {
      ...mapOf(Object.entries(areas).map(([id, area]) => topic(id, { area }))),
      units: [unitOf('Agents', ['a'])],
    };
    const subjects: Subject[] = [
      { name: 'Agents', frequency: 'often' },
      { name: 'Product', frequency: 'sometimes' },
      { name: 'Maths', frequency: 'rarely' },
      { name: 'Chess', frequency: 'paused' },
    ];
    const earlier: EarlierLesson[] = [];
    for (let day = 24; day > 0; day -= 2) {
      const { subject, topicIds } = planLesson(map, subjects, earlier, daysAgo(day));
      expect(topicIds).toHaveLength(1);
      expect(map.topics.find(({ id }) => id === topicIds[0])?.area).toBe(subject);
      earlier.unshift({ purpose: 'new-topic', topicId: topicIds[0], createdUtc: daysAgo(day) });
    }
    const times = (id: string) => earlier.filter(({ topicId }) => topicId === id).length;
    expect([times('a'), times('b'), times('c'), times('d')]).toEqual([6, 4, 2, 0]);
  });

  it('picks a subject with no topics yet, so that a unit is planned for it', () => {
    const subjects: Subject[] = [often, { name: 'Chess', frequency: 'often' }];
    const earlier = [{ purpose: 'new-topic' as const, topicId: 'next', createdUtc: daysAgo(2) }];
    expect(planLesson(mapOf(ahead, ['next']), subjects, earlier, now)).toMatchObject({
      subject: 'Chess',
      topicIds: [],
    });
  });

  it('only reviews when every subject is paused', () => {
    const subjects: Subject[] = [{ ...often, frequency: 'paused' }];
    const map = mapOf([...ahead, learned('a', '2027-03-01')]);
    expect(planLesson(map, subjects, after('review'), now).purpose).toBe('review');
  });
});

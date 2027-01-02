import { describe, expect, it } from 'vitest';
import type { Topic, TopicMap } from '../schemas.js';
import { EarlierLesson, planLesson } from './lesson-plan.js';

const now = new Date('2027-01-20T06:30:00Z');

const topic = (id: string, more: Partial<Topic> = {}): Topic => ({
  id,
  name: id,
  summary: id,
  subject: 'Systems',
  area: 'Loops',
  status: 'new',
  open: true,
  lessonRequested: false,
  quizRequested: false,
  evidence: [],
  ...more,
});
const learned = (id: string, due: string) =>
  topic(id, { status: 'ready', reviewDueUtc: `${due}T20:00:00.000Z` });
const unitOf = (topicIds: string[]) => ({
  id: 'unit',
  name: 'Unit',
  subject: 'Systems',
  outcome: 'Do it',
  task: 'Make it',
  topicIds,
});
const mapOf = (topics: Topic[], unitTopics?: string[]): TopicMap => ({
  topics,
  links: [],
  units: unitTopics ? [unitOf(unitTopics)] : [],
});

const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const after = (...purposes: EarlierLesson['purpose'][]) =>
  purposes.map((purpose, index) => ({
    purpose,
    createdUtc: daysAgo(index + 1),
  }));

const plan = (map: TopicMap, earlier: EarlierLesson[], on = now, lessonsPerWeek = 7) =>
  planLesson(map, { name: 'Systems', lessonsPerWeek }, earlier, on);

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
      earlier.unshift({ purpose, createdUtc: daysAgo(day) });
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
      subject: 'Systems',
      topicIds: ['a', 'b'],
      reviewTopicIds: [],
      finishesUnitId: 'unit',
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

  it('alternates in a subject with one lesson a week', () => {
    const map = mapOf([...ahead, learned('a', '2027-03-01')]);
    const weeksAgo = (purpose: EarlierLesson['purpose']) => [{ purpose, createdUtc: daysAgo(7) }];
    expect(plan(map, weeksAgo('new-topic'), now, 1).purpose).toBe('review');
    expect(plan(map, weeksAgo('review'), now, 1).purpose).toBe('new-topic');
  });

  it('leaves the topic open when the subject has none to teach', () => {
    expect(plan(mapOf([]), [])).toMatchObject({ purpose: 'new-topic', topicIds: [] });
  });
});

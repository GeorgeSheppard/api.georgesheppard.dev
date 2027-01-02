import { describe, expect, it } from 'vitest';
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
const mapOf = (topics: Topic[], unitTopics?: string[]): TopicMap => ({
  topics,
  links: [],
  unit: unitTopics && { name: 'Unit', outcome: 'Do it', task: 'Make it', topicIds: unitTopics },
});

const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const after = (...purposes: EarlierLesson['purpose'][]) =>
  purposes.map((purpose, index) => ({ purpose, createdUtc: daysAgo(index + 1) }));

describe('planLesson', () => {
  const ahead = [topic('next'), topic('closed', { open: false }), topic('elsewhere')];

  it('teaches from the unit first, then from the rest of the map', () => {
    expect(planLesson(mapOf(ahead, ['next', 'closed']), [], now)).toEqual({
      purpose: 'new-topic',
      topicIds: ['next'],
      reviewTopicIds: [],
      finishesUnit: false,
    });
    expect(planLesson(mapOf(ahead, ['closed']), after('new-topic'), now).topicIds).toEqual([
      'next',
      'elsewhere',
    ]);
  });

  it('settles into three new, three review and one apply', () => {
    const map = mapOf([...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-24')]);
    const earlier: EarlierLesson[] = [];
    for (let day = 14; day > 0; day--) {
      const { purpose } = planLesson(map, earlier, daysAgo(day));
      earlier.unshift({ purpose, createdUtc: daysAgo(day) });
    }
    const week = ['new-topic', 'review', 'new-topic', 'review', 'new-topic', 'review', 'apply'];
    expect(earlier.map(({ purpose }) => purpose).reverse()).toEqual([...week, ...week]);
  });

  it('fills extra lessons with reviews once the week has three new topics', () => {
    const map = mapOf([...ahead, learned('a', '2027-01-25')]);
    const earlier = after('review', 'new-topic', 'review', 'new-topic', 'new-topic', 'review');
    expect(planLesson(map, earlier, now).purpose).toBe('review');
    expect(planLesson(map, earlier.slice(0, 4), now).purpose).toBe('new-topic');
    const lastWeek = earlier.map((lesson) => ({ ...lesson, createdUtc: daysAgo(7) }));
    expect(planLesson(map, lastWeek, now).purpose).toBe('new-topic');
  });

  it('reviews what is due today, most overdue first, or looks back when nothing is', () => {
    const topics = [
      learned('later', '2027-01-21'),
      learned('today', '2027-01-20'),
      learned('overdue', '2027-01-02'),
      learned('much-later', '2027-03-01'),
      learned('yesterday', '2027-01-19'),
    ];
    expect(planLesson(mapOf(topics), after(null), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['overdue', 'yesterday', 'today'],
    });
    expect(planLesson(mapOf([topics[0], topics[3]]), after(null), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['later', 'much-later'],
    });
  });

  it('puts reviews before new topics when they fall behind', () => {
    const due = ['a', 'b', 'c', 'd', 'e'].map((id) => learned(id, '2027-01-10'));
    expect(planLesson(mapOf([...ahead, ...due]), after('review'), now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['a', 'b', 'c', 'd'],
    });
    expect(planLesson(mapOf([...ahead, ...due.slice(1)]), after('review'), now)).toMatchObject({
      purpose: 'new-topic',
      reviewTopicIds: ['b', 'c'],
    });
  });

  it('ends the unit with its task as soon as every topic in it is learned', () => {
    const map = mapOf(
      [...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-25')],
      ['a', 'b']
    );
    expect(planLesson(map, after('new-topic'), now)).toEqual({
      purpose: 'apply',
      topicIds: ['a', 'b'],
      reviewTopicIds: [],
      finishesUnit: true,
    });
  });

  it('teaches a requested topic next whatever the pattern says', () => {
    const map = mapOf([
      learned('a', '2027-01-01'),
      topic('asked', { lessonRequested: true, open: false }),
    ]);
    expect(planLesson(map, after('new-topic'), now)).toMatchObject({
      purpose: 'new-topic',
      topicIds: ['asked'],
      reviewTopicIds: ['a'],
    });
  });
});

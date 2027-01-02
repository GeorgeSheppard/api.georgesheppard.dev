import { describe, expect, it } from 'vitest';
import type { LessonPurpose } from '@core/types/lesson.js';
import type { Topic, TopicMap } from '../schemas.js';
import { planLesson } from './lesson-plan.js';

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

describe('planLesson', () => {
  const ahead = [topic('next'), topic('closed', { open: false }), topic('elsewhere')];

  it('teaches from the unit first, then from the rest of the map', () => {
    expect(planLesson(mapOf(ahead, ['next', 'closed']), [], now)).toEqual({
      purpose: 'new-topic',
      topicIds: ['next'],
      reviewTopicIds: [],
      finishesUnit: false,
    });
    expect(planLesson(mapOf(ahead, ['closed']), ['new-topic'], now).topicIds).toEqual([
      'next',
      'elsewhere',
    ]);
  });

  it('settles into three new, three review and one apply', () => {
    const map = mapOf([...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-24')]);
    const earlier: LessonPurpose[] = [];
    for (let day = 0; day < 14; day++) earlier.unshift(planLesson(map, earlier, now).purpose);
    const week = ['new-topic', 'review', 'new-topic', 'review', 'new-topic', 'review', 'apply'];
    expect(earlier.reverse()).toEqual([...week, ...week]);
  });

  it('reviews what is due today, most overdue first, or looks back when nothing is', () => {
    const topics = [
      learned('later', '2027-01-21'),
      learned('today', '2027-01-20'),
      learned('overdue', '2027-01-02'),
      learned('much-later', '2027-03-01'),
      learned('yesterday', '2027-01-19'),
    ];
    expect(planLesson(mapOf(topics), [null], now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['overdue', 'yesterday', 'today'],
    });
    expect(planLesson(mapOf([topics[0], topics[3]]), [null], now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['later', 'much-later'],
    });
  });

  it('puts reviews before new topics when they fall behind', () => {
    const due = ['a', 'b', 'c', 'd', 'e'].map((id) => learned(id, '2027-01-10'));
    expect(planLesson(mapOf([...ahead, ...due]), ['review'], now)).toMatchObject({
      purpose: 'review',
      reviewTopicIds: ['a', 'b', 'c', 'd'],
    });
    expect(planLesson(mapOf([...ahead, ...due.slice(1)]), ['review'], now)).toMatchObject({
      purpose: 'new-topic',
      reviewTopicIds: ['b', 'c'],
    });
  });

  it('ends the unit with its task as soon as every topic in it is learned', () => {
    const map = mapOf(
      [...ahead, learned('a', '2027-01-25'), learned('b', '2027-01-25')],
      ['a', 'b']
    );
    expect(planLesson(map, ['new-topic'], now)).toEqual({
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
    expect(planLesson(map, ['new-topic'], now)).toMatchObject({
      purpose: 'new-topic',
      topicIds: ['asked'],
      reviewTopicIds: ['a'],
    });
  });
});

import { z } from 'zod';
import { logger } from '@core/telemetry/logger.js';
import type { Subject } from '@core/types/lesson.js';
import type { Preferences } from '../endpoints/preferences/preferences.js';
import { findFinishedUnits, insertUnit, saveMapChange, StoredMap } from '../queries/topics.js';
import { Lesson, UnitSchema } from '../schemas.js';
import { isLearned } from '../utils/lesson-plan.js';
import { cleanMapChange, inSubject, toTopicMap } from '../utils/topic-map.js';
import {
  focusOn,
  LESSON_MODEL,
  MAP,
  MapChangeSchema,
  PURPOSE,
  Run,
  TUTOR,
  withSubject,
} from './shared.js';

const LONG_UNIT_LESSONS_PER_WEEK = 5;

export const UNIT_PROMPT = `${TUTOR} It holds their preferences, the map of topics, the units they have finished, their recent lessons, newest first, and the "subject" and "size" of the unit to plan.

${MAP}

${PURPOSE}

Plan their next unit in that subject: a few weeks that end in something real they make or decide.
- Start from the outcome, something they want to be able to do. Then write the task that would prove it, such as a one-page plan for a real decision of their own. Then choose only the topics that the task needs.
- The task must fit one lesson's quiz, answered in writing. It should use their real work or life where the preferences allow.
- Choose as many topics as "size" says, all from the subject. They should be topics that are "new" or "learning", with everything they build on either in the unit or already "ready" or "solid". Include any that answers have shown to be weak.
- Use the map as it is where you can. Add topics or change links in mapChange only when the task needs it or the answers show that the map is wrong. Every new topic belongs to the subject: reuse its areas where one fits. Never make a loop.
- "task" is one or two sentences, written to the learner.`;

export const UnitPlanSchema = z.object({
  unit: UnitSchema.omit({ id: true, subject: true }).extend({
    topicIds: z.array(z.string()).min(1).max(8),
  }),
  mapChange: MapChangeSchema,
});

export type UnitPlan = z.infer<typeof UnitPlanSchema>;

/** Plans the next few weeks of a subject: an outcome, a real task that proves it, and the topics it needs. */
export async function planUnit(
  { db, generator, userId }: Run,
  preferences: Preferences,
  stored: StoredMap,
  history: Lesson[],
  { name: subject, lessonsPerWeek }: Subject
): Promise<void> {
  const topicMap = toTopicMap(stored);
  const { unit, mapChange } = await generator.generate({
    model: LESSON_MODEL,
    system: UNIT_PROMPT,
    prompt: JSON.stringify({
      subject,
      size:
        lessonsPerWeek < LONG_UNIT_LESSONS_PER_WEEK
          ? 'three to five topics'
          : 'five to eight topics',
      preferences,
      map: focusOn(topicMap, subject),
      finishedUnits: (await findFinishedUnits(db, userId)).map(({ name, outcome, task }) => ({
        name,
        outcome,
        task,
      })),
      lessons: history,
    }),
    schema: UnitPlanSchema,
  });
  const change = cleanMapChange(stored, withSubject(mapChange, subject));
  const taken = topicMap.units.flatMap(({ topicIds }) => topicIds);
  const toLearn = [
    ...inSubject(topicMap, subject).topics.filter(
      (topic) => !isLearned(topic) && !taken.includes(topic.id)
    ),
    ...change.topics,
  ];
  const topicIds = unit.topicIds.filter((topicId) => toLearn.some(({ id }) => id === topicId));

  await db.transaction(async (tx) => {
    await saveMapChange(tx, userId, change);
    if (topicIds.length) await insertUnit(tx, userId, { ...unit, subject, topicIds });
    else logger.warn(`Unit planned without anything left to learn: ${unit.name}`);
  });
}

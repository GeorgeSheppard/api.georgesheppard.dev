import { logger } from '@core/telemetry/logger.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import type { Preferences } from '../endpoints/preferences/preferences.js';
import { setExtraLessonRequested } from '../queries/delivery.js';
import { findLessonHistory } from '../queries/lessons.js';
import { findStoredMap, finishUnit, saveMapChange, setLessonRequested } from '../queries/topics.js';
import { deliverLesson } from '../utils/deliver-lesson.js';
import { planLesson } from '../utils/lesson-plan.js';
import { cleanMapChange, inSubject, toTopicMap } from '../utils/topic-map.js';
import { checkLesson } from './check-lesson.js';
import type { LessonChoice } from './choose-lesson.js';
import { illustrate } from './draw-diagram.js';
import { planUnit } from './plan-unit.js';
import { forTutor, Run, withSubject, WRITTEN_BY } from './shared.js';
import { writeLesson } from './write-lesson.js';

const HISTORY_LENGTH = 20;

/** Takes one lesson from its plan to the learner's inbox: plan, write, check, draw, send. */
export async function prepareLesson(
  run: Run,
  emailClient: EmailClient,
  preferences: Preferences,
  { subject, isExtra, earlier }: LessonChoice,
  now: Date
): Promise<void> {
  const { db, generator, userId } = run;
  const history = (await findLessonHistory(db, userId, HISTORY_LENGTH, subject.name)).map(forTutor);
  let map = await findStoredMap(db, userId);
  const makePlan = () =>
    planLesson(inSubject(toTopicMap(map), subject.name), subject, earlier, now);

  let plan = makePlan();
  const hasUnit = map.units.some((unit) => unit.subject === subject.name);
  if (plan.purpose === 'new-topic' && !plan.isRequested && !hasUnit) {
    await planUnit(run, preferences, map, history, subject);
    map = await findStoredMap(db, userId);
    plan = makePlan();
  }

  const context = { plan, preferences, map: toTopicMap(map), history };
  let written = await writeLesson(run, context, now);
  let check = await checkLesson(run, context, written.lesson);
  let rewrittenFor: string[] | undefined;
  if (check.problems.length) {
    rewrittenFor = check.problems;
    written = await writeLesson(run, context, now, {
      lesson: written.lesson,
      problems: rewrittenFor,
    });
    // Sent even if problems remain, with a warning, so that a fussy check can't stop the lessons
    check = await checkLesson(run, context, written.lesson);
  }
  const { lesson, mapChange } = written;

  const change = cleanMapChange(map, withSubject(mapChange, subject.name));
  await saveMapChange(db, userId, change);
  const known = new Set([...map.topics, ...change.topics].map(({ id }) => id));
  const topicId = lesson.topicId && known.has(lesson.topicId) ? lesson.topicId : null;
  if (plan.purpose === 'new-topic' && !topicId) {
    logger.warn(`Lesson written for a topic that is not on the map: ${lesson.topicId}`);
  }

  await deliverLesson(db, emailClient, {
    userId,
    title: lesson.title,
    openingQuestions: lesson.openingQuestions,
    decision: lesson.decision,
    body: await illustrate(generator, lesson),
    questions: lesson.questions.map((question) => ({
      ...question,
      topicIds: question.topicIds.filter((id) => known.has(id)),
    })),
    topicId,
    subject: subject.name,
    extra: isExtra,
    purpose: plan.purpose,
    check: { ...check, rewrittenFor },
    mapChange:
      change.topics.length + change.addLinks.length + change.removeLinks.length ? change : null,
    writtenBy: WRITTEN_BY,
  });
  if (isExtra) await setExtraLessonRequested(db, userId, false);
  if (topicId) await setLessonRequested(db, userId, topicId, false);
  if (plan.finishesUnitId) await finishUnit(db, plan.finishesUnitId);
}

import { z } from 'zod';
import type { Subject } from '@core/types/lesson.js';
import type { Preferences } from '../endpoints/preferences/preferences.js';
import { findPlacementQuizzes, insertLesson } from '../queries/lessons.js';
import { clearPlacementRequest, findOpenPlacements } from '../queries/placement.js';
import { findStoredMap, saveMapChange } from '../queries/topics.js';
import { cleanMapChange, toTopicMap } from '../utils/topic-map.js';
import {
  focusOn,
  forTutor,
  LESSON_MODEL,
  MAP,
  MapChangeSchema,
  NewTopicSchema,
  PURPOSE,
  QUESTIONS,
  QuizQuestionSchema,
  Run,
  TUTOR,
  UNIQUE_IDS,
  withSubject,
  WRITTEN_BY,
  DecisionSchema,
  TitleSchema,
} from './shared.js';

export const PLACEMENT_PROMPT = `${TUTOR} It holds a "subject" they want to learn, the "round", their preferences, the map of topics, and their earlier placement quizzes in it, newest first, with their answers.

${MAP}

${PURPOSE}

Write a placement quiz that finds where in this subject their lessons should start. There is no lesson with it. They have not rated themselves, so work their level out from their answers. Anything the preferences say about what they know is a hint about where to look, never proof. Someone who learned it years ago may have kept the ideas and lost the methods.

Round 1 covers the subject broadly:
- First make sure the map covers the subject. It needs 12 to 20 topics that lead from a beginner's first step to what they want to be able to do, in two to five areas. Add the missing ones in mapChange. Each should take one or two short lessons.
- Include only the foundations that the later topics rest on, even ones they may know, so that the quiz can show it.
- Link a topic only to what it truly cannot be understood without, including topics in other subjects. Most topics need one or two links. Never make a loop.
- Then write 7 to 10 questions, easiest first, spread evenly from beginner to advanced and across the areas.

Round 2 follows up on their answers:
- Write 5 to 10 questions around the point where their answers went from right to wrong. Leave out what they clearly know, and what is clearly out of reach.
- Ask about topics the last quiz did not reach, and about answers that were partly right, guessed, or right without confidence.
- Change the map only when the answers show that it starts too high, too low or misses something.

Both rounds:
- Set questions in the situations they want the subject for.
- Prefer questions that need several topics at once. Name in "topicIds" every topic on the map that a right answer must show, and no others. They are judged one by one.
- A "rightAnswer" covers each of those topics.
- About a third have no options, so they have to work something out or explain their reasoning.
- They can say "I don't know this yet" to any question, so never add that as an option.
- Every question can be answered on a phone, without paper for most and without a calculator.
- Do not teach or hint. Do not repeat a question from an earlier quiz.
- Give it a short title that names the subject. In "decision", say what each part of the quiz tells you.
${QUESTIONS}`;

export const PlacementQuizSchema = z.object({
  title: TitleSchema,
  decision: DecisionSchema,
  mapChange: MapChangeSchema.extend({
    topics: z.array(NewTopicSchema).max(25).describe('Topics the subject is missing'),
  }),
  questions: z
    .array(QuizQuestionSchema.required({ topicIds: true }))
    .min(1)
    .max(20)
    .refine(...UNIQUE_IDS),
});

export type PlacementQuiz = z.infer<typeof PlacementQuizSchema>;

/** Writes the quizzes that find the learner's level in a subject, with the topics the subject needs. */
export async function writePlacementQuizzes(
  { db, generator, userId }: Run,
  preferences: Preferences,
  saved: Subject[]
): Promise<void> {
  for (const { subject, round, quiz } of await findOpenPlacements(db, userId)) {
    if (quiz) continue;
    const map = await findStoredMap(db, userId);
    const onMap = map.topics.some((topic) => topic.subject === subject);
    // Removed before its quiz was written
    if (!onMap && !saved.some(({ name }) => name === subject)) {
      await clearPlacementRequest(db, userId, subject);
      continue;
    }

    const { mapChange, questions, ...written } = await generator.generate({
      model: LESSON_MODEL,
      system: PLACEMENT_PROMPT,
      prompt: JSON.stringify({
        subject,
        round,
        preferences,
        map: focusOn(toTopicMap(map), subject),
        earlierQuizzes: (await findPlacementQuizzes(db, userId, subject)).map(forTutor),
      }),
      schema: PlacementQuizSchema,
    });
    const change = cleanMapChange(map, withSubject(mapChange, subject));
    const known = new Set([...map.topics, ...change.topics].map(({ id }) => id));
    await db.transaction(async (tx) => {
      await saveMapChange(tx, userId, change);
      await insertLesson(tx, {
        ...written,
        questions: questions.map((question) => ({
          ...question,
          topicIds: question.topicIds.filter((id) => known.has(id)),
        })),
        userId,
        kind: 'quiz',
        subject,
        placementRound: round,
        body: [],
        mapChange: change,
        writtenBy: WRITTEN_BY,
      });
      await clearPlacementRequest(tx, userId, subject);
    });
  }
}

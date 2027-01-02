import { z } from 'zod';
import { findUnmarked, updateLessonFeedback } from '../queries/lessons.js';
import { requestPlacement } from '../queries/placement.js';
import { findStoredMap, insertEvidence } from '../queries/topics.js';
import { ANSWER_RESULTS, LessonFeedbackSchema } from '../schemas.js';
import { forTutor, LESSON_MODEL, MAP, Run, TUTOR } from './shared.js';

export const MARKING_PROMPT = `${TUTOR} It holds the map of topics and the quizzes to mark, with the learner's answers, the thinking behind them and their confidence in each from 0 to 100%.

${MAP}

Return one entry in "marks" for each quiz.

Feedback:
- Say what is right, what is missing and why. Be specific to what they wrote.
- Compare confidence with correctness. High confidence in a wrong answer matters most. Low confidence in a right answer means the idea needs practice, not repetition.
- Answer every doubt or question they raise in their thinking.
- A comment on the lesson is not an answer, so it is never evidence. When a comment and its reply show that a question or its "rightAnswer" is wrong, judge by what is correct and say so.

Evidence:
- Return one entry for each topic in a question's "topicIds". When it has none, name the topic that the answer says most about, or leave the question out if none fits. Use only topic ids from the map.
- "right" means the reasoning holds, not only the chosen option. "partly" means the main idea is there with a real gap. "wrong" means the idea was missed or misused.
- Judge against the question's "rightAnswer" when it has one. An answer that misses one of its points is "partly" at most. Accept other wording, and a different answer only when it is just as sound.
- A quiz with a "placementRound" finds the learner's level in its subject. Judge each topic in a question's "topicIds" on what the answer shows of that topic, so one answer can be right on one and wrong on another. Leave out a topic that the answer says nothing about.
- An answer with "notKnown" gets no evidence. In its feedback, explain the idea in two or three sentences, without blame.
- When they say they knew something once and have forgotten it, judge what they wrote as normal and say so in the note, so that lessons can refresh it.
- Judge every quiz by the same standard, including one the learner asked for to show what they know. Do not soften a result.`;

export const MarkingSchema = z.object({
  marks: z.array(
    z.object({
      lessonId: z.string().uuid(),
      feedback: LessonFeedbackSchema,
      evidence: z.array(
        z.object({
          questionId: z.string(),
          topicId: z.string().describe('The id of a topic on the map'),
          result: z.enum(ANSWER_RESULTS),
          note: z
            .string()
            .min(1)
            .max(200)
            .describe('What the answer showed, written to the learner'),
        })
      ),
    })
  ),
});

export type Marking = z.infer<typeof MarkingSchema>;

/** Gives feedback on submitted quizzes, and stores what each answer showed about its topics. */
export async function markQuizzes({ db, generator, userId }: Run): Promise<void> {
  const toMark = (await findUnmarked(db, userId)).map(forTutor);
  if (!toMark.length) return;
  const { topics } = await findStoredMap(db, userId);
  const { marks } = await generator.generate({
    model: LESSON_MODEL,
    system: MARKING_PROMPT,
    prompt: JSON.stringify({
      topics: topics.map(({ id, name, summary, area }) => ({ id, name, summary, area })),
      quizzes: toMark,
    }),
    schema: MarkingSchema,
  });

  await db.transaction(async (tx) => {
    for (const { lessonId, feedback, evidence } of marks) {
      const quiz = toMark.find(({ id }) => id === lessonId);
      if (!quiz?.response) continue;
      const { answers } = quiz.response;
      await updateLessonFeedback(tx, lessonId, feedback);

      await insertEvidence(
        tx,
        evidence.flatMap(({ questionId, topicId, result, note }) => {
          const answer = answers.find((given) => given.questionId === questionId);
          if (!answer || answer.notKnown || !topics.some(({ id }) => id === topicId)) return [];
          const tested = quiz.questions.find(({ id }) => id === questionId)?.topicIds;
          if (tested?.length && !tested.includes(topicId)) return [];
          const { confidence } = answer;
          return [{ userId, lessonId, questionId, topicId, result, confidence, note }];
        })
      );

      // Nothing to follow up on when it is all new to them
      const knowsSome = answers.some(({ notKnown }) => !notKnown);
      if (quiz.subject && quiz.placementRound === 1 && knowsSome) {
        await requestPlacement(tx, userId, [quiz.subject], 2);
      }
    }
  });
}

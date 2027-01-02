import { z } from 'zod';
import { insertLesson } from '../queries/lessons.js';
import { clearQuizRequest, findStoredMap } from '../queries/topics.js';
import { toTopicMap } from '../utils/topic-map.js';
import {
  LESSON_MODEL,
  QUESTIONS,
  QuizQuestionSchema,
  Run,
  TUTOR,
  UNIQUE_IDS,
  WRITTEN_BY,
  DecisionSchema,
  TitleSchema,
} from './shared.js';

export const TOPIC_QUIZ_PROMPT = `${TUTOR} It holds one topic from their map, and the map around it. They say they know this topic already, so write a quiz that lets them show it. There is no lesson with it.

- Write three questions on this topic alone, covering its main idea, where it breaks down, and a mistake people often make with it. At least one has no options, so they have to explain their reasoning.
- Make them as hard as a normal lesson's quiz, and do not teach or hint.
- Do not reuse a situation from the topic's earlier evidence.
- Give it a short title that names the topic. In "decision", say what each question tests.
${QUESTIONS}`;

export const TopicQuizSchema = z.object({
  title: TitleSchema,
  decision: DecisionSchema,
  questions: z
    .array(QuizQuestionSchema.omit({ topicIds: true }))
    .min(1)
    .refine(...UNIQUE_IDS),
});

export type TopicQuiz = z.infer<typeof TopicQuizSchema>;

/** Writes the quizzes that the learner asked for, to show that they know a topic already. */
export async function writeTopicQuizzes({ db, generator, userId }: Run): Promise<void> {
  const map = toTopicMap(await findStoredMap(db, userId));
  for (const topic of map.topics.filter(({ quizRequested }) => quizRequested)) {
    const quiz = await generator.generate({
      model: LESSON_MODEL,
      system: TOPIC_QUIZ_PROMPT,
      prompt: JSON.stringify({
        topic,
        map: { ...map, topics: map.topics.map(({ id, name }) => ({ id, name })) },
      }),
      schema: TopicQuizSchema,
    });
    await db.transaction(async (tx) => {
      await insertLesson(tx, {
        ...quiz,
        questions: quiz.questions.map((question) => ({ ...question, topicIds: [topic.id] })),
        userId,
        kind: 'quiz',
        topicId: topic.id,
        subject: topic.subject,
        body: [],
        writtenBy: WRITTEN_BY,
      });
      await clearQuizRequest(tx, userId, topic.id);
    });
  }
}

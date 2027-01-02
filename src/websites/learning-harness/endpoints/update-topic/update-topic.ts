import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { requestQuiz, setLessonRequested } from '../../queries/topics.js';
import type { TopicMap } from '../../schemas.js';
import { getTopicMap } from '../get-topic-map/get-topic-map.js';

export const UpdateTopicSchema = z.object({
  lessonRequested: z
    .boolean()
    .optional()
    .describe(
      'Ask for the next lesson to be on this topic, in place of any other, or take it back'
    ),
  quizRequested: z
    .literal(true)
    .optional()
    .describe('Ask for a quiz now, to show what is already known. Ignored while one is open'),
});

export type UpdateTopic = z.infer<typeof UpdateTopicSchema>;

export async function updateTopic(
  c: ContextWithUserId,
  topicId: string,
  { lessonRequested, quizRequested }: UpdateTopic
): Promise<TopicMap | null> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');
  const topic = (await getTopicMap(c)).topics.find(({ id }) => id === topicId);
  if (!topic) return null;

  if (lessonRequested !== undefined) {
    await setLessonRequested(db, userId, topicId, lessonRequested);
  }
  if (quizRequested && !topic.quizRequested && !topic.openQuizId) {
    await requestQuiz(db, userId, topicId);
    enqueueLessonJob(c.get('queueClient'));
  }
  return getTopicMap(c);
}

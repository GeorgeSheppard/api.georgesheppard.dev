import type { ContextWithUserId } from '@core/types/context.js';
import { findStoredMap } from '../../queries/topics.js';
import type { TopicMap } from '../../schemas.js';
import { toTopicMap } from '../../utils/topic-map.js';

export async function getTopicMap(c: ContextWithUserId): Promise<TopicMap> {
  return toTopicMap(await findStoredMap(c.get('databaseClient').db, c.get('userId')));
}

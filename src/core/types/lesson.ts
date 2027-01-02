export interface LessonBlock {
  type: 'p' | 'h2' | 'li';
  text: string;
}

export interface LessonQuestion {
  id: string;
  prompt: string;
  options?: string[];
}

export interface LessonAnswer {
  questionId: string;
  choice?: string;
  text: string;
  confidence: 'Guessing' | 'Unsure' | 'Fairly sure' | 'Certain';
  unclear?: string;
}

export interface LessonFeedback {
  overall: string;
  byQuestion: Record<string, string>;
}

export type AnswerResult = 'right' | 'partly' | 'wrong';

export interface NewTopic {
  id: string;
  name: string;
  summary: string;
  area: string;
}

/** "to" builds on "from" */
export interface TopicLink {
  from: string;
  to: string;
}

export interface MapChange {
  topics: NewTopic[];
  addLinks: TopicLink[];
  removeLinks: TopicLink[];
  reason: string;
}

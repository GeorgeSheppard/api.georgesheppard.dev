export interface LessonBlock {
  type: 'p' | 'h2' | 'li' | 'diagram';
  /** The caption of a diagram */
  text: string;
  /** A diagram's picture, in base64 */
  png?: string;
}

export interface LessonQuestion {
  id: string;
  prompt: string;
  options?: string[];
  topicIds?: string[];
  rightAnswer?: string;
}

export interface LessonAnswer {
  questionId: string;
  choice?: string;
  text: string;
  confidence: number;
  notKnown?: boolean;
}

export interface QuizDraft {
  answers: (Pick<LessonAnswer, 'questionId'> & Partial<LessonAnswer>)[];
  level?: string;
  nextRequest?: string;
}

export interface LessonFeedback {
  overall: string;
  byQuestion: Record<string, string>;
}

export type CommentKind = 'unclear' | 'question' | 'problem';

export interface LessonCorrection {
  blockIndex: number;
  /** The text before it was corrected */
  was: string;
}

export interface LessonCheck {
  /** What a rewrite could not fix, usually empty */
  problems: string[];
  sources: { title: string; url: string }[];
  /** Why the first version was rewritten, unset when it passed */
  rewrittenFor?: string[];
}

export type LessonPurpose = 'new-topic' | 'review' | 'apply';

export interface Subject {
  name: string;
  lessonsPerWeek: number;
}

export type AnswerResult = 'right' | 'partly' | 'wrong';

export interface NewTopic {
  id: string;
  name: string;
  summary: string;
  subject: string;
  /** The group inside the subject */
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

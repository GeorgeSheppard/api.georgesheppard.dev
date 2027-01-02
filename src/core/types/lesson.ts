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

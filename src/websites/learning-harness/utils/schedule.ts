const DAY_MS = 86_400_000;
const LESSON_TIME_MS = 6.5 * 3_600_000; // 06:30 UTC

export function latestLessonTime(now: Date): Date {
  const sinceLessonTime = (now.getTime() - LESSON_TIME_MS) % DAY_MS;
  return new Date(now.getTime() - sinceLessonTime);
}

/** Runs at every lesson time, and once straight away in case one passed while the server was down. */
export function scheduleLessons(run: () => void): () => void {
  let timer: NodeJS.Timeout;
  const runAndWait = () => {
    run();
    const now = new Date();
    timer = setTimeout(runAndWait, latestLessonTime(now).getTime() + DAY_MS - now.getTime());
  };
  runAndWait();
  return () => clearTimeout(timer);
}

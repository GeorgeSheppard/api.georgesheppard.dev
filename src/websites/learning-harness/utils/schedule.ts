const DAY_MS = 86_400_000;
const LESSON_TIME_MS = 6.5 * 3_600_000; // 06:30 UTC

export function latestLessonTime(now: Date): Date {
  const sinceLessonTime = (now.getTime() - LESSON_TIME_MS) % DAY_MS;
  return new Date(now.getTime() - sinceLessonTime);
}

/** Spreads a number of lessons a week evenly over the days, with two on a day when it is over 7. */
export function lessonsDue(perWeek: number, now: Date): number {
  const day = Math.floor((now.getTime() - LESSON_TIME_MS) / DAY_MS);
  return Math.floor(((day + 1) * perWeek) / 7) - Math.floor((day * perWeek) / 7);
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

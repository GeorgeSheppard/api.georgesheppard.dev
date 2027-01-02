# LearningHarness

A tutor that writes one learner short lessons, emails them to an e-reader, and builds each on the last quiz answers. Claude Code does the writing and judging, signed in with the learner's own plan. The website is a separate repository, [learning-harness](https://github.com/GeorgeSheppard/learning-harness).

## Where to start reading

Open `workers/lesson-worker.ts`. `processLessonJob` is the whole harness in one function, and each line in it is a step with a file of its own in `agent/`. It runs every day at 06:30 UTC, and whenever the learner sends answers, comments on a lesson or asks for something.

| Step                                         | File                               | Asks Claude |
| -------------------------------------------- | ---------------------------------- | ----------- |
| 1. Reply to comments, and correct the lesson | `agent/reply-to-comments.ts`       | Yes         |
| 2. Mark answers and store them as evidence   | `agent/mark-quizzes.ts`            | Yes         |
| 3. Write quizzes on topics they know already | `agent/write-topic-quizzes.ts`     | Yes         |
| 4. Write quizzes that find their level       | `agent/write-placement-quizzes.ts` | Yes         |
| 5. Choose a subject, or stop for now         | `agent/choose-lesson.ts`           | No          |
| 6. Take one lesson from plan to inbox        | `agent/prepare-lesson.ts`          | See below   |

Steps 5 and 6 repeat until no lesson is due. Each step saves its result, so a job that fails is run again and carries on where it stopped.

`prepareLesson` in step 6:

1. `utils/lesson-plan.ts` decides whether to teach something new, review or apply, by fixed rules.
2. `agent/plan-unit.ts` plans the subject's next few weeks, when there is no unfinished plan.
3. `agent/write-lesson.ts` writes the lesson and its quiz.
4. `agent/check-lesson.ts` has a second reader look for mistakes. If it finds any, the lesson is written again once.
5. `agent/draw-diagram.ts` draws a diagram if the lesson asks for one, and looks at the picture.
6. `utils/deliver-lesson.ts` stores the lesson and emails it.

## What Claude decides, and what it doesn't

Claude writes lessons and quizzes, judges each answer as right, partly right or wrong, and suggests changes to the topic map. Fixed rules decide the rest, so that they can be tested and explained:

- **What counts as learned:** `progressOf` in `utils/topic-map.ts`. One right answer with at least 70% confidence makes a topic "ready", and another at least a week later makes it "solid". A wrong answer takes it back to "learning". Nothing stores a status: it is worked out from the evidence each time.
- **When to review:** the same function, after 7, 30 and then 90 days.
- **What kind of lesson comes next:** `planLesson` in `utils/lesson-plan.ts`. Of 7 lessons, 3 are new, 3 review and 1 applies.
- **Which subject comes next:** `nextSubject` in `utils/subjects.ts`, from the number of lessons a week the learner chose.
- **What may change on the map:** `cleanMapChange` in `utils/topic-map.ts` drops unknown topics and loops.

## A file in `agent/`

Most hold three things, top to bottom: the prompt, the schema Claude's answer must match, and the function that gathers the input and saves the result. What several prompts share is in `agent/shared.ts`. Raise `PROMPT_VERSION` there when a prompt or its input changes. It is stored with each lesson.

`ClaudeCodeClient` in `src/core/utils/claude-code-client.ts` runs the command line tool and logs what each call would have cost.

## The rest

- `endpoints/`, `definitions.ts` and `index.ts`: the HTTP API for the website, and read-only MCP tools. Endpoints never call Claude. They store the request and put a job on the queue.
- `queries/`: everything that touches the database. The tables are in `src/core/database/schema/learning-harness.schema.ts`.
- `schemas.ts`: the shape of everything the API returns.
- `views/lesson-email.ts`: the email.
- `src/core/queue/worker.ts`: starts the schedule and runs the jobs one at a time.

## Test it

`workers/lesson-worker.integration.test.ts` runs the whole job against a real database with a stand-in for Claude. Its test names say what the harness promises.

```sh
pnpm test
pnpm exec vitest run --project integration:learning-harness
```

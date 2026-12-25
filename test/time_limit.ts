// Ends a file of unit tests that hangs. Node's own --test-timeout can't: an endless loop never lets its timer run. So a second thread looks at the time, and ends the
// whole process. `npm test` loads this before every file (scripts/unit-tests.ts).
import { writeSync } from "node:fs";
import { isMainThread, Worker, workerData } from "node:worker_threads";

/** Of processor time: a busy machine doesn't matter. The same limit as that of the comparison tests (decomp repo, tools/port/time_limit.py). */
const MINUTES = Number(process.env.UW2_TEST_MINUTES) || 10;
const LOOK_EVERY_MS = 1000;

/** What the second thread gets, so that it isn't taken for a thread of a test. */
interface Watched {
    readonly testFile: string;
}

if (process.env.NODE_TEST_CONTEXT) { // else it's the runner
    if (isMainThread) {
        new Worker(new URL(import.meta.url), { workerData: { testFile: process.argv[1] ?? "?" } satisfies Watched }).unref();
    } else if ((workerData as Partial<Watched> | null)?.testFile) {
        watch(workerData as Watched);
    }
}

function watch({ testFile }: Watched): void {
    const began = performance.now();
    setInterval(() => {
        const { user, system } = process.cpuUsage(), worked = (user + system) / 60e6, took = (performance.now() - began) / 60e3;
        if (worked > MINUTES || took > 3 * MINUTES) {
            writeSync(2, `STOPPED by the time limit, after ${worked.toFixed(1)} minutes of processor time and ${took.toFixed(1)} by the clock: ${testFile}\n`);
            process.kill(process.pid, "SIGKILL");
        }
    }, LOOK_EVERY_MS);
}

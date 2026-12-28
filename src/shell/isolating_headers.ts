// The two headers that isolate a page from others (cross-origin isolation). Only then browsers give it memory that it shares with its Worker, and the game can't run without.
// Our service worker adds them (service_worker.ts), or the server sends them itself (scripts/serve.ts).

export const ISOLATING: Readonly<Record<string, string>> = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
};

/** The page itself (also in a frame) and the scripts of its Workers: a Worker without them can't be started from an isolated page. Everything else of our own origin does without. */
export const needsHeaders = ({ mode, destination }: Pick<Request, "mode" | "destination">): boolean => mode === "navigate" || destination === "worker";

/** The same answer with the headers. An answer that sends the browser to another address stays as it is: it can't be copied, and the browser asks again there. */
export function withHeaders(answer: Response): Response {
    if (answer.type === "opaqueredirect" || answer.type === "error") {
        return answer;
    }
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(ISOLATING)) {
        headers.set(name, value);
    }
    return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
}

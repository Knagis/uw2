// The page's service worker: it stands between the page and the server and adds two headers to the page's own files (isolating_headers.ts), so that the game runs from any server with
// https, also from one that can't send them. It keeps nothing: everything still comes from the server. isolation.ts installs it.
import { needsHeaders, withHeaders } from "./isolating_headers.ts";

// What the browser has in this thread. TypeScript's library for it doesn't go together with the page's.
interface FetchEvent extends Event {
    readonly request: Request;
    respondWith(answer: Promise<Response>): void;
}
declare function skipWaiting(): Promise<void>;

addEventListener("install", () => void skipWaiting()); // a new version doesn't wait until all tabs with the page are closed
addEventListener("fetch", (event) => {
    const { request } = event as FetchEvent;
    if (needsHeaders(request)) {
        (event as FetchEvent).respondWith(fetch(request).then(withHeaders));
    }
});

// The game needs memory that the page and its Worker share. Browsers give it only to a page that is isolated from others by two headers. If the server didn't send them, the page
// installs a service worker that adds them (service_worker.ts) and loads itself again, once: then it comes through the service worker.

/** In the history's entry of the page while it is loaded again; it works without the browser's storage, too. */
const AGAIN = "uw2: loaded again for its headers";

/** Undefined: the page is isolated. Else why it can't be, in sentences for the player. If the page has to be loaded again, there is no answer any more. */
export async function isolate(): Promise<readonly string[] | undefined> {
    const isSecondTry = history.state === AGAIN;
    if (isSecondTry) {
        history.replaceState(null, "");
    }
    if (crossOriginIsolated) {
        return undefined;
    }
    if (!isSecureContext) {
        return [`Browsers let the game run only at an address that begins with https:// or with http://localhost, and this one is ${location.origin}.`];
    }
    if (isSecondTry) {
        return ["The game needs memory that the page and its Worker share. This browser doesn't give it to the page, perhaps because it is too old, or because the page is shown inside another one."];
    }
    try {
        // also after a reload with Shift, which goes past the service worker: then it is there already
        await navigator.serviceWorker.register(/* webpackChunkName: "service_worker" */ new URL("./service_worker.ts", import.meta.url));
        await navigator.serviceWorker.ready;
    } catch (e) {
        console.warn("no service worker:", e);
        return [
            "The game needs a service worker, and this browser doesn't allow the page to have one. Perhaps cookies are blocked, or the server's certificate isn't trusted.",
            `The browser says: ${e instanceof Error ? e.message : String(e)}`,
            "The port's own server can do without: npm run dev -- --https",
        ];
    }
    history.replaceState(AGAIN, "");
    location.reload();
    return await new Promise(() => {});
}

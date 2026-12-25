// Which build of the port a program comes from. The page and its Worker must be of the same one: the server may have a new build since the page was loaded
// (decomp repo, docs/port/status.md L8), and a Worker of it would read the shared memory in another way.

/** webpack puts the number of the build here, the same in all files of one build. */
declare const __webpack_hash__: string;

/** This build of the port: another one whenever anything in the port has changed. "unbuilt" where webpack hasn't made the program, as in Node's tests. */
export const thisBuild = (): string => (typeof __webpack_hash__ === "string" ? __webpack_hash__ : "unbuilt");

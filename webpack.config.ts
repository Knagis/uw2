// webpack configuration: an HTML page as the entry, TypeScript handled by webpack itself.
// Loaded by scripts/build.ts through webpack's Node API, so webpack-cli is not needed.
import type { Configuration } from "webpack";

const config: Configuration = {
    context: import.meta.dirname,
    // Key "index" names the output page dist/index.html. Its <script src="./main.ts"> becomes the JS bundle.
    entry: {
        index: "./src/index.html",
        sound: "./src/sound.html", // jukebox: every song and sound effect
    },
    // The audio thread's file is bundled like a Worker's. (webpack's own option for this, `worklet: true`, crashes in production builds.)
    module: { parser: { javascript: { worker: ["*context.audioWorklet.addModule()", "..."] } } },
    experiments: {
        html: true, // native HTML entry (webpack >= 5.108; the default "auto" since 5.109, set explicitly for clarity)
        typescript: true, // native .ts support: types are erased, not checked (`npm run typecheck` does that)
        css: false, // no CSS processing: the inline <style> stays as written
    },
    // Workers and the audio thread each get all their code in one file: the audio thread can't load a second one.
    optimization: { splitChunks: false },
    devtool: "source-map",
    // dist/ is wiped on every build, except what scripts/build.ts copies there: the game's files and the CD soundtrack
    output: { clean: { keep: /^(game|music)[\\/]/ } },
};

export default config;

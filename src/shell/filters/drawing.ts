// Draws a picture larger than it is, on the graphics card (WebGL 2): decomp repo, docs/port/upscaling.md. A filter first makes a picture two to four times as large, in steps; then that is brought to
// the size of the screen. Without a filter every pixel stays a square.
import { HQ4X_PATTERNS, HQ4X_PICTURE } from "./hq4x/hq4x.ts";
import { MMPX } from "./mmpx.ts";
import { EVEN_SQUARES, SMOOTH } from "./shaders.ts";
import { XBR_EDGES, XBR_PICTURE } from "./xbr.ts";

export const FILTERS = ["none", "mmpx", "xbr", "hq4x"] as const;
export type Filter = typeof FILTERS[number];

/** A triangle that covers everything. */
const EVERYWHERE = `#version 300 es
void main() {
    gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1);
}`;

interface Texture {
    readonly texture: WebGLTexture;
    readonly width: number;
    readonly height: number;
}
/** One that a step draws into. */
interface Target extends Texture {
    readonly framebuffer: WebGLFramebuffer;
}
/** A step draws the picture so many times as large. Its shader gets the picture as `source`, what the step before has drawn as `before`, and the table of hq4x as `table`. */
interface Step {
    readonly shader: string;
    readonly times: number;
}
/** What each filter does, and the curve of SMOOTH with which that gets onto the canvas. */
const WORK: Readonly<Record<Exclude<Filter, "none">, { readonly steps: readonly Step[]; readonly curve: readonly [b: number, c: number] }>> = {
    mmpx: { steps: [{ shader: MMPX, times: 2 }], curve: [0.33, 0.33] },
    xbr: { steps: [{ shader: XBR_EDGES, times: 1 }, { shader: XBR_PICTURE, times: 3 }], curve: [1, 0] },
    hq4x: { steps: [{ shader: HQ4X_PATTERNS, times: 1 }, { shader: HQ4X_PICTURE, times: 4 }], curve: [1, 0] },
};

/** Draws pictures of one size on one canvas. After the browser has lost the context a new one is needed. */
export class FilterDrawing {
    readonly #gl: WebGL2RenderingContext;
    readonly #picture: Texture;
    /** By their shader. */
    readonly #programs = new Map<string, WebGLProgram>();
    readonly #targets = new Map<string, Target>();
    #table: Texture | undefined;

    public constructor(gl: WebGL2RenderingContext, width: number, height: number) {
        this.#gl = gl;
        gl.bindVertexArray(gl.createVertexArray());
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        this.#picture = this.#texture(width, height);
    }

    /** The next picture. */
    public take({ data }: ImageData): void {
        const gl = this.#gl, { texture, width, height } = this.#picture;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    }

    /** What hq4xTable returns. Without it that filter does nothing. */
    public takeTable(table: ImageBitmap): void {
        const gl = this.#gl;
        this.#table = this.#texture(table.width, table.height);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, table);
    }

    /** Draws it on the whole canvas. `water`: colours of the picture that are the sea's, as 0xRRGGBB. */
    public draw(filter: Filter, water: readonly number[] = []): void {
        const gl = this.#gl, { drawingBufferWidth, drawingBufferHeight } = gl, work = filter === "none" || (filter === "hq4x" && !this.#table) ? undefined : WORK[filter];
        let last = this.#picture;
        for (const { shader, times } of work?.steps ?? []) {
            const program = this.#use(shader), target = this.#target(shader, times);
            gl.uniform1iv(gl.getUniformLocation(program, "water"), [0, 1, 2].map((i) => water[i] ?? -1));
            [this.#picture, last, this.#table ?? last].forEach((texture, unit) => this.#put(program, unit, texture));
            this.#fill(target.framebuffer, target.width, target.height);
            last = target;
        }
        const program = this.#use(work ? SMOOTH : EVEN_SQUARES);
        gl.uniform2f(gl.getUniformLocation(program, "canvas"), drawingBufferWidth, drawingBufferHeight);
        if (work) {
            gl.uniform2f(gl.getUniformLocation(program, "curve"), ...work.curve);
        }
        this.#put(program, 0, last);
        this.#fill(null, drawingBufferWidth, drawingBufferHeight);
    }

    #fill(framebuffer: WebGLFramebuffer | null, width: number, height: number): void {
        const gl = this.#gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, width, height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /** `unit`: 0 is the shader's `source`, 1 `before`, 2 `table`. */
    #put(program: WebGLProgram, unit: number, { texture }: Texture): void {
        const gl = this.#gl;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(gl.getUniformLocation(program, ["source", "before", "table"][unit]!), unit);
        gl.activeTexture(gl.TEXTURE0);
    }

    #texture(width: number, height: number): Texture {
        const gl = this.#gl, texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        return { texture, width, height };
    }

    #target(shader: string, times: number): Target {
        const gl = this.#gl;
        let target = this.#targets.get(shader);
        if (!target) {
            target = { ...this.#texture(this.#picture.width * times, this.#picture.height * times), framebuffer: gl.createFramebuffer() };
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
            this.#targets.set(shader, target);
        }
        return target;
    }

    #use(shader: string): WebGLProgram {
        const gl = this.#gl;
        let program = this.#programs.get(shader);
        if (!program) {
            program = gl.createProgram();
            for (const [type, text] of [[gl.VERTEX_SHADER, EVERYWHERE], [gl.FRAGMENT_SHADER, shader]] as const) {
                const part = gl.createShader(type)!;
                gl.shaderSource(part, text);
                gl.compileShader(part);
                gl.attachShader(program, part);
            }
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
                const logs = gl.getAttachedShaders(program)!.map((part) => gl.getShaderInfoLog(part));
                throw new Error(`a filter for the picture: ${[...logs, gl.getProgramInfoLog(program)].join(" ")}`);
            }
            this.#programs.set(shader, program);
        }
        gl.useProgram(program);
        return program;
    }
}

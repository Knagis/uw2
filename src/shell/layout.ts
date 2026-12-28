// Where the game's picture and the page's buttons are beside each other. The picture has 40 black rows above and below, in which the buttons don't cover anything. A window that is smaller
// than the picture, as on a phone, has no room to spare: there these rows are cut off, and the buttons stand beside the picture, or above it.
import { BLACK_ROWS, HEIGHT, WIDTH } from "../game/shared/front_buffer.ts";

/** In pixels of the page. */
export interface Layout {
    /** The width of the picture, and the place of its upper left corner; of what is seen of it. */
    readonly left: number;
    readonly top: number;
    readonly width: number;
    /** The buttons stand one below the other, right of the picture. Else they are above it. */
    readonly beside: boolean;
}

/** What the buttons need: one below the other, and in a row. */
const [BUTTONS_W, BUTTONS_H] = [84, 24] as const;
/** The rows that are left. */
const ROWS = HEIGHT - 2 * BLACK_ROWS;

/** For so much room, or undefined if the whole picture has its place there. The picture gets as large as it can be with the buttons beside or above it, and stands in the middle if that leaves them their room. */
export function trimmedLayout(room: { readonly width: number; readonly height: number }): Layout | undefined {
    if (room.width >= WIDTH && room.height >= HEIGHT) {
        return undefined;
    }
    const widthIn = (width: number, height: number): number => Math.max(Math.min(width, height * WIDTH / ROWS), 0);
    const [beside, below] = [widthIn(room.width - BUTTONS_W, room.height), widthIn(room.width, room.height - BUTTONS_H)];
    const width = Math.max(beside, below), height = width * ROWS / WIDTH;
    const [left, top] = [(room.width - width) / 2, (room.height - height) / 2];
    return beside > below ? { width, beside: true, left: Math.min(left, room.width - BUTTONS_W - width), top } : { width, beside: false, left, top: Math.max(top, BUTTONS_H) };
}

/** Keeps the page's main part laid out like that, whenever its size changes. `trim`: is told whether the black rows are cut off. */
export function keepLayout(stage: HTMLElement, trim: (trimmed: boolean) => void): void {
    const lay = (): void => {
        const layout = trimmedLayout({ width: stage.clientWidth, height: stage.clientHeight });
        stage.classList.toggle("trimmed", layout !== undefined);
        stage.classList.toggle("beside", layout?.beside === true);
        if (layout) {
            stage.style.setProperty("--left", `${layout.left}px`);
            stage.style.setProperty("--top", `${layout.top}px`);
            stage.style.setProperty("--width", `${layout.width}px`);
        }
        trim(layout !== undefined);
    };
    new ResizeObserver(lay).observe(stage);
    lay();
}

// The hand on the game's picture: what the page makes of a mouse and of fingers (shell/pointer.ts). How the game takes it is in mouse.test.ts, and a real browser does it in scripts/page-test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ELSEWHERE, type Input, mousePlace } from "../src/game/shared/input_ring.ts";
import { HandOnPicture, type PointerInput, WheelNotches } from "../src/shell/pointer.ts";

/** Twice as large as the picture of 640 x 480, with its corner at 100, 50. */
const LEFT = 100, TOP = 50, SCALE = 2;

/** A page with nothing but the picture. What the game gets is in `got`. */
class Page {
    public readonly got: string[] = [];
    public playing = true;
    /** So many buttons find room. */
    public room = Infinity;
    public looks = 0;
    public readonly canvas = Object.assign(new EventTarget(), { setPointerCapture: () => {} });
    public readonly hand: HandOnPicture;
    readonly #window = new EventTarget();
    #place = ELSEWHERE;

    public constructor() {
        Object.assign(globalThis, { addEventListener: this.#window.addEventListener.bind(this.#window) });
        const pixels = {
            nearestPixel: (x: number, y: number) => ({
                x: Math.min(Math.max(Math.floor((x - LEFT) / SCALE), 0), 639), y: Math.min(Math.max(Math.floor((y - TOP) / SCALE), 0), 479),
            }),
        };
        this.hand = new HandOnPicture(this.canvas, pixels, { game: () => this.game, playing: () => this.playing, clicked: () => {}, movedTo: () => {} });
    }

    public game: PointerInput | undefined = {
        mouseTo: (place) => {
            if (place !== this.#place) {
                this.#place = place;
                this.got.push(place === ELSEWHERE ? "away" : `${place % 640} ${Math.trunc(place / 640)}`);
            }
        },
        send: (input: Input) => {
            if (this.room === 0) {
                return false;
            }
            this.room--;
            if ("wheel" in input) {
                this.got.push(`wheel ${input.wheel}`);
                return true;
            }
            assert.ok("buttons" in input && mousePlace(input.x, input.y) === this.#place, "the place comes first");
            this.got.push(`buttons ${input.buttons}`);
            return true;
        },
    };

    /** x, y: pixels of the picture. */
    public does(type: string, x: number, y: number, buttons = 0, pointerType = "mouse", pointerId = 1): void {
        const [clientX, clientY] = [LEFT + x * SCALE, TOP + y * SCALE];
        this.canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientX, clientY, screenX: clientX, screenY: clientY, buttons, pointerType, pointerId }));
    }
    public blur(): void {
        this.#window.dispatchEvent(new Event("blur"));
    }
    /** What the game has got since the last call. */
    public news(): string[] {
        return this.got.splice(0);
    }
}

test("a mouse: moving, clicking, dragging over the edge, leaving", () => {
    const page = new Page();
    page.does("pointermove", 10, 20);
    assert.deepEqual([page.news(), page.hand.isResting, page.hand.isOver], [[], true, false], "it has only been seen");
    page.does("pointermove", 11, 20);
    assert.deepEqual(page.news(), [], "the table has shaken");
    page.does("pointermove", 30, 20);
    assert.deepEqual([page.news(), page.hand.isResting, page.hand.isOver], [["30 20"], false, true]);
    page.does("pointerdown", 30, 20, 1);
    page.does("pointermove", 30, 20, 3); // the browser says it like this when another button is pressed
    page.does("pointermove", 30, 20, 2);
    page.does("pointermove", 700, -50, 2);
    page.does("pointerup", 700, -50, 0);
    page.does("pointerleave", 700, -50);
    assert.deepEqual(page.news(), ["buttons 1", "buttons 3", "buttons 2", "639 0", "buttons 0"]);
    page.hand.frame(performance.now() + 100, 0);
    assert.deepEqual([page.news(), page.hand.isOver], [[], false], "the game may still ask where that was");
    page.hand.frame(performance.now() + 400, 0);
    assert.deepEqual(page.news(), ["away"]);
    page.does("pointermove", 5, 5, 4); // the wheel means nothing
    assert.deepEqual(page.news(), ["5 5"]);
});

test("a mouse that lies there doesn't count after a key, until it has really moved", () => {
    const page = new Page();
    page.does("pointermove", 10, 20);
    page.does("pointermove", 30, 20);
    page.hand.keyPressed(false);
    page.does("pointermove", 31, 20);
    assert.deepEqual([page.news(), page.hand.isResting, page.hand.isOver], [["30 20"], true, true], "as in the original it is still where it was");
    page.does("pointermove", 32, 20);
    assert.deepEqual([page.news(), page.hand.isResting], [["32 20"], false]);
    page.hand.keyPressed(true);
    page.does("pointermove", 33, 20);
    assert.deepEqual([page.news(), page.hand.isOver], [["away"], false], "option keys_ignore_pointer");
    page.does("pointerdown", 33, 20, 1);
    page.hand.keyPressed(true); // with the other hand
    assert.deepEqual([page.news(), page.hand.isResting], [["33 20", "buttons 1"], false]);
});

test("nothing stays pressed: another window, a message, no room, another game", () => {
    const page = new Page();
    const press = (): void => {
        page.does("pointerdown", 30, 20, 1);
        assert.equal(page.news().at(-1), "buttons 1");
    };
    press();
    page.blur();
    assert.deepEqual(page.news(), ["buttons 0"]);
    press();
    page.playing = false;
    page.hand.frame(0, 0);
    assert.deepEqual(page.news(), ["buttons 0"]);
    page.does("pointerup", 30, 20, 0);
    page.does("pointerdown", 30, 20, 1);
    assert.deepEqual(page.news(), [], "a click beside the message");
    page.does("pointerup", 30, 20, 0);
    page.playing = true;
    page.room = 1;
    press();
    page.does("pointerup", 30, 20, 0);
    assert.deepEqual(page.news(), []);
    page.room = 1;
    page.hand.frame(0, 0);
    assert.deepEqual(page.news(), ["buttons 0"], "as soon as there is room");
    page.room = Infinity;
    press();
    page.game = { ...page.game! };
    page.hand.frame(0, 0);
    page.does("pointerup", 30, 20, 0);
    assert.deepEqual(page.news(), [], "the new game has never heard of the button");
});

test("fingers: tap, drag, long press, a second finger", () => {
    const page = new Page();
    const finger = (type: string, x: number, y: number, id = 1): void => page.does(type, x, y, 0, "touch", id);
    finger("pointerdown", 10, 20);
    assert.deepEqual(page.news(), ["10 20"]);
    finger("pointermove", 12, 20);
    finger("pointerup", 12, 20);
    finger("pointerleave", 12, 20);
    assert.deepEqual(page.news(), ["buttons 1", "buttons 0"], "where it was put down");

    finger("pointerdown", 40, 40);
    finger("pointermove", 50, 40);
    finger("pointermove", 60, 45);
    finger("pointerup", 60, 45);
    assert.deepEqual(page.news(), ["40 40", "buttons 1", "50 40", "60 45", "buttons 0"]);

    finger("pointerdown", 70, 70);
    page.hand.frame(performance.now() + 400, 0);
    assert.deepEqual(page.news(), ["70 70"]);
    page.hand.frame(performance.now() + 600, 0);
    finger("pointerup", 70, 70);
    assert.deepEqual(page.news(), ["buttons 2", "buttons 0"]);

    finger("pointerdown", 80, 80);
    finger("pointerdown", 90, 90, 2);
    finger("pointermove", 99, 99, 1);
    finger("pointerup", 80, 80, 1);
    finger("pointerup", 90, 90, 2);
    assert.deepEqual(page.news(), ["80 80", "buttons 2", "buttons 0"]);

    finger("pointerdown", 80, 80);
    finger("pointercancel", 80, 80);
    assert.deepEqual([page.news(), page.hand.isResting], [[], true], "the browser wanted it for itself");
});

test("a finger in the street: the hero goes at once, as long as it stays", () => {
    const page = new Page(), now = performance.now();
    page.hand.frame(now, 7); // he looks for a key
    page.does("pointerdown", 10, 20, 0, "touch");
    page.hand.frame(now + 5000, 7);
    assert.deepEqual(page.news(), ["10 20", "buttons 1"]);
    page.does("pointerup", 10, 20, 0, "touch");
    assert.deepEqual(page.news(), ["buttons 0"]);
});

test("the wheel has the hand in its middle: the game gets the corner of its picture", () => {
    const page = new Page();
    page.does("pointermove", 0, 0);
    page.does("pointermove", 300, 200);
    assert.deepEqual(page.news(), ["300 200"]);
    page.hand.frame(0, 0, 16);
    assert.deepEqual(page.news(), ["284 184"], "as soon as the game has made it a wheel");
    page.does("pointerdown", 310, 200, 1);
    page.does("pointerup", 310, 200, 0);
    page.does("pointermove", 5, 200);
    assert.deepEqual(page.news(), ["294 184", "buttons 1", "buttons 0", "0 184"]);
    page.hand.frame(0, 0, 0);
    assert.deepEqual(page.news(), ["5 200"]);
});

test("the mouse wheel: a notch for each event of a wheel, and the small steps of a trackpad add up to one", () => {
    const notches = (...events: (readonly [deltaY: number, deltaMode: number, at: number])[]): number[] => {
        const wheel = new WheelNotches();
        return events.map(([deltaY, deltaMode, at]) => wheel.add(deltaY, deltaMode, at));
    };
    assert.deepEqual(notches([100, 0, 0], [100, 0, 10], [-120, 0, 20], [3, 1, 30], [-1, 2, 40]), [1, 1, -1, 1, -1], "pixels, lines, pages");
    assert.deepEqual(notches([12, 0, 0], [12, 0, 10], [12, 0, 20], [12, 0, 30], [30, 0, 40], [30, 0, 50]), [0, 0, 0, 1, 0, 1]);
    assert.deepEqual(notches([30, 0, 0], [30, 0, 500]), [0, 0], "after a pause a new turn begins");
    assert.deepEqual(notches([30, 0, 0], [-30, 0, 10], [-30, 0, 20]), [0, 0, -1], "and when it turns the other way");
    assert.deepEqual(notches([0, 0, 0]), [0], "sideways");
});

test("the wheel goes to the game, and the page doesn't scroll; with Ctrl it zooms", () => {
    const page = new Page();
    page.hand.frame(0, 0); // the game is there
    const turn = (deltaY: number, ctrlKey = false): boolean => {
        const e = Object.assign(new Event("wheel", { cancelable: true }), { deltaY, deltaMode: 0, ctrlKey });
        page.canvas.dispatchEvent(e);
        return e.defaultPrevented;
    };
    assert.deepEqual([turn(100), turn(-100), turn(100, true), page.news()], [true, true, false, ["wheel 1", "wheel -1"]]);
    page.playing = false;
    assert.deepEqual([turn(100), page.news()], [true, []], "there is a message");
});

// Questions with YES and NO in a building. What needs no answer: vendor_says (ui/talk.ts), first_mate_says and bookkeeper_says (core/crew.ts).
import type { u16 } from "../../x86/int.ts";
import { crew_say_first_mate_first } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { NO, ui_yes_no } from "../ui/menu.ts";
import { dialog_vendor_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";

/** Whoever serves the hero asks something. True: YES. See text_print_message for `args`. */
export function vendor_asks(id: u16, ...args: number[]): boolean {
    dialog_vendor_say(id, ...args);
    return ui_yes_no() !== 0;
}

/** The first mate asks something, in a window of his own. True: YES. */
export function first_mate_asks(id: u16): boolean {
    crew_say_first_mate_first();
    text_print_message(id);
    const yes = ui_yes_no() !== 0;
    ui_window_close();
    return yes;
}

/** The same for what could be painful, in the words that `print` writes: the cursor begins at NO. */
export function first_mate_warns(print: () => void): boolean {
    crew_say_first_mate_first();
    print();
    const yes = ui_yes_no(NO) !== 0;
    ui_window_close();
    return yes;
}

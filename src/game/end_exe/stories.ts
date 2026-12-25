// The six heroes' dialogues at the end of their stories, and their epilogues (decomp repo, docs/re/open_end.md section 4). end_dialogue_scene calls
// them through the far pointers g_story_dialogues. Faces: END_PUT.DAT (end_draw_face). Catalina and Ali have no dialogue, only the epilogue.
import { EG, eg } from "../gen/end_globals.ts";
import { file_close } from "../kl/fileio/file.ts";
import { book_epilogue, end_close_windows, end_say_lower, end_say_upper, EPILOGUE_PICTURE, epilogue } from "./dialogue.ts";
import { file_open_or_exit_end } from "./main.ts";
import { endgrp_draw } from "./pictures.ts";

const JOAO = 0, OTTO = 2, ERNST = 3, PIETRO = 4;
/** The faces of the people whom the heroes meet. */
const Face = {
    duke_franco: 12, rocco: 13, gilbert: 14, king_henry: 15, paula: 16, leon_franco: 17, duchess_franco: 18, raul_franco: 19, camillo: 20,
} as const;
/** Which picture of the book is beside the epilogue: the last one, Otto's first. */
const LAST_PICTURE = 4, FIRST_PICTURE = 0;
/** Where the epilogue's lines end, and how far apart they are. */
const WIDE = 0x3B, NARROW = 0x36, ALI = 0x39;
const CLOSE = 0x12, APART = 0x14;

/** João reports to his father, the Duke, who asks Rocco about him and will make João Prime Minister. @addr END:0000:0E86 */
export function end_dialogue_joao(): void {
    end_say_lower(JOAO, EG.s_joao_1);
    end_say_upper(Face.duke_franco, EG.s_joao_2);
    end_say_lower(JOAO, EG.s_joao_3);
    end_say_upper(Face.duke_franco, EG.s_joao_4);
    end_say_lower(JOAO, EG.s_joao_5);
    end_say_upper(Face.duke_franco, EG.s_joao_6);
    end_say_upper(Face.duke_franco, EG.s_joao_7);
    end_say_lower(Face.rocco, EG.s_joao_8);
    end_say_upper(Face.duke_franco, EG.s_joao_9);
    end_say_lower(Face.rocco, EG.s_joao_10);
    end_say_upper(Face.duke_franco, EG.s_joao_11);
    end_say_upper(Face.duke_franco, EG.s_joao_12, EG.hero_given);
    end_say_upper(Face.duke_franco, EG.s_joao_13);
    end_say_lower(JOAO, EG.s_joao_14);
    end_close_windows();
    book_epilogue(LAST_PICTURE, WIDE, CLOSE, EG.s_joao_epilogue, EG.hero_given);
}

/** Catalina: only the epilogue. @addr END:0000:0FB2 */
export function end_dialogue_catalina(): void {
    book_epilogue(LAST_PICTURE, WIDE, CLOSE, EG.s_catalina_epilogue, EG.hero_given);
}

/** King Henry thanks Otto, Lord Gilbert accuses him of letting the enemy's commander go, and the King makes Otto Admiral. @addr END:0000:1006 */
export function end_dialogue_otto(): void {
    end_say_upper(Face.king_henry, EG.s_otto_1, EG.hero_given, EG.hero_family);
    end_say_lower(OTTO, EG.s_otto_2);
    end_say_lower(Face.gilbert, EG.s_otto_3);
    end_say_upper(Face.king_henry, EG.s_otto_4);
    end_say_lower(Face.gilbert, EG.s_otto_5);
    end_say_upper(Face.king_henry, EG.s_otto_6, EG.hero_given);
    end_say_lower(OTTO, EG.s_otto_7);
    end_say_upper(Face.king_henry, EG.s_otto_8);
    end_say_lower(OTTO, EG.s_otto_9);
    end_say_lower(OTTO, EG.s_otto_10);
    end_say_lower(OTTO, EG.s_otto_11);
    end_say_lower(Face.gilbert, EG.s_otto_12);
    end_say_upper(Face.king_henry, EG.s_otto_13);
    end_say_upper(Face.king_henry, EG.s_otto_14);
    end_say_lower(OTTO, EG.s_otto_15);
    end_close_windows();
    book_epilogue(FIRST_PICTURE, WIDE, CLOSE, EG.s_otto_epilogue, EG.hero_given);
}

/** The picture of Pietro's epilogue: record 5 of his book's EVENT5.DAT, which is opened for it in place of ENDGRP.DAT. */
const PIETRO_PICTURE = 5;

/**
 * Pietro returns to Duchess Franco from El Dorado with a gift for the Duke; the windows close, and Camillo brings Raul to his father Leon Franco. His
 * epilogue's picture comes from his book's file.
 * @addr END:0000:114E
 */
export function end_dialogue_pietro(): void {
    end_say_lower(PIETRO, EG.s_pietro_1, EG.hero_given, EG.hero_family);
    end_say_upper(Face.duchess_franco, EG.s_pietro_2, EG.hero_given);
    end_say_lower(PIETRO, EG.s_pietro_3);
    end_say_upper(Face.duchess_franco, EG.s_pietro_4);
    end_say_lower(PIETRO, EG.s_pietro_5);
    end_say_upper(Face.duchess_franco, EG.s_pietro_6);
    end_say_lower(PIETRO, EG.s_pietro_7);
    end_say_upper(Face.duchess_franco, EG.s_pietro_8);
    end_close_windows();
    end_say_upper(Face.leon_franco, EG.s_pietro_9);
    end_say_lower(Face.camillo, EG.s_pietro_10);
    end_say_upper(Face.leon_franco, EG.s_pietro_11);
    end_say_lower(Face.raul_franco, EG.s_pietro_12);
    end_say_upper(Face.leon_franco, EG.s_pietro_13);
    end_say_lower(PIETRO, EG.s_pietro_14);
    end_close_windows();
    file_close(eg.grp_fd);
    eg.grp_fd = file_open_or_exit_end(EG.s_event_path);
    endgrp_draw(EPILOGUE_PICTURE.x << 3, EPILOGUE_PICTURE.y, PIETRO_PICTURE);
    file_close(eg.grp_fd);
    eg.grp_fd = file_open_or_exit_end(EG.s_endgrp_path);
    epilogue(NARROW, APART, EG.s_pietro_epilogue, EG.hero_given, EG.hero_family);
}

/** Ernst has found Paula's homeland and parents, and asks her to sail with him again. @addr END:0000:12A6 */
export function end_dialogue_ernst(): void {
    end_say_lower(ERNST, EG.s_ernst_1);
    end_say_upper(Face.paula, EG.s_ernst_2, EG.hero_given);
    end_say_lower(ERNST, EG.s_ernst_3);
    end_say_upper(Face.paula, EG.s_ernst_4);
    end_say_lower(ERNST, EG.s_ernst_5);
    end_say_upper(Face.paula, EG.s_ernst_6);
    end_say_lower(ERNST, EG.s_ernst_7);
    end_say_upper(Face.paula, EG.s_ernst_8);
    end_say_lower(ERNST, EG.s_ernst_9);
    end_say_upper(Face.paula, EG.s_ernst_10);
    end_close_windows();
    book_epilogue(LAST_PICTURE, NARROW, APART, EG.s_ernst_epilogue, EG.hero_given, EG.hero_family);
}

/** Ali: only the epilogue. @addr END:0000:139F */
export function end_dialogue_ali(): void {
    book_epilogue(LAST_PICTURE, ALI, APART, EG.s_ali_epilogue, EG.hero_given);
}

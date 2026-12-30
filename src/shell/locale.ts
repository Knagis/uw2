// How the game writes times and dates goes by the browser's locale, until the player chooses something else in the settings.
import type { OptionId } from "../game/main_exe/options.ts";

/** The options of kind "format", and whether each is on for people of this locale. Undefined: that of the browser. */
const FORMATS = {
    clock_24h: (locale?: string): boolean => {
        const { hourCycle } = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions();
        return hourCycle === "h23" || hourCycle === "h24";
    },
    /** Where the year comes first, the month comes before the day, too: as in the original. */
    date_dmy: (locale?: string): boolean => {
        const parts = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts().map(({ type }) => type);
        return parts.indexOf("day") < parts.indexOf("month");
    },
} satisfies Partial<Record<OptionId, (locale?: string) => boolean>>;

export type FormatId = keyof typeof FORMATS;
export const FORMAT_OPTIONS = Object.keys(FORMATS) as FormatId[];
export const isFormat = (id: OptionId): id is FormatId => id in FORMATS;
export const isUsual = (id: FormatId, locale?: string): boolean => FORMATS[id](locale);

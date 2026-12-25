// Who does what on a ship of the hero: at the helm, on lookout, and the rest for combat. The player sets percentages. The original rounds the numbers that it shows, and everything else goes
// by the percentages, so somebody can be shown for combat who never fights. Option `crew_split_rounding`: the numbers are right, and they are what counts.
import type { Supply } from "../../gen/types.ts";
import { u16, udiv16, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";

/** Who does what on board. */
export interface AtWork {
    readonly helm: u16;
    readonly lookout: u16;
    readonly combat: u16;
}
/** The percentages that the player has set. */
export type Shares = Pick<Supply, "helm" | "lookout">;

/** How many of the sailors do something, if it's `percent` of them. */
const share = (percent: number, sailors: u16): u16 => udiv16(u16(percent * sailors), 100);

/**
 * Option `crew_split_rounding`: divides the sailors, and those who are left over when the shares are rounded down go where most was cut off; so nobody is where the share is 0 %. Not to the helm if nobody
 * is there, because such a ship can't sail. Undefined: the option is off, or the shares are more than 100 % together.
 */
export function fair_split(sailors: u16, { helm, lookout }: Shares): AtWork | undefined {
    if (!opt.crew_split_rounding || helm + lookout > 100) { // not a table size
        return undefined;
    }
    const duties = [100 - helm - lookout, lookout, helm].map((percent) => ({ men: share(percent, sailors), cut: urem16(u16(percent * sailors), 100) }));
    const [combat, look, steer] = duties as [typeof duties[0], typeof duties[0], typeof duties[0]];
    const left = u16(sailors - combat.men - look.men - steer.men);
    for (const duty of duties.filter((one) => one !== steer || steer.men > 0).sort((a, b) => b.cut - a.cut).slice(0, left)) {
        duty.men++;
    }
    return { helm: steer.men, lookout: look.men, combat: combat.men };
}

/** How many sailors are at the helm and on lookout; the rest fights. In the original that is also who is left over by rounding down, see fair_split. */
export function sailors_at_work(sailors: u16, shares: Shares): AtWork {
    const fair = fair_split(sailors, shares);
    if (fair) {
        return fair;
    }
    const [helm, lookout] = [share(shares.helm, sailors), share(shares.lookout, sailors)];
    return { helm, lookout, combat: u16(sailors - helm - lookout) };
}

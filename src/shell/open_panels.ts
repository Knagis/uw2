// Which panels of the page are open. The browser keeps that for this tab (sessionStorage), so after a reload they are open again.

export type PanelName = "settings" | "timings";

const NAME = "uw2.open";

export class OpenPanels {
    readonly #storage: Pick<Storage, "getItem" | "setItem"> | undefined;

    public constructor(storage: Pick<Storage, "getItem" | "setItem"> | undefined = tabStorage()) {
        this.#storage = storage;
    }

    /** The panels that were open when the page was left. */
    public get last(): ReadonlySet<PanelName> {
        let names: string[] = [];
        try {
            names = (this.#storage?.getItem(NAME) ?? "").split(" ");
        } catch {
        }
        return new Set((["settings", "timings"] as const).filter((name) => names.includes(name)));
    }

    /** This panel has been opened or closed. */
    public keep(name: PanelName, open: boolean): void {
        const names = new Set(this.last);
        if (open) {
            names.add(name);
        } else {
            names.delete(name);
        }
        try {
            this.#storage?.setItem(NAME, [...names].join(" "));
        } catch {
            // full or forbidden: then they are closed the next time
        }
    }
}

/** Some browser settings forbid even looking at it. */
function tabStorage(): Storage | undefined {
    try {
        return sessionStorage ?? undefined;
    } catch {
        return undefined;
    }
}

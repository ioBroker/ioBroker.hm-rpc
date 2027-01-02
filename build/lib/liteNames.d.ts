/**
 * Names and rooms from an openccu-lite system: the `common.name` of the device, channel and state objects from
 * the system's names, the rooms and functions of its taxonomy as `enum.rooms.*` and `enum.functions.*`. Written
 * as differences only, from the metadata's live copy, whenever it changes.
 */
import type { LiteNamesBack } from './liteNamesBack';
import { type EnumMembership, type NamesMode } from './lite';
/** The slice of the adapter the names need */
export interface NamesAdapter {
    namespace: string;
    log: Pick<Console, 'debug' | 'info' | 'warn' | 'error'>;
    getForeignObjectsAsync<T extends ioBroker.ObjectType>(pattern: string, type: T): ioBroker.GetObjectsPromiseTyped<T>;
    extendForeignObjectAsync(id: string, part: ioBroker.PartialObject): Promise<unknown>;
    setForeignObjectAsync(id: string, obj: ioBroker.SettableObject): Promise<unknown>;
    delForeignObjectAsync(id: string): Promise<void>;
    setTimeout(cb: () => void, timeout: number): ioBroker.Timeout | undefined;
    clearTimeout(timer: ioBroker.Timeout | undefined): void;
}
/** The slice of occulite-client's metadata copy the names read */
export interface MetaReader {
    name(ref: string): string | undefined;
    membership(ref: string, opts: {
        inherit?: boolean;
        lang?: string;
    }): {
        rooms: {
            path: string;
            name: string;
        }[];
        functions: {
            path: string;
            name: string;
        }[];
    };
    /** every node of the room tree, for the names along a path */
    rooms(opts: {
        inherit?: boolean;
        lang?: string;
    }): {
        path: string;
        name: string;
    }[];
    /** every node of the function tree */
    functions(opts: {
        inherit?: boolean;
        lang?: string;
    }): {
        path: string;
        name: string;
    }[];
}
/** How a pass fits in with the rest of the adapter */
export interface LiteNamesOptions {
    /**
     * Resolves once the removal of the objects of devices the system no longer has is through: a pass waits for it,
     * so it does not rename objects while they are deleted (a rename of a deleted id would create a new object)
     */
    settled?: () => Promise<void>;
    /** Whether the system still lists a device or channel address; a pass leaves the ones it does not alone */
    known?: (address: string) => boolean;
    /** Where the names come from (`system`); the datapoints are named with `system` only */
    names?: NamesMode;
    /** Whether the rooms and functions of the system fill the enums (true) */
    enums?: boolean;
    /** The names in ioBroker lead: needed for `names: 'iobroker'` */
    back?: LiteNamesBack;
}
/**
 * Keeps the objects of one instance named as the system names them
 */
export declare class LiteNames {
    private readonly adapter;
    private readonly meta;
    private readonly iface;
    private readonly lang;
    private readonly opts;
    private timer;
    private running;
    private again;
    /** the enums already reported as left behind, so the log names each once per run of the instance */
    private readonly reported;
    /**
     * @param adapter the adapter
     * @param meta the system's metadata, live
     * @param iface the interface of this instance
     * @param lang the language the node names are taken in
     * @param opts the cleanup to wait for and the addresses the system still lists
     */
    constructor(adapter: NamesAdapter, meta: MetaReader, iface: string, lang: string, opts?: LiteNamesOptions);
    /**
     * Applies the names soon: several changes in a row (an import, a renamed floor) become one pass
     *
     * @param delay ms to wait for more changes
     */
    schedule(delay?: number): void;
    /** Stops a scheduled pass */
    stop(): void;
    /**
     * Applies the system's names and taxonomy to every object of the instance. A pass that is asked for while
     * one runs is run after it, once.
     */
    apply(): Promise<void>;
    private pass;
    /**
     * Brings the rooms and functions in line, as ioBroker.hm-rega does with the CCU's rooms: an enum of the id
     * wanted is carried on, whoever made it (its name, icon and the members of others stay; it is marked as
     * managed from then on). A new enum gets `_` for the whitespace in its id, as admin does it; its name is set only
     * when it is created, so the user can change it. For one of the CCU's own rooms the import named in German,
     * hm-rega's enum of the key is taken when there is none of the name (`Wohnzimmer` → `enum.rooms.LivingRoom`). Only
     * the members of this instance are managed (another instance on the same system, or the user, may have added
     * others), and only in the enums this adapter manages: an enum it does not want and never managed - one made by
     * hand, or one hm-rega made for a room the system does not have - is not touched. An enum this adapter created
     * goes when it has no members left; one that stays because another adapter has members in it is named in the log,
     * once. An enum is always written whole: `extendObject` merges arrays index-wise, so
     * a shorter member list would leave the old entries behind.
     *
     * @param wantedByName enum id → name, path and the members of this instance
     * @returns how many enum objects were written or removed
     */
    private syncEnums;
}
export type { EnumMembership };

/**
 * The names in the mode in which ioBroker leads: a device or channel without a name in ioBroker takes the one of the
 * openccu-lite system; once it has a name there, changes of `common.name` are written to the system and the name in
 * ioBroker is never overwritten. The datapoints are not named in this mode.
 */
import type { NamesAdapter } from './liteNames';
/** A device or channel object of the instance */
export type NamedObject = ioBroker.DeviceObject | ioBroker.ChannelObject;
/** The slice of occulite-client's metadata the names are read from and written to */
export interface NameStore {
    name(ref: string): string | undefined;
    /** the whole document as the system holds it now */
    export(): Promise<unknown>;
    objects: {
        /** many names as one change, all or nothing */
        bulk(body: {
            set: Record<string, {
                name: string;
            }>;
        }): Promise<unknown>;
    };
}
/** How the names fit in with the connection */
export interface LiteNamesBackOptions {
    /** Whether the system is connected and lists the devices of the interface; nothing is taken or written otherwise */
    ready: () => boolean;
    /** Whether the system still lists a device or channel address */
    known: (address: string) => boolean;
    /** Whether the token may write names (`meta:write`) */
    mayWrite: () => boolean;
}
/** Why the names cannot be compared or written from the settings */
export type NamesErrorCode = 'not-connected' | 'no-access';
/** The comparison or the write asked for in the settings cannot be done, with the code the admin shows */
export declare class NamesError extends Error {
    readonly code: NamesErrorCode;
    constructor(code: NamesErrorCode);
}
/** A name to write: the object, its reference on the system and the name */
interface NameChange {
    id: string;
    ref: string;
    name: string;
}
/**
 * Takes over the name and the remembered name of an object that is written anew (a device announced again)
 *
 * @param obj the object about to be written, named by its address
 * @param obj.common its `common`
 * @param obj.common.name the name
 * @param obj.native its `native`
 * @param old the object as it is stored
 */
export declare function keepName(obj: {
    common: {
        name?: unknown;
    };
    native: object;
}, old: ioBroker.Object | null | undefined): void;
/**
 * Forgets the remembered names of an instance that is not in this mode (any more): when the mode is switched on again,
 * the names changed in between are left to the button in the settings
 *
 * @param adapter the adapter
 */
export declare function forgetNames(adapter: NamesAdapter): Promise<void>;
/**
 * The device and channel objects of the instance
 *
 * @param adapter the adapter
 */
export declare function namedObjects(adapter: NamesAdapter): Promise<NamedObject[]>;
/**
 * Keeps the system's names of the devices and channels as ioBroker has them
 */
export declare class LiteNamesBack {
    private readonly adapter;
    private readonly meta;
    private readonly iface;
    private readonly lang;
    private readonly opts;
    /** object id → the name known last: in common with the system, or found in ioBroker when the instance started */
    private readonly last;
    private warned;
    /**
     * @param adapter the adapter
     * @param meta the system's metadata
     * @param iface the interface of this instance
     * @param lang the system language, for a name with translations
     * @param opts the state of the connection
     */
    constructor(adapter: NamesAdapter, meta: NameStore, iface: string, lang: string, opts: LiteNamesBackOptions);
    /**
     * Whether a changed object needs a pass: its name is another one than the one known last. An object this adapter
     * wrote itself does not.
     *
     * @param obj the object as it is now
     */
    isChanged(obj: ioBroker.Object): boolean;
    /**
     * Takes the system's names for the objects without one and writes the names changed in ioBroker to the system
     *
     * @param objects the device and channel objects of the instance
     */
    sync(objects: NamedObject[]): Promise<void>;
    /**
     * Compares the names of all objects with the ones on the system, for the settings
     *
     * @returns how many objects have a name in ioBroker, and how many of them another one on the system
     */
    compare(): Promise<{
        total: number;
        changes: NameChange[];
    }>;
    /**
     * Writes every name of ioBroker that differs to the system, asked for in the settings
     *
     * @returns how many names were written
     */
    writeAll(): Promise<number>;
    /** Whether the token may write names; when not, the log says once what to do */
    checkAccess(): boolean;
    private warnAccess;
    /** The objects the system lists, with their reference and the name in ioBroker ('' when it is none) */
    private listed;
    private write;
    private remember;
}
export {};

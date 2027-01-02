/**
 * The names in the mode in which ioBroker leads: a device or channel without a name in ioBroker takes the one of the
 * openccu-lite system; once it has a name there, changes of `common.name` are written to the system and the name in
 * ioBroker is never overwritten. The datapoints are not named in this mode.
 */

import { nameText, refOfAddress } from './lite';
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
        bulk(body: { set: Record<string, { name: string }> }): Promise<unknown>;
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
export class NamesError extends Error {
    constructor(readonly code: NamesErrorCode) {
        super(code);
        this.name = 'NamesError';
    }
}

/**
 * What a device or channel object carries in `native`: the name ioBroker and the system had in common last. A name
 * changed while the instance was stopped is told by it at the next connect.
 */
interface NameNative {
    hmRpc?: { name?: string } | null;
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
export function keepName(
    obj: { common: { name?: unknown }; native: object },
    old: ioBroker.Object | null | undefined,
): void {
    if (old?.common?.name) {
        obj.common.name = old.common.name;
    }
    const mark = (old?.native as NameNative | undefined)?.hmRpc;
    if (mark) {
        obj.native = { ...obj.native, hmRpc: mark };
    }
}

/**
 * Forgets the remembered names of an instance that is not in this mode (any more): when the mode is switched on again,
 * the names changed in between are left to the button in the settings
 *
 * @param adapter the adapter
 */
export async function forgetNames(adapter: NamesAdapter): Promise<void> {
    for (const obj of await namedObjects(adapter)) {
        if ((obj.native as NameNative | undefined)?.hmRpc) {
            const native: NameNative = { hmRpc: null };
            await adapter.extendForeignObjectAsync(obj._id, { native });
        }
    }
}

/**
 * The device and channel objects of the instance
 *
 * @param adapter the adapter
 */
export async function namedObjects(adapter: NamesAdapter): Promise<NamedObject[]> {
    const pattern = `${adapter.namespace}.*`;
    return [
        ...Object.values(await adapter.getForeignObjectsAsync(pattern, 'device')),
        ...Object.values(await adapter.getForeignObjectsAsync(pattern, 'channel')),
    ];
}

/**
 * Keeps the system's names of the devices and channels as ioBroker has them
 */
export class LiteNamesBack {
    /** object id → the name known last: in common with the system, or found in ioBroker when the instance started */
    private readonly last = new Map<string, string>();
    private warned = false;

    /**
     * @param adapter the adapter
     * @param meta the system's metadata
     * @param iface the interface of this instance
     * @param lang the system language, for a name with translations
     * @param opts the state of the connection
     */
    constructor(
        private readonly adapter: NamesAdapter,
        private readonly meta: NameStore,
        private readonly iface: string,
        private readonly lang: string,
        private readonly opts: LiteNamesBackOptions,
    ) {}

    /**
     * Whether a changed object needs a pass: its name is another one than the one known last. An object this adapter
     * wrote itself does not.
     *
     * @param obj the object as it is now
     */
    isChanged(obj: ioBroker.Object): boolean {
        return (
            (obj.type === 'device' || obj.type === 'channel') &&
            typeof obj.native?.ADDRESS === 'string' &&
            nameText(obj.common.name, this.lang) !== this.last.get(obj._id)
        );
    }

    /**
     * Takes the system's names for the objects without one and writes the names changed in ioBroker to the system
     *
     * @param objects the device and channel objects of the instance
     */
    async sync(objects: NamedObject[]): Promise<void> {
        if (!this.opts.ready()) {
            return;
        }
        const changes: NameChange[] = [];
        let taken = 0;
        for (const { obj, address, ref, name } of this.listed(objects)) {
            const systemName = this.meta.name(ref);
            if (!name) {
                // a name with translations is left alone, also when none of them can be used
                if (systemName && systemName !== address && typeof obj.common.name !== 'object') {
                    this.last.set(obj._id, systemName);
                    await this.adapter.extendForeignObjectAsync(obj._id, {
                        common: { name: systemName },
                        native: markOf(systemName),
                    });
                    taken++;
                } else {
                    // without a name on both sides: the first one given in ioBroker is a change
                    this.last.set(obj._id, '');
                }
                continue;
            }
            const last = this.last.get(obj._id) ?? (obj.native as NameNative).hmRpc?.name;
            if (last !== undefined && last !== name) {
                changes.push({ id: obj._id, ref, name });
            } else if (systemName === name) {
                await this.remember(obj, name);
            } else if (last === undefined) {
                // never in common with the system: only a change from here on is written
                this.last.set(obj._id, name);
            }
        }
        if (taken) {
            this.adapter.log.info(`${taken} name(s) taken from the system`);
        }
        if (changes.length && this.checkAccess()) {
            try {
                await this.write(changes);
                this.adapter.log.info(`${changes.length} name(s) changed in ioBroker written to the system`);
            } catch (e: unknown) {
                // still to be written: with the next change, or at the next connect
                if (!(e instanceof NamesError)) {
                    this.adapter.log.warn(
                        `Could not write ${changes.length} name(s) to the system: ${(e as Error).message}`,
                    );
                }
            }
        }
    }

    /**
     * Compares the names of all objects with the ones on the system, for the settings
     *
     * @returns how many objects have a name in ioBroker, and how many of them another one on the system
     */
    async compare(): Promise<{ total: number; changes: NameChange[] }> {
        if (!this.opts.ready()) {
            throw new NamesError('not-connected');
        }
        // read now instead of the live copy: the numbers are what the user decides by
        const document = (await this.meta.export()) as { objects?: Record<string, { name?: string }> };
        const named = this.listed(await namedObjects(this.adapter)).filter(({ name }) => name);
        return {
            total: named.length,
            changes: named
                .filter(({ ref, name }) => document.objects?.[ref]?.name !== name)
                .map(({ obj, ref, name }) => ({ id: obj._id, ref, name })),
        };
    }

    /**
     * Writes every name of ioBroker that differs to the system, asked for in the settings
     *
     * @returns how many names were written
     */
    async writeAll(): Promise<number> {
        const { changes } = await this.compare();
        if (!this.checkAccess()) {
            throw new NamesError('no-access');
        }
        if (changes.length) {
            await this.write(changes);
            this.adapter.log.info(`${changes.length} name(s) of ioBroker written to the system`);
        }
        return changes.length;
    }

    /** Whether the token may write names; when not, the log says once what to do */
    checkAccess(): boolean {
        if (this.opts.mayWrite()) {
            return true;
        }
        this.warnAccess();
        return false;
    }

    private warnAccess(): void {
        if (!this.warned) {
            this.warned = true;
            this.adapter.log.warn(
                'The names changed in ioBroker cannot be written to the system: the token has no permission for it. Pair the instance again in its settings',
            );
        }
    }

    /** The objects the system lists, with their reference and the name in ioBroker ('' when it is none) */
    private listed(objects: NamedObject[]): { obj: NamedObject; address: string; ref: string; name: string }[] {
        const out: { obj: NamedObject; address: string; ref: string; name: string }[] = [];
        for (const obj of objects) {
            const address = obj.native?.ADDRESS as string | undefined;
            if (typeof address === 'string' && this.opts.known(address)) {
                const name = nameText(obj.common.name, this.lang);
                out.push({ obj, address, ref: refOfAddress(this.iface, address), name: name === address ? '' : name });
            }
        }
        return out;
    }

    private async write(changes: NameChange[]): Promise<void> {
        try {
            await this.meta.objects.bulk({ set: Object.fromEntries(changes.map(({ ref, name }) => [ref, { name }])) });
        } catch (e: unknown) {
            if ((e as { code?: string }).code === 'forbidden') {
                this.warnAccess();
                throw new NamesError('no-access');
            }
            throw e;
        }
        for (const { id, name } of changes) {
            this.last.set(id, name);
            await this.adapter.extendForeignObjectAsync(id, { native: markOf(name) });
        }
    }

    private async remember(obj: NamedObject, name: string): Promise<void> {
        this.last.set(obj._id, name);
        if ((obj.native as NameNative).hmRpc?.name !== name) {
            await this.adapter.extendForeignObjectAsync(obj._id, { native: markOf(name) });
        }
    }
}

/** @param name the name in common with the system */
function markOf(name: string): NameNative {
    return { hmRpc: { name } };
}

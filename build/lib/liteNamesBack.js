"use strict";
/**
 * The names in the mode in which ioBroker leads: a device or channel without a name in ioBroker takes the one of the
 * openccu-lite system; once it has a name there, changes of `common.name` are written to the system and the name in
 * ioBroker is never overwritten. The datapoints are not named in this mode.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LiteNamesBack = exports.NamesError = void 0;
exports.keepName = keepName;
exports.forgetNames = forgetNames;
exports.namedObjects = namedObjects;
const lite_1 = require("./lite");
/** The comparison or the write asked for in the settings cannot be done, with the code the admin shows */
class NamesError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
        this.name = 'NamesError';
    }
}
exports.NamesError = NamesError;
/**
 * Takes over the name and the remembered name of an object that is written anew (a device announced again)
 *
 * @param obj the object about to be written, named by its address
 * @param obj.common its `common`
 * @param obj.common.name the name
 * @param obj.native its `native`
 * @param old the object as it is stored
 */
function keepName(obj, old) {
    if (old?.common?.name) {
        obj.common.name = old.common.name;
    }
    const mark = old?.native?.hmRpc;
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
async function forgetNames(adapter) {
    for (const obj of await namedObjects(adapter)) {
        if (obj.native?.hmRpc) {
            const native = { hmRpc: null };
            await adapter.extendForeignObjectAsync(obj._id, { native });
        }
    }
}
/**
 * The device and channel objects of the instance
 *
 * @param adapter the adapter
 */
async function namedObjects(adapter) {
    const pattern = `${adapter.namespace}.*`;
    return [
        ...Object.values(await adapter.getForeignObjectsAsync(pattern, 'device')),
        ...Object.values(await adapter.getForeignObjectsAsync(pattern, 'channel')),
    ];
}
/**
 * Keeps the system's names of the devices and channels as ioBroker has them
 */
class LiteNamesBack {
    /**
     * @param adapter the adapter
     * @param meta the system's metadata
     * @param iface the interface of this instance
     * @param lang the system language, for a name with translations
     * @param opts the state of the connection
     */
    constructor(adapter, meta, iface, lang, opts) {
        this.adapter = adapter;
        this.meta = meta;
        this.iface = iface;
        this.lang = lang;
        this.opts = opts;
        /** object id → the name known last: in common with the system, or found in ioBroker when the instance started */
        this.last = new Map();
        this.warned = false;
    }
    /**
     * Whether a changed object needs a pass: its name is another one than the one known last. An object this adapter
     * wrote itself does not.
     *
     * @param obj the object as it is now
     */
    isChanged(obj) {
        return ((obj.type === 'device' || obj.type === 'channel') &&
            typeof obj.native?.ADDRESS === 'string' &&
            (0, lite_1.nameText)(obj.common.name, this.lang) !== this.last.get(obj._id));
    }
    /**
     * Takes the system's names for the objects without one and writes the names changed in ioBroker to the system
     *
     * @param objects the device and channel objects of the instance
     */
    async sync(objects) {
        if (!this.opts.ready()) {
            return;
        }
        const changes = [];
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
                }
                else {
                    // without a name on both sides: the first one given in ioBroker is a change
                    this.last.set(obj._id, '');
                }
                continue;
            }
            const last = this.last.get(obj._id) ?? obj.native.hmRpc?.name;
            if (last !== undefined && last !== name) {
                changes.push({ id: obj._id, ref, name });
            }
            else if (systemName === name) {
                await this.remember(obj, name);
            }
            else if (last === undefined) {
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
            }
            catch (e) {
                // still to be written: with the next change, or at the next connect
                if (!(e instanceof NamesError)) {
                    this.adapter.log.warn(`Could not write ${changes.length} name(s) to the system: ${e.message}`);
                }
            }
        }
    }
    /**
     * Compares the names of all objects with the ones on the system, for the settings
     *
     * @returns how many objects have a name in ioBroker, and how many of them another one on the system
     */
    async compare() {
        if (!this.opts.ready()) {
            throw new NamesError('not-connected');
        }
        // read now instead of the live copy: the numbers are what the user decides by
        const document = (await this.meta.export());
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
    async writeAll() {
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
    checkAccess() {
        if (this.opts.mayWrite()) {
            return true;
        }
        this.warnAccess();
        return false;
    }
    warnAccess() {
        if (!this.warned) {
            this.warned = true;
            this.adapter.log.warn('The names changed in ioBroker cannot be written to the system: the token has no permission for it. Pair the instance again in its settings');
        }
    }
    /** The objects the system lists, with their reference and the name in ioBroker ('' when it is none) */
    listed(objects) {
        const out = [];
        for (const obj of objects) {
            const address = obj.native?.ADDRESS;
            if (typeof address === 'string' && this.opts.known(address)) {
                const name = (0, lite_1.nameText)(obj.common.name, this.lang);
                out.push({ obj, address, ref: (0, lite_1.refOfAddress)(this.iface, address), name: name === address ? '' : name });
            }
        }
        return out;
    }
    async write(changes) {
        try {
            await this.meta.objects.bulk({ set: Object.fromEntries(changes.map(({ ref, name }) => [ref, { name }])) });
        }
        catch (e) {
            if (e.code === 'forbidden') {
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
    async remember(obj, name) {
        this.last.set(obj._id, name);
        if (obj.native.hmRpc?.name !== name) {
            await this.adapter.extendForeignObjectAsync(obj._id, { native: markOf(name) });
        }
    }
}
exports.LiteNamesBack = LiteNamesBack;
/** @param name the name in common with the system */
function markOf(name) {
    return { hmRpc: { name } };
}
//# sourceMappingURL=liteNamesBack.js.map
/*
 * Decides which states get `common.expert`: every state the type-detector does not use for a device.
 *
 * The type-detector is what visualisations, ioBroker.devices, matter, the device manager and the like see of an
 * adapter. A state it does not take into any device (DUTY_CYCLE, CONFIG_PENDING, INSTALL_TEST, ...) is of interest
 * only to someone who knows HomeMatic in depth, so admin shows it only in expert mode.
 *
 * The detection runs per channel, but sees the whole device: the type-detector looks for indicators such as
 * UNREACH, LOWBAT or RSSI_DEVICE in the device of a detected channel, and in HomeMatic they are in channel 0.
 */
import ChannelDetector, { Types } from '@iobroker/type-detector';

/**
 * Detected types that do not count as a use. `info` takes every state no other type took: its main state has no
 * role filter, so with it counted no state would ever be "unused".
 */
const NOT_A_USE: string[] = [Types.info, Types.unknown];

/** The change of `common.expert` one state needs */
export interface ExpertChange {
    /** Full ID of the state, e.g. `hm-rpc.0.0001D8A99B0815.0.DUTY_CYCLE` */
    id: string;
    /** `true`: the state gets `common.expert`, `false`: it loses it */
    expert: boolean;
}

/**
 * Splits the objects of an instance into the groups detected together: a device with its channels and states, the
 * `info` channel, or a single state at the top of the instance, like `updated`.
 *
 * @param objects all objects of the instance, keyed by their full ID
 * @param namespace the namespace of the instance, e.g. `hm-rpc.0`
 * @returns the objects of every group, keyed by the full ID of the group's top object
 */
export function groupObjects(
    objects: Record<string, ioBroker.Object>,
    namespace: string,
): Map<string, Record<string, ioBroker.Object>> {
    const groups = new Map<string, Record<string, ioBroker.Object>>();
    const prefix = `${namespace}.`;

    for (const [id, obj] of Object.entries(objects)) {
        if (!obj || !id.startsWith(prefix)) {
            continue;
        }
        const top = `${prefix}${id.substring(prefix.length).split('.')[0]}`;
        let group = groups.get(top);
        if (!group) {
            group = {};
            groups.set(top, group);
        }
        group[id] = obj;
    }

    return groups;
}

/**
 * The IDs of the states the type-detector uses in the channels of one group
 *
 * @param objects the objects of the group (see {@link groupObjects}), keyed by their full ID
 */
export function usedStateIds(objects: Record<string, ioBroker.Object>): Set<string> {
    const keys = Object.keys(objects).sort();
    // A detector caches its results per ID and the function enums of the first objects it saw, so it lives for
    // one group only
    const detector = new ChannelDetector();
    const used = new Set<string>();

    for (const id of keys) {
        if (objects[id].type !== 'channel') {
            continue;
        }
        const controls = detector.detect({
            objects,
            id,
            _keysOptional: keys,
            _keysOptionalSorted: true,
            _usedIdsOptional: [],
        });
        for (const control of controls || []) {
            if (NOT_A_USE.includes(control.type)) {
                continue;
            }
            for (const state of control.states) {
                if (state.id) {
                    used.add(state.id);
                }
            }
        }
    }

    return used;
}

/**
 * The states of one group whose `common.expert` does not match their use by the type-detector
 *
 * @param objects the objects of the group (see {@link groupObjects}), keyed by their full ID
 */
export function expertChanges(objects: Record<string, ioBroker.Object>): ExpertChange[] {
    const used = usedStateIds(objects);
    const changes: ExpertChange[] = [];

    for (const [id, obj] of Object.entries(objects)) {
        if (obj.type !== 'state') {
            continue;
        }
        const expert = !used.has(id);
        if (expert !== !!obj.common?.expert) {
            changes.push({ id, expert });
        }
    }

    return changes;
}

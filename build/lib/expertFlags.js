"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.groupObjects = groupObjects;
exports.usedStateIds = usedStateIds;
exports.expertChanges = expertChanges;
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
const type_detector_1 = __importStar(require("@iobroker/type-detector"));
/**
 * Detected types that do not count as a use. `info` takes every state no other type took: its main state has no
 * role filter, so with it counted no state would ever be "unused".
 */
const NOT_A_USE = [type_detector_1.Types.info, type_detector_1.Types.unknown];
/**
 * Splits the objects of an instance into the groups detected together: a device with its channels and states, the
 * `info` channel, or a single state at the top of the instance, like `updated`.
 *
 * @param objects all objects of the instance, keyed by their full ID
 * @param namespace the namespace of the instance, e.g. `hm-rpc.0`
 * @returns the objects of every group, keyed by the full ID of the group's top object
 */
function groupObjects(objects, namespace) {
    const groups = new Map();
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
function usedStateIds(objects) {
    const keys = Object.keys(objects).sort();
    // A detector caches its results per ID and the function enums of the first objects it saw, so it lives for
    // one group only
    const detector = new type_detector_1.default();
    const used = new Set();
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
function expertChanges(objects) {
    const used = usedStateIds(objects);
    const changes = [];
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
//# sourceMappingURL=expertFlags.js.map
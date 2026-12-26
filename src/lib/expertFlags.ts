/*
 * Decides which states get `common.expert`, so admin shows them only in expert mode: a fixed list of technical
 * states, and nothing else.
 *
 * Version 4.3.3 did it the other way round and hid every state the type-detector does not use for a device. That took
 * the main values of all devices the type-detector does not know (window handle, valve drive, smoke detector, weather
 * station) away from the users, see #1602. A state that is not on the list stays visible.
 */

/**
 * The technical states, by the name of the data point: housekeeping of the radio protocol, and parameters that only
 * have a meaning together with a command. Values, commands and faults of a device do not belong here, and neither do
 * `UNREACH`, `LOWBAT` and `LOW_BAT`.
 */
const TECHNICAL_STATES = new Set([
    // housekeeping of the device and of the radio protocol
    'AES_KEY',
    'CONFIG_PENDING',
    'DEVICE_IN_BOOTLOADER',
    'DUTYCYCLE',
    'DUTY_CYCLE',
    'ENTER_BOOTLOADER',
    'FIRMWARE_UPDATE_STATE',
    'INSTALL_MODE',
    'INSTALL_TEST',
    'RSSI_DEVICE',
    'RSSI_PEER',
    'STICKY_UNREACH',
    'UPDATE_PENDING',
    // internals of the actuator channels and the week program
    'SECTION',
    'WEEK_PROGRAM_CHANNEL_LOCKS',
    'WEEK_PROGRAM_TARGET_CHANNEL_LOCK',
    'WEEK_PROGRAM_TARGET_CHANNEL_LOCKS',
    // parameters of a command
    'COMBINED_PARAMETER',
    'DURATION_UNIT',
    'DURATION_VALUE',
    'ON_TIME',
    'RAMP_TIME',
    'RAMP_TIME_UNIT',
    'RAMP_TIME_VALUE',
    'SUBMIT',
]);

/** The states of the instance itself, relative to its namespace */
const INSTANCE_STATES = new Set(['updated', 'info.connection', 'info.pairing']);

/** hm-rega creates `<name>_ALARM` for the service message of the data point `<name>` */
const ALARM_SUFFIX = '_ALARM';
/** HMIP reports with `<name>_STATUS` whether the value of the data point `<name>` is valid */
const STATUS_SUFFIX = '_STATUS';

/** The change of `common.expert` one state needs */
export interface ExpertChange {
    /** Full ID of the state, e.g. `hm-rpc.0.0001D8A99B0815.0.DUTY_CYCLE` */
    id: string;
    /** `true`: the state gets `common.expert`, `false`: it loses it */
    expert: boolean;
}

/**
 * Whether a state is of interest only to someone who knows HomeMatic in depth
 *
 * @param id full ID of the state
 * @param objects all objects of the instance, keyed by their full ID
 * @param namespace the namespace of the instance, e.g. `hm-rpc.0`
 */
export function isTechnicalState(id: string, objects: Record<string, ioBroker.Object>, namespace: string): boolean {
    if (INSTANCE_STATES.has(id.substring(namespace.length + 1))) {
        return true;
    }

    const name = id.substring(id.lastIndexOf('.') + 1);
    if (TECHNICAL_STATES.has(name)) {
        return true;
    }
    if (name.endsWith(ALARM_SUFFIX)) {
        return TECHNICAL_STATES.has(name.slice(0, -ALARM_SUFFIX.length));
    }
    // only next to its value: SMOKE_DETECTOR_ALARM_STATUS is the main value of a smoke detector
    return name.endsWith(STATUS_SUFFIX) && !!objects[id.slice(0, -STATUS_SUFFIX.length)];
}

/**
 * The states of an instance whose `common.expert` has to be changed
 *
 * A technical state gets the flag, unless the user has set it to `false`. Every other state loses it, version 4.3.3
 * has set it for a lot of them.
 *
 * @param objects all objects of the instance, keyed by their full ID
 * @param namespace the namespace of the instance, e.g. `hm-rpc.0`
 */
export function expertChanges(objects: Record<string, ioBroker.Object>, namespace: string): ExpertChange[] {
    const changes: ExpertChange[] = [];

    for (const [id, obj] of Object.entries(objects)) {
        if (obj?.type !== 'state' || !id.startsWith(`${namespace}.`)) {
            continue;
        }
        // the type allows only `true`, but a user can enter `false` in the object editor
        const current = obj.common?.expert as boolean | undefined;
        if (isTechnicalState(id, objects, namespace)) {
            if (!current && current !== false) {
                changes.push({ id, expert: true });
            }
        } else if (current) {
            changes.push({ id, expert: false });
        }
    }

    return changes;
}

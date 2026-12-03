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
export declare function groupObjects(objects: Record<string, ioBroker.Object>, namespace: string): Map<string, Record<string, ioBroker.Object>>;
/**
 * The IDs of the states the type-detector uses in the channels of one group
 *
 * @param objects the objects of the group (see {@link groupObjects}), keyed by their full ID
 */
export declare function usedStateIds(objects: Record<string, ioBroker.Object>): Set<string>;
/**
 * The states of one group whose `common.expert` does not match their use by the type-detector
 *
 * @param objects the objects of the group (see {@link groupObjects}), keyed by their full ID
 */
export declare function expertChanges(objects: Record<string, ioBroker.Object>): ExpertChange[];

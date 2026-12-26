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
export declare function isTechnicalState(id: string, objects: Record<string, ioBroker.Object>, namespace: string): boolean;
/**
 * The states of an instance whose `common.expert` has to be changed
 *
 * A technical state gets the flag, unless the user has set it to `false`. Every other state loses it, version 4.3.3
 * has set it for a lot of them.
 *
 * @param objects all objects of the instance, keyed by their full ID
 * @param namespace the namespace of the instance, e.g. `hm-rpc.0`
 */
export declare function expertChanges(objects: Record<string, ioBroker.Object>, namespace: string): ExpertChange[];

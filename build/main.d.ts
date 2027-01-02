import { Adapter, type AdapterOptions } from '@iobroker/adapter-core';
export declare class HomematicRpc extends Adapter {
    /** On failed rpc call retry in X ms */
    private readonly RETRY_DELAY_MS;
    /** On RPC server error (e.g. address not available) restart the adapter after X ms */
    private readonly SERVER_RESTART_DELAY_MS;
    private serverRestartTimer?;
    /** Register again at most every X ms, if events with an outdated interface id of this instance arrive */
    private readonly STALE_ID_REINIT_DELAY_MS;
    private lastStaleIdReinit;
    /** Outdated interface ids, which already caused a registration. Never cleared, else the re-init loop starts again */
    private readonly staleClientIds;
    /** Outdated interface ids, which still arrive after the registration and were reported on info level */
    private readonly reportedStaleClientIds;
    /** `<host>:<namespace>:`, every interface id of this instance starts with it */
    private clientIdPrefix;
    private readonly metaValues;
    private readonly dpTypes;
    /** holds back interim LEVEL values of moving channels, if `suppressTransitionalLevel` is enabled */
    private transitionFilter;
    private lastEvent;
    private eventInterval?;
    private connInterval?;
    private daemonURL;
    private daemonProto;
    private homematicPath;
    /** The callback port reported to the host while the RPC server holds it */
    private usedCallbackPort;
    private readonly COMMON_TYPE_MAPPING;
    private deviceManagement;
    /** The connection to an openccu-lite system (connection type `openccu-lite`), else undefined */
    private lite;
    /** Names and rooms from the openccu-lite system, when switched on */
    private liteNames;
    /** The names of ioBroker written to the openccu-lite system, when switched on */
    private liteNamesBack;
    /** The removal of the objects of devices the system no longer has, while it runs (it catches its own errors) */
    private liteCleanup;
    /** The pairing with an openccu-lite system, created with the first request of the admin */
    private litePairing;
    /** The language of ioBroker, for the names of rooms and functions and the pairing texts */
    private liteLanguage;
    /** admin/icons sits next to build/ in the installed package */
    private readonly iconDir;
    /** icon file -> `common.icon` value, so each SVG is read from disk only once */
    private readonly iconCache;
    /** The check of `common.expert` runs X ms after the last change of objects, so a burst of new devices is one run */
    private readonly EXPERT_FLAGS_DELAY_MS;
    private expertFlagsTimer?;
    /** A check of `common.expert` is running */
    private expertFlagsRunning;
    /** Objects changed while the check was running: it runs once more afterwards */
    private expertFlagsAgain;
    private readonly methods;
    constructor(options?: Partial<AdapterOptions>);
    /**
     * Is called when databases are connected and adapter received configuration.
     */
    /**
     * Build the `common.icon` value for a device type: the icon SVG inlined as a
     * data URI, or '' when the type has no icon.
     *
     * The admin renders a `data:image/svg` icon through react-inlinesvg, so the
     * markup lands in the DOM and the SVG's `fill="currentColor"` follows the
     * active theme. A file path would be rendered in an `<img>` instead, where the
     * theme colour cannot reach it — which is why the icon is inlined and not
     * linked. See src/utils/svgify.ts.
     *
     * @param type - the device TYPE reported by the CCU
     */
    private getIcon;
    /**
     * Re-apply the device icon to already-created device objects. A device object
     * is only written when the device is first added, so devices that were created
     * before their type had an icon mapping keep an empty icon even after the map
     * is updated. This idempotent pass sets the icon from the current map on
     * existing devices; it only writes when the icon actually differs.
     */
    private migrateDeviceIcons;
    /**
     * Checks `common.expert` of all states of the instance a few seconds after the last call, see
     * {@link updateExpertFlags}. Called at start, for the states of older versions, and whenever states were created.
     */
    private scheduleExpertFlags;
    /**
     * The technical states get `common.expert`, so admin shows them only in expert mode; all other states lose the flag
     * (see lib/expertFlags.ts). Only states whose flag is wrong are written.
     */
    private updateExpertFlags;
    /**
     * On the slave of a redundant pair everything is loaded, but only the master registers itself at the CCU and
     * receives its events. Without a pair there is nothing to wait for
     */
    private waitUntilActive;
    private onReady;
    /**
     * Connects to the openccu-lite system: the requests through lite-rpc, the events from its stream, no callback
     * server and no `init`. The device snapshot of the stream arrives as `newDevices`, which creates the new devices;
     * the stale ones are removed once the client is ready. The state of the connection follows the client's status
     * instead of a PING.
     */
    private startLite;
    /**
     * The state of the lite-rpc connection: `ready` is connected, everything else (connecting, the stream lost,
     * the credential refused, closed) is not
     *
     * @param state the client's status
     */
    private onLiteStatus;
    /** Whether the interface of this instance runs, so that the system has a device list for it */
    private liteListsDevices;
    /**
     * Whether the system lists a device or channel address of this instance's interface. True while it has no device
     * list for it (not connected yet, or the interface process is stopped): nothing is removed then either.
     *
     * @param address the device or channel address
     */
    private liteKnows;
    /**
     * Removes the device and channel objects the system does not know any more (unless "Don't delete devices" is
     * set): once the client is ready, at the start and after every reconnect, against the client's live picture of
     * the devices. A `newDevices` is no ground for it on openccu-lite: the snapshot at connect carries the whole list,
     * but a device paired later comes alone.
     */
    private removeStaleLiteObjects;
    /**
     * Writes the values the system's state store holds into the states, through the event path: at connect, for
     * the devices just created and after a resync, so a restart of ioBroker shows the current values before the
     * first event comes. Only values a device has confirmed since the system started; datapoints without an object
     * are discarded as any event of an unknown device, and button presses (TYPE `ACTION`) are not repeated
     *
     * @param devices only the datapoints of these devices (addresses), else every known one
     */
    private seedLiteValues;
    /**
     * The state `info.pairing` (what the admin shows while a pairing runs) and the pairing runner, created once:
     * at start in lite mode, or with the first pairing request of the admin (the user may pair before saving the
     * connection type)
     */
    private ensurePairing;
    /**
     * The messages of the instance settings for the openccu-lite mode
     *
     * @param obj the message
     */
    private onLiteMessage;
    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param callback call this in any case, it is necessary to clean up the adapter correctly
     */
    private onUnload;
    /**
     * Deletes a device or channel object with all its children (replaces the deprecated deleteDevice/deleteChannel)
     *
     * @param id - device or channel ID relative to the namespace
     */
    private deleteObjectTree;
    /**
     * Closes the RPC client and the RPC server
     */
    private closeRpc;
    /**
     * Take the reported callback port back.
     *
     * Needed whenever the RPC server gives the port up while the adapter keeps running - on a
     * restart of the server, or when it never got it. On shutdown this is not required, the host
     * releases the entries of a stopped instance by itself.
     */
    private freeCallbackPort;
    /**
     * Is called if an object of the instance changes; subscribed only when the names of ioBroker lead
     *
     * @param _id the id of the object
     * @param obj the object, null when it was deleted
     */
    private onObjectChange;
    /**
     * Is called if a subscribed state changes
     *
     * @param id the state id
     * @param state the actual state, nullish if deleted
     */
    private onStateChange;
    /**
     * Handle messages send to this instance
     *
     * @param obj the message object
     */
    private onMessage;
    /**
     * Connect to the CCU
     *
     * @param isFirst if it's the initial connection
     */
    private connect;
    /**
     * Send ping to API, if error response, set status disconnected and try reconnect
     */
    private sendPing;
    /**
     * Keeps connection alive by pinging or reconnecting if ping is too old
     */
    private keepAlive;
    /**
     * Sends init to RPC server
     */
    private sendInit;
    /**
     * Parameters of the init call, which removes the registration of our callback URL. CCU-Jack takes an empty
     * interface ID as a new registration and unregisters only on an init without it (#1003)
     */
    private getDeinitParams;
    /**
     * Called on an event with an interface id of this instance, which is not the current one. The CCU still has an
     * outdated registration, e.g. after an unclean stop, so register again once per outdated id (#1542)
     *
     * @param staleId the interface id of the event
     */
    private onStaleClientId;
    /**
     * Inits the RPC server
     */
    private initRpcServer;
    /**
     * Registers the handlers of the methods the CCU calls on the adapter. `server` is the RPC callback server on a
     * CCU, or occulite-client's callback emitter on openccu-lite, which emits the same methods with the same
     * argument lists from the event stream (`listDevices`, `system.listMethods` and `setReadyConfig` are never
     * emitted there - the system does not ask a client for its device list)
     *
     * @param server what emits the method calls
     */
    private registerCallbackHandlers;
    /**
     * Adds the paramset objects of the given paramset to the given channel
     *
     * @param channel - channel object with at least "_id" property
     * @param paramset - a paramset object retrieved by CCU
     */
    private addParamsetObjects;
    /**
     * This method just performs an async rpc method call
     *
     * @param method the method name
     * @param params the method specific parameters
     */
    private rpcMethodCallAsyncHelper;
    /**
     * Async variant of method call which also performs a retry on the first error of "setValue"
     *
     * @param method the method name
     * @param params the method specific parameters
     */
    private rpcMethodCallAsync;
    /**
     * Sends HUE and SATURATION of a channel in one putParamset, because HMIP devices like HmIP-RGBW answer a
     * single setValue with MISSING_NON_OPTIONAL_PARAMETER (#1108)
     *
     * @param channelId - full ID of the channel, e.g. "hm-rpc.0.0001D8A99B0815.1"
     */
    private sendColor;
    /**
     * Control the EPAPER display
     */
    private controlEPaper;
    /**
     * Read signal from EPAPER display
     */
    private readSignals;
    /**
     * Read the settings from EPAPER display
     */
    private readSettings;
    /**
     * Get value paramsets and add them
     */
    private getValueParamsets;
    /**
     * Add EPAPER to meta objects
     */
    private addEPaperToMeta;
    /**
     * Create the devices delivered in the device array
     *
     * @param deviceArr - array of devices
     */
    private createDevices;
    /**
     * Writes the firmware update state of the devices to `<device>.0.FIRMWARE_UPDATE_STATE` and updates the firmware
     * in the native part of the device object (#1137)
     *
     * @param descriptions device descriptions of the CCU, channels and devices without FIRMWARE_UPDATE_STATE are skipped
     */
    private updateFirmwareStates;
    /**
     * Get all CuxD devices
     */
    private getCuxDevices;
    /**
     * Update the connection indicator and ensure ping interval is running
     */
    private updateConnection;
    /**
     * Derives the common properties of a Paramset SPECIAL attribute
     *
     * @param paramObj Paramset Object with SPECIAL property
     * @param obj ioBroker state object which will be extended
     */
    private addCommonSpecial;
}

/**
 * The adapter in the openccu-lite mode, end to end: the real HomematicRpc class on the adapter mock of
 * `@iobroker/testing` (its adapter-core replaced through the module loader, as the package's own startMockAdapter did),
 * against occulite-client's FakeBox.
 */

import { expect } from 'chai';
import { afterEach, beforeEach, describe, it } from 'mocha';
import Module from 'node:module';
import path from 'node:path';
import { MockDatabase, type MockAdapter } from '@iobroker/testing';
import type { FakeBox } from 'occulite-client/testing';
import {
    completeAdapterMock,
    DEVICE,
    IFACE,
    liteUrlPartsOf,
    metaDocument,
    startFakeBox,
    stopTimers,
    TOKEN,
    waitFor,
} from './liteTestUtil';

const NS = 'hm-rpc.0';
const DEV = `${NS}.${DEVICE}`;
const CH1 = `${DEV}.1`;
const CH0 = `${DEV}.0`;

type Adapter = MockAdapter & {
    readyHandler: () => Promise<void>;
    stateChangeHandler: (id: string, state: ioBroker.State | null) => Promise<void>;
    messageHandler: (obj: ioBroker.Message) => Promise<void>;
    unloadHandler: (cb: () => void) => Promise<void>;
    restartCalls: number;
};

/**
 * Loads main.ts afresh with the adapter-core mock and creates the adapter with the configuration; the ready handler
 * is not run yet
 */
function createAdapter(db: MockDatabase, config: Record<string, unknown>): Adapter {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock is not exported by the package
    const { mockAdapterCore } = require('@iobroker/testing/build/tests/unit/mocks/mockAdapterCore');
    const core = mockAdapterCore(db, {
        adapterDir: path.join(__dirname, '..', '..'),
        onAdapterCreated: (adapter: MockAdapter) => completeAdapterMock(adapter, db),
    });
    const originalLoad = (Module as any)._load;
    (Module as any)._load = function (request: string, ...rest: unknown[]) {
        return request === '@iobroker/adapter-core' ? core : originalLoad.call(this, request, ...rest);
    };
    try {
        const mainPath = require.resolve('../main');
        delete require.cache[mainPath];
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- main.ts exports its factory for CommonJS
        const create = require(mainPath);
        return create({ config });
    } finally {
        (Module as any)._load = originalLoad;
    }
}

/** A message of the admin to the instance, answered through sendTo */
async function send(
    adapter: Adapter,
    handler: Adapter['messageHandler'],
    command: string,
    message: unknown,
): Promise<any> {
    adapter.sendTo.resetHistory();
    await handler({ command, message, from: 'system.adapter.admin.0', callback: { id: 1 } } as any);
    expect(adapter.sendTo.callCount, 'one answer').to.equal(1);
    const [to, cmd, response] = adapter.sendTo.firstCall.args;
    expect(to).to.equal('system.adapter.admin.0');
    expect(cmd).to.equal(command);
    return response;
}

describe('hm-rpc in the openccu-lite mode', function () {
    this.timeout(20_000);

    let box: FakeBox | undefined;
    let db: MockDatabase;
    let adapter: Adapter | undefined;

    function liteConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
        return {
            daemon: 'openccu-lite',
            ...liteUrlPartsOf(box!.url),
            liteInterface: IFACE,
            liteToken: TOKEN,
            liteFingerprint: '',
            liteNames: true,
            type: 'xml',
            forceReInit: false,
            dontDelete: false,
            checkInitInterval: 180,
            reconnectInterval: 30,
            ...extra,
        };
    }

    /** the adapter's own message handler: the device manager registers another one at ready */
    let onMessage: Adapter['messageHandler'];

    async function start(config: Record<string, unknown>): Promise<Adapter> {
        adapter = createAdapter(db, config);
        onMessage = adapter.messageHandler;
        await adapter.readyHandler();
        return adapter;
    }

    /** waits until the device snapshot was turned into objects */
    async function created(): Promise<void> {
        await waitFor(() => db.getObject(`${CH1}.LEVEL`) !== undefined, 5000, 'the objects of the snapshot');
    }

    /** waits until the names pass has named the device */
    async function named(): Promise<void> {
        await waitFor(() => db.getObject(DEV)?.common.name === 'Stehlampe', 5000, 'the names');
    }

    beforeEach(() => {
        db = new MockDatabase();
    });

    afterEach(async () => {
        if (adapter) {
            await new Promise<void>(res => void adapter!.unloadHandler(res));
            adapter = undefined;
        }
        stopTimers();
        await box?.stop();
        box = undefined;
    });

    describe('unpaired', () => {
        it('waits for the pairing: creates info.pairing, stays disconnected and does not connect', async () => {
            box = await startFakeBox();
            await start(liteConfig({ liteToken: '' }));
            expect(db.getObject(`${NS}.info.pairing`)?.type).to.equal('state');
            expect(db.getState(`${NS}.info.pairing`)?.val).to.equal('');
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(false);
            expect(adapter!.log.info.calledWithMatch(/Not paired with an openccu-lite system yet/)).to.equal(true);
            expect(box.streamsOpened).to.equal(0);
        });

        it('keeps English when the system language cannot be read', async () => {
            box = await startFakeBox();
            adapter = createAdapter(db, { daemon: 'HMIP', homematicAddress: '', liteToken: '' });
            adapter.getForeignObjectAsync = (() => Promise.reject(new Error('db gone'))) as any;
            // a CCU instance: the pairing runner is created with the first request of the admin
            expect(await send(adapter, adapter.messageHandler, 'lite:pair', { address: '' })).to.deep.equal({
                error: 'no-url',
            });
            expect(adapter.log.debug.calledWithMatch(/Cannot read the system language: db gone/)).to.equal(true);
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain('Enter the address');
        });

        it('reads the system language for the pairing texts', async () => {
            box = await startFakeBox();
            db.publishObject({ _id: 'system.config', type: 'config', common: { language: 'de' }, native: {} });
            await start(liteConfig({ liteToken: '' }));
            const response = await send(adapter!, onMessage, 'lite:pair', { address: '', port: '', https: 'true' });
            expect(response).to.deep.equal({ error: 'no-url' });
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain('Zuerst die Adresse');
        });
    });

    describe('connected', () => {
        it('creates the objects of the device snapshot, connects, names them and seeds the values', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            expect(db.getObject(DEV)?.type).to.equal('device');
            expect(db.getObject(DEV)?.native.TYPE).to.equal('HmIP-PS');
            expect(db.getObject(CH1)?.type).to.equal('channel');
            const state = db.getObject(`${CH1}.STATE`)!;
            expect(state.type).to.equal('state');
            expect(state.common.type).to.equal('boolean');
            expect(state.common.write).to.equal(true);
            expect(db.getObject(`${CH1}.LEVEL`)?.common.type).to.equal('number');
            expect(db.getObject(`${CH0}.UNREACH`)?.common.role).to.equal('indicator.unreach');
            // the firmware update state of the device
            expect(db.getState(`${CH0}.FIRMWARE_UPDATE_STATE`)?.val).to.equal('UP_TO_DATE');
            // the paramset descriptions were asked through lite-rpc, listDevices never
            expect(box.calls.filter(c => c.method === 'getParamsetDescription').length).to.equal(2);
            expect(box.calls.some(c => c.method === 'listDevices')).to.equal(false);
            expect(box.calls.some(c => c.method === 'init' || c.method === 'ping')).to.equal(false);
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(true);
            // the values of the state store: the confirmed ones, through the event path
            expect(db.getState(`${CH1}.STATE`)?.val).to.equal(true);
            expect(db.getState(`${CH1}.STATE`)?.ack).to.equal(true);
            expect(db.getState(`${CH0}.UNREACH`)?.val).to.equal(false);
            expect(db.getState(`${CH0}.LOW_BAT`)).to.be.undefined; // not confirmed since the system started
            // the names of the system
            await named();
            expect(db.getObject(CH1)?.common.name).to.equal('Stehlampe Schalter');
            expect(db.getObject(`${CH1}.STATE`)?.common.name).to.equal('Stehlampe Schalter.STATE');
            expect(db.getObject(CH0)?.common.name).to.equal(`${DEVICE}:0`);
            const room = db.getObject('enum.rooms.Ground_floor_Living_room')!;
            expect(room.common.name).to.equal('Living room'); // the system language defaults to English
            expect(Object.values(room.common.members)).to.deep.equal([CH1]);
            expect(Object.values(db.getObject('enum.functions.Light')!.common.members)).to.deep.equal([CH1]);
            // one instance, one interface: the daemon follows the interface
            expect(adapter!.config.daemon).to.equal('HMIP');
            expect(adapter!.log.error.called, JSON.stringify(adapter!.log.error.args)).to.equal(false);
        });

        it('writes the events of the stream into the states, single and as multicall', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            box.event(IFACE, `${DEVICE}:1`, 'STATE', false);
            await waitFor(() => db.getState(`${CH1}.STATE`)?.val === false, 3000, 'the event');
            const batch = box.nextSeq();
            box.event(IFACE, `${DEVICE}:0`, 'UNREACH', true, batch);
            box.event(IFACE, `${DEVICE}:1`, 'LEVEL', 0.5, batch);
            await waitFor(() => db.getState(`${CH0}.UNREACH`)?.val === true, 3000, 'the multicall');
            expect(db.getState(`${CH1}.LEVEL`)?.val).to.equal(0.5);
            // an event of a device the instance does not know is discarded
            box.event(IFACE, 'UNKNOWN0001:1', 'STATE', true);
            await new Promise(res => setTimeout(res, 100));
            expect(db.getState(`${NS}.UNKNOWN0001.1.STATE`)).to.be.undefined;
        });

        it('sends a state change as setValue through lite-rpc, a FLOAT as explicit double', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            await adapter!.stateChangeHandler(`${CH1}.STATE`, { val: true, ack: false } as ioBroker.State);
            expect(box.calls.at(-1)).to.deep.equal({
                interface: IFACE,
                method: 'setValue',
                params: [`${DEVICE}:1`, 'STATE', true],
            });
            await adapter!.stateChangeHandler(`${CH1}.LEVEL`, { val: 0.25, ack: false } as ioBroker.State);
            expect(box.calls.at(-1)).to.deep.equal({
                interface: IFACE,
                method: 'setValue',
                params: [`${DEVICE}:1`, 'LEVEL', { explicitDouble: 0.25 }],
            });
        });

        it('answers the custom commands of scripts through lite-rpc', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            // the adapter's own description reads first, so the last call is the script's
            await created();
            const response = await send(adapter!, onMessage, 'getParamsetDescription', {
                ID: `${DEVICE}:1`,
                paramType: 'VALUES',
            });
            expect(response.error).to.equal(null);
            expect(response.result.STATE.TYPE).to.equal('BOOL');
            expect(box.calls.at(-1)).to.deep.equal({
                interface: IFACE,
                method: 'getParamsetDescription',
                params: [`${DEVICE}:1`, 'VALUES'],
            });
        });

        it('follows a rename and a room change on the system live', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await named();
            const meta = box.opts.meta!;
            meta.objects[`${IFACE}.${DEVICE}:1`] = { name: 'Deckenlampe', enums: ['room/og/bad'] };
            meta.revision++;
            box.metaEvent({
                revision: meta.revision,
                kind: 'object.updated',
                ref: `${IFACE}.${DEVICE}:1`,
                value: meta.objects[`${IFACE}.${DEVICE}:1`],
            });
            await waitFor(() => db.getObject(CH1)?.common.name === 'Deckenlampe', 5000, 'the rename');
            await waitFor(
                () => db.getObject(`${CH1}.STATE`)?.common.name === 'Deckenlampe.STATE',
                3000,
                'the datapoint names',
            );
            await waitFor(
                () => db.getObject('enum.rooms.Ground_floor_Living_room') === undefined,
                3000,
                'the old room gone',
            );
            expect(Object.values(db.getObject('enum.rooms.Upper_floor_Bad')!.common.members)).to.deep.equal([CH1]);
            expect(db.getObject('enum.rooms.Upper_floor_Bad')!.common.name).to.equal('Bad');
            expect(db.getObject('enum.functions.Light')).to.be.undefined;
        });

        it('carries on the rooms hm-rega made and leaves the rooms made in ioBroker alone', async () => {
            const meta = metaDocument();
            meta.objects[`${IFACE}.${DEVICE}:1`] = { name: 'Stehlampe Schalter', enums: ['room/living-room'] };
            (meta.enums.room as { tree: unknown[] }).tree.push({ id: 'living-room', name: 'Living Room' });
            box = await startFakeBox({ meta });
            // what an ioBroker that ran hm-rega against the CCU holds: hm-rega's room, and admin's standard room
            // into which the user put the channel by hand
            db.publishObject({
                _id: 'enum.rooms.Living Room',
                type: 'enum',
                common: { name: 'Living Room', members: [CH1, 'hue.0.light1'] },
                native: { Name: 'Living Room', TypeName: 'ENUM', EnumInfo: '' },
            });
            db.publishObject({
                _id: 'enum.rooms.living_room',
                type: 'enum',
                common: { name: { en: 'Living room', de: 'Wohnzimmer' }, members: [CH1] },
                native: {},
            });
            await start(liteConfig());
            await named();
            await waitFor(
                () => db.getObject('enum.rooms.Living Room')?.native.hmRpc !== undefined,
                3000,
                'the room taken over',
            );
            expect(Object.values(db.getObject('enum.rooms.Living Room')!.common.members)).to.deep.equal([
                'hue.0.light1',
                CH1,
            ]);
            expect(db.getObject('enum.rooms.Living Room')!.native.Name).to.equal('Living Room');
            expect(Object.values(db.getObject('enum.rooms.living_room')!.common.members)).to.deep.equal([CH1]);
            expect(db.getObject('enum.rooms.living-room')).to.be.undefined;
        });

        it('follows a new room once the snapshot is read again', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await named();
            const meta = box.opts.meta!;
            const rooms = meta.enums.room as { tree: { children: { id: string; name: string }[] }[] };
            rooms.tree[1].children.push({ id: 'kind', name: 'Kinderzimmer' });
            meta.objects[`${IFACE}.${DEVICE}:1`] = {
                name: 'Stehlampe Schalter',
                enums: ['room/og/kind', 'function/licht'],
            };
            meta.revision++;
            // a created node is no change the copy applies in place: the client reads the snapshot again
            box.metaEvent({ revision: meta.revision, kind: 'node.created', enum: 'room', path: 'og/kind' });
            await waitFor(
                () => db.getObject('enum.rooms.Upper_floor_Kinderzimmer') !== undefined,
                5000,
                'the new room',
            );
            expect(Object.values(db.getObject('enum.rooms.Upper_floor_Kinderzimmer')!.common.members)).to.deep.equal([
                CH1,
            ]);
            expect(db.getObject('enum.rooms.Upper_floor_Kinderzimmer')!.common.name).to.equal('Kinderzimmer');
        });

        it('removes stale objects with the snapshot, unless "Don\'t delete devices" is set', async () => {
            box = await startFakeBox();
            db.publishObject({
                _id: `${NS}.OLD0000001`,
                type: 'device',
                common: { name: 'old' },
                native: { ADDRESS: 'OLD0000001', VERSION: 1 },
            });
            db.publishObject({
                _id: `${NS}.OLD0000001.1`,
                type: 'channel',
                common: { name: 'old:1' },
                native: { ADDRESS: 'OLD0000001:1', VERSION: 1 },
            });
            db.publishObject({
                _id: `${NS}.OLD0000001.1.STATE`,
                type: 'state',
                common: { name: 'STATE', type: 'boolean' },
                native: { TYPE: 'BOOL' },
            });
            await start(liteConfig());
            await waitFor(() => db.getObject(`${NS}.OLD0000001`) === undefined, 5000, 'the stale device gone');
            expect(db.getObject(`${NS}.OLD0000001.1`)).to.be.undefined;
            expect(db.getObject(DEV)).not.to.be.undefined;
            await new Promise<void>(res => void adapter!.unloadHandler(res));
            adapter = undefined;

            db = new MockDatabase();
            db.publishObject({
                _id: `${NS}.OLD0000001`,
                type: 'device',
                common: { name: 'old' },
                native: { ADDRESS: 'OLD0000001', VERSION: 1 },
            });
            await start(liteConfig({ dontDelete: true }));
            await created();
            expect(db.getObject(`${NS}.OLD0000001`)).not.to.be.undefined;
        });

        it('leaves no object without a type when the names pass meets the removal of a device', async () => {
            // a device removed on the system while the instance was off: its objects are stale at the start, and the
            // first names pass would rename them (address as name) while the cleanup deletes them
            box = await startFakeBox();
            db.publishObject({
                _id: `${NS}.OLD0000001`,
                type: 'device',
                common: { name: 'old' },
                native: { ADDRESS: 'OLD0000001', VERSION: 1 },
            });
            for (const ch of [1, 2]) {
                db.publishObject({
                    _id: `${NS}.OLD0000001.${ch}`,
                    type: 'channel',
                    common: { name: `old:${ch}` },
                    native: { ADDRESS: `OLD0000001:${ch}`, VERSION: 1 },
                });
                for (const dp of ['STATE', 'LEVEL', 'WORKING']) {
                    db.publishObject({
                        _id: `${NS}.OLD0000001.${ch}.${dp}`,
                        type: 'state',
                        // named by an earlier pass, so this one renames them
                        common: { name: `old:${ch}.${dp}`, type: 'boolean' },
                        native: {},
                    });
                }
            }
            adapter = createAdapter(db, liteConfig());
            onMessage = adapter.messageHandler;
            // a slow object database, as with a few thousand objects: the deletion takes a while, and so does each
            // rename
            const a = adapter as any;
            const del = a.delObjectAsync.bind(a);
            a.delObjectAsync = async (id: string, options?: { recursive?: boolean }) => {
                await new Promise(res => setTimeout(res, 500));
                return del(id, options);
            };
            const extend = a.extendForeignObjectAsync.bind(a);
            a.extendForeignObjectAsync = async (id: string, part: ioBroker.PartialObject) => {
                await new Promise(res => setTimeout(res, 60));
                return extend(id, part);
            };
            await adapter.readyHandler();
            await waitFor(() => db.getObject(`${NS}.OLD0000001`) === undefined, 5000, 'the stale device gone');
            await waitFor(
                () => db.getObject(`${CH1}.STATE`)?.common.name === 'Stehlampe Schalter.STATE',
                10_000,
                'the names pass through',
            );
            await new Promise(res => setTimeout(res, 1000));
            // js-controller creates an object without a type for a rename of a deleted id (and warns about it); the
            // mock database refuses it, and the pass ends there
            expect((adapter as any).log.warn.calledWithMatch(/Could not apply the names/)).to.equal(false);
            const typeless = [...db.objects.values()].filter(obj => !obj.type).map(obj => obj._id);
            expect(typeless, 'objects without a type').to.deep.equal([]);
            expect(Object.keys(db.getObjects(`${NS}.OLD0000001*`))).to.deep.equal([]);
            expect(db.getObject(`${CH1}.STATE`)!.common.name).to.equal('Stehlampe Schalter.STATE');
        });

        it('keeps the objects of an interface that is not running', async () => {
            box = await startFakeBox({ interfaces: [{ name: IFACE, running: false }] });
            db.publishObject({
                _id: `${NS}.OLD0000001`,
                type: 'device',
                common: { name: 'old' },
                native: { ADDRESS: 'OLD0000001', VERSION: 1 },
            });
            await start(liteConfig());
            await waitFor(() => db.getState(`${NS}.info.connection`)?.val === true, 5000, 'connected');
            await new Promise(res => setTimeout(res, 300));
            expect(db.getObject(`${NS}.OLD0000001`)).not.to.be.undefined;
        });

        it('keeps the objects when the running interface lists no device', async () => {
            box = await startFakeBox({ devices: { [IFACE]: [] } });
            db.publishObject({
                _id: `${NS}.OLD0000001`,
                type: 'device',
                common: { name: 'old' },
                native: { ADDRESS: 'OLD0000001', VERSION: 1 },
            });
            await start(liteConfig());
            await waitFor(() => db.getState(`${NS}.info.connection`)?.val === true, 5000, 'connected');
            await new Promise(res => setTimeout(res, 300));
            expect(db.getObject(`${NS}.OLD0000001`)).not.to.be.undefined;
        });

        it('keeps the known devices and their names across a reconnect', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await named();
            const calls = box.calls.length;
            box.dropStreams();
            await waitFor(() => db.getState(`${NS}.info.connection`)?.val === false, 5000, 'disconnected');
            expect(adapter!.log.info.calledWithMatch(/Disconnected \(degraded\)/)).to.equal(true);
            await waitFor(() => db.getState(`${NS}.info.connection`)?.val === true, 8000, 'connected again');
            // the snapshot came again, nothing was created anew
            expect(box.calls.slice(calls).filter(c => c.method === 'getParamsetDescription')).to.deep.equal([]);
            expect(db.getObject(DEV)?.common.name).to.equal('Stehlampe');
        });

        it('seeds the values again after a restart of the system', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            box.opts.values![`${IFACE}.${DEVICE}:1.STATE`] = { value: false, confirmed: true };
            box.bootId = 'boot2';
            box.dropStreams();
            await waitFor(() => db.getState(`${CH1}.STATE`)?.val === false, 8000, 'the resync');
            // the cached button press is not repeated (#1606)
            expect(db.getState(`${CH1}.PRESS_SHORT`)).to.be.undefined;
        });

        it('does not write a cached button press at the start, with new and with existing objects', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            await waitFor(() => db.getState(`${CH1}.STATE`)?.val === true, 3000, 'the seeded values');
            expect(db.getObject(`${CH1}.PRESS_SHORT`)?.native.TYPE).to.equal('ACTION');
            expect(db.getState(`${CH1}.PRESS_SHORT`)).to.be.undefined;
            await new Promise<void>(res => void adapter!.unloadHandler(res));
            adapter = undefined;

            // the second start of the instance: the type comes from the object in the database
            box.opts.values![`${IFACE}.${DEVICE}:1.STATE`] = { value: false, confirmed: true };
            await start(liteConfig());
            await waitFor(() => db.getState(`${CH1}.STATE`)?.val === false, 5000, 'the values seeded again');
            expect(db.getState(`${CH1}.PRESS_SHORT`)).to.be.undefined;
        });

        it('writes every live button press, also with the same value', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            const writes: unknown[] = [];
            const a = adapter as any;
            const setState = a.setStateAsync.bind(a);
            a.setStateAsync = (id: string, state: ioBroker.SettableState) => {
                if (id.endsWith('.PRESS_SHORT')) {
                    writes.push(state);
                }
                return setState(id, state);
            };
            box.event(IFACE, `${DEVICE}:1`, 'PRESS_SHORT', true);
            box.event(IFACE, `${DEVICE}:1`, 'PRESS_SHORT', true);
            await waitFor(() => writes.length >= 2, 3000, 'both presses');
            expect(writes).to.deep.equal([
                { val: true, ack: true },
                { val: true, ack: true },
            ]);
            expect(db.getState(`${CH1}.PRESS_SHORT`)?.val).to.equal(true);
        });

        it('deletes and adds devices as the system reports them', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            box.push('deleteDevices', { interface: IFACE, addresses: [`${DEVICE}:1`] });
            await waitFor(() => db.getObject(CH1) === undefined, 3000, 'the channel gone');
            expect(db.getObject(DEV)).not.to.be.undefined;

            box.opts.devices![IFACE].push(
                {
                    ADDRESS: 'NEW000000001',
                    TYPE: 'HmIP-SWDO',
                    VERSION: 1,
                    CHILDREN: ['NEW000000001:1'],
                    PARAMSETS: ['MASTER'],
                },
                {
                    ADDRESS: 'NEW000000001:1',
                    TYPE: 'SHUTTER_CONTACT_TRANSCEIVER',
                    PARENT: 'NEW000000001',
                    PARENT_TYPE: 'HmIP-SWDO',
                    VERSION: 1,
                    PARAMSETS: ['MASTER', 'VALUES'],
                },
            );
            box.opts.descriptions!['HmIP-RF.NEW000000001:1'] = { STATE: { TYPE: 'ENUM', OPERATIONS: 5 } };
            box.push('newDevices', { interface: IFACE, addresses: ['NEW000000001', 'NEW000000001:1'] });
            await waitFor(() => db.getObject(`${NS}.NEW000000001.1.STATE`) !== undefined, 5000, 'the new device');
            expect(db.getObject(`${NS}.NEW000000001`)?.type).to.equal('device');
            await new Promise(res => setTimeout(res, 300));
            expect(db.getObject(DEV), 'the known device stays').not.to.be.undefined;
        });

        it('replaces a device', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            box.opts.devices![IFACE].push({
                ADDRESS: 'NEW000000002',
                TYPE: 'HmIP-PS',
                VERSION: 1,
                CHILDREN: [],
                PARAMSETS: ['MASTER'],
            });
            box.replaceDevice(IFACE, DEVICE, 'NEW000000002');
            await waitFor(() => db.getObject(DEV) === undefined, 3000, 'the old device gone');
            // the replacement is read with getDeviceDescription, which the fake system does not know: logged, not fatal
            await waitFor(
                () => adapter!.log.error.calledWithMatch(/replacement device "NEW000000002"/),
                3000,
                'the log',
            );
        });

        it('switches the names off', async () => {
            box = await startFakeBox();
            await start(liteConfig({ liteNames: false }));
            await new Promise(res => setTimeout(res, 500));
            expect(db.getObject(DEV)?.common.name).to.equal(DEVICE);
            expect(db.getObject('enum.rooms.Ground_floor_Living_room')).to.be.undefined;
        });

        it('stops without an init call and closes the stream', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            await created();
            await new Promise<void>(res => void adapter!.unloadHandler(res));
            adapter = undefined;
            expect(box.calls.some(c => c.method === 'init')).to.equal(false);
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(false);
        });
    });

    describe('the names of ioBroker written to the system', () => {
        const REF = `${IFACE}.${DEVICE}`;
        const REF1 = `${REF}:1`;
        const back = (extra: Record<string, unknown> = {}): Record<string, unknown> =>
            liteConfig({ liteNamesMode: 'iobroker', ...extra });
        const pause = (ms = 500): Promise<void> => new Promise(res => setTimeout(res, ms));

        /** the names written to the system, one entry per request */
        const written = (): unknown[] =>
            box!.metaWrites.map(w =>
                Object.fromEntries(
                    Object.entries((w.body as { set: Record<string, { name: string }> }).set).map(([ref, v]) => [
                        ref,
                        v.name,
                    ]),
                ),
            );
        const nameOf = (id: string): unknown => db.getObject(id)?.common.name;
        const markOf = (id: string): unknown => db.getObject(id)?.native.hmRpc?.name;

        /** The start, with the object changes reported to the adapter as js-controller does: also its own ones */
        async function startBack(config = back()): Promise<void> {
            adapter = createAdapter(db, config);
            onMessage = adapter.messageHandler;
            const a = adapter as any;
            a.subscribed = [];
            a.subscribeObjectsAsync = (pattern: string) => {
                a.subscribed.push(pattern);
                return Promise.resolve();
            };
            for (const method of ['extendForeignObjectAsync', 'setObjectAsync']) {
                const original = a[method].bind(a);
                a[method] = async (id: string, ...rest: unknown[]) => {
                    const result = await original(id, ...rest);
                    report(id.startsWith(`${NS}.`) ? id : `${NS}.${id}`);
                    return result;
                };
            }
            await adapter.readyHandler();
        }

        function report(id: string): void {
            const a = adapter as any;
            if (a?.subscribed.length) {
                a.objectChangeHandler(id, structuredClone(db.getObject(id)));
            }
        }

        /** The user renames an object in ioBroker */
        function rename(id: string, name: unknown): void {
            const obj = structuredClone(db.getObject(id)!);
            obj.common.name = name as string;
            db.publishObject(obj);
            report(id);
        }

        /** What the system does after a write: the names stored, one event per object, all with one revision */
        function echo(): void {
            const meta = box!.opts.meta!;
            const { set } = box!.metaWrites.at(-1)!.body as { set: Record<string, { name: string }> };
            for (const [ref, { name }] of Object.entries(set)) {
                meta.objects[ref] = { ...(meta.objects[ref] as object), name };
                box!.metaEvent({ revision: meta.revision, kind: 'object.updated', ref, value: meta.objects[ref] });
            }
        }

        /** The system renames an object */
        function renameOnSystem(ref: string, name: string): void {
            const meta = box!.opts.meta!;
            meta.objects[ref] = { ...(meta.objects[ref] as object), name };
            meta.revision++;
            box!.metaEvent({ revision: meta.revision, kind: 'object.updated', ref, value: meta.objects[ref] });
        }

        async function stop(): Promise<void> {
            await new Promise<void>(res => void adapter!.unloadHandler(res));
            adapter = undefined;
        }

        /** an instance whose objects took the names of the system */
        async function inStep(): Promise<void> {
            box = await startFakeBox();
            await startBack();
            await waitFor(() => markOf(CH1) === 'Stehlampe Schalter' && markOf(DEV) === 'Stehlampe', 5000, 'the names');
            await created();
        }

        /** the objects of an instance that already ran, with names of their own */
        function existing(names: { dev: unknown; ch1: unknown }): void {
            db.publishObject({
                _id: DEV,
                type: 'device',
                common: { name: names.dev as string },
                native: { ADDRESS: DEVICE, VERSION: 1 },
            });
            db.publishObject({
                _id: CH1,
                type: 'channel',
                common: { name: names.ch1 as string },
                native: { ADDRESS: `${DEVICE}:1`, VERSION: 1 },
            });
            db.publishObject({
                _id: `${CH1}.STATE`,
                type: 'state',
                common: { name: 'STATE', type: 'boolean', role: 'switch', read: true, write: true },
                native: { TYPE: 'BOOL' },
            });
        }

        it('leaves an existing instance as it is, whatever liteNames says', async () => {
            for (const { config, name } of [
                { config: { liteNames: true }, name: 'Stehlampe' },
                { config: { liteNames: true, liteNamesMode: '' }, name: 'Stehlampe' },
                { config: { liteNames: undefined }, name: 'Stehlampe' },
                { config: { liteNames: undefined, liteNamesMode: '' }, name: 'Stehlampe' },
                { config: { liteNames: false }, name: 'Mine' },
                { config: { liteNames: false, liteNamesMode: '' }, name: 'Mine' },
            ]) {
                db = new MockDatabase();
                existing({ dev: 'Mine', ch1: 'My switch' });
                box = await startFakeBox();
                await startBack(liteConfig(config));
                await waitFor(() => nameOf(DEV) === name, 5000, `the name with ${JSON.stringify(config)}`);
                await pause();
                expect(nameOf(DEV)).to.equal(name);
                expect(nameOf(CH1)).to.equal(name === 'Mine' ? 'My switch' : 'Stehlampe Schalter');
                expect(nameOf(`${CH1}.STATE`)).to.equal(name === 'Mine' ? 'STATE' : 'Stehlampe Schalter.STATE');
                expect(db.getObject('enum.rooms.Ground_floor_Living_room') !== undefined).to.equal(name !== 'Mine');
                expect(db.getObject(DEV)!.native).not.to.have.property('hmRpc');
                expect((adapter as any).subscribed, 'no object changes wanted').to.deep.equal([]);
                expect(box.metaWrites).to.deep.equal([]);
                expect(adapter!.log.warn.calledWithMatch(/written to the system/)).to.equal(false);
                await stop();
                await box.stop();
            }
        });

        it('takes only the names, or only the rooms and functions', async () => {
            box = await startFakeBox();
            await startBack(liteConfig({ liteNames: false, liteNamesMode: 'system' }));
            await named();
            await pause();
            expect(db.getObject('enum.rooms.Ground_floor_Living_room')).to.be.undefined;
            await stop();

            db = new MockDatabase();
            await startBack(liteConfig({ liteNames: true, liteNamesMode: 'off' }));
            await waitFor(() => db.getObject('enum.rooms.Ground_floor_Living_room') !== undefined, 5000, 'the room');
            expect(nameOf(DEV)).to.equal(DEVICE);
            expect(nameOf(`${CH1}.STATE`)).to.equal('STATE');
            expect(box.metaWrites).to.deep.equal([]);
        });

        it('gives new devices the name of the system, the states keep theirs, the rooms are filled', async () => {
            await inStep();
            expect(nameOf(DEV)).to.equal('Stehlampe');
            expect(nameOf(CH1)).to.equal('Stehlampe Schalter');
            expect(nameOf(CH0), 'no name on the system').to.equal(`${DEVICE}:0`);
            expect(nameOf(`${CH1}.STATE`)).to.equal('STATE');
            await waitFor(() => db.getObject('enum.rooms.Ground_floor_Living_room') !== undefined, 5000, 'the room');
            await pause();
            expect(box!.metaWrites).to.deep.equal([]);
        });

        it('writes a rename once: neither the echo of the system nor the own object write starts another', async () => {
            await inStep();
            rename(CH1, 'Kitchen lamp');
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            expect(box!.metaWrites[0].method).to.equal('POST');
            expect(box!.metaWrites[0].path).to.equal('/objects:bulk');
            expect(written()).to.deep.equal([{ [REF1]: 'Kitchen lamp' }]);
            echo();
            await waitFor(() => markOf(CH1) === 'Kitchen lamp', 3000, 'the name remembered');
            const extend = (adapter as any).extendForeignObjectAsync;
            let objectWrites = 0;
            (adapter as any).extendForeignObjectAsync = (...args: unknown[]) => {
                objectWrites++;
                return extend(...args);
            };
            await pause(1500);
            expect(box!.metaWrites.length).to.equal(1);
            expect(objectWrites, 'nothing left to remember').to.equal(0);
            expect(nameOf(CH1)).to.equal('Kitchen lamp');
            expect(nameOf(`${CH1}.STATE`), 'the states are not named').to.equal('STATE');
        });

        it('writes several renames as one change, also when the echo carries one revision for all', async () => {
            await inStep();
            rename(DEV, 'Lamp');
            rename(CH1, 'Lamp switch');
            rename(CH0, 'Lamp service');
            await waitFor(() => box!.metaWrites.length > 0, 5000, 'the write');
            echo();
            await pause(1500);
            expect(written()).to.deep.equal([{ [REF]: 'Lamp', [REF1]: 'Lamp switch', [`${REF}:0`]: 'Lamp service' }]);
            expect([DEV, CH1, CH0].map(nameOf)).to.deep.equal(['Lamp', 'Lamp switch', 'Lamp service']);
        });

        it('does not write an empty name or the address: the object takes the name of the system again', async () => {
            await inStep();
            for (const none of ['', `${DEVICE}:1`]) {
                rename(CH1, none);
                await waitFor(() => nameOf(CH1) === 'Stehlampe Schalter', 5000, 'the name of the system');
            }
            await pause();
            expect(box!.metaWrites).to.deep.equal([]);
        });

        it('writes the text of a name with translations and keeps the object', async () => {
            db.publishObject({ _id: 'system.config', type: 'config', common: { language: 'de' }, native: {} });
            await inStep();
            const name = { en: 'Lamp', de: 'Lampe' };
            rename(CH1, name);
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            echo();
            rename(DEV, { en: 'Floor lamp', fr: 'Lampadaire' });
            await waitFor(() => box!.metaWrites.length === 2, 5000, 'the second write');
            echo();
            // another language changed: the system's name stays the same
            rename(CH1, { ...name, fr: 'Lampe de cuisine' });
            await pause(1000);
            expect(written()).to.deep.equal([{ [REF1]: 'Lampe' }, { [REF]: 'Floor lamp' }]);
            expect(nameOf(CH1)).to.deep.equal({ ...name, fr: 'Lampe de cuisine' });
            expect(nameOf(DEV)).to.deep.equal({ en: 'Floor lamp', fr: 'Lampadaire' });
        });

        it('leaves a rename on the system alone and writes the next one of ioBroker over it', async () => {
            await inStep();
            renameOnSystem(REF1, 'Renamed there');
            await pause(1000);
            expect(nameOf(CH1)).to.equal('Stehlampe Schalter');
            expect(box!.metaWrites).to.deep.equal([]);
            rename(CH1, 'Renamed here');
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            expect(written()).to.deep.equal([{ [REF1]: 'Renamed here' }]);
        });

        it('writes what was renamed while the instance was stopped', async () => {
            await inStep();
            await stop();
            rename(CH1, 'Renamed offline');
            await startBack();
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            echo();
            await waitFor(() => markOf(CH1) === 'Renamed offline', 3000, 'the name remembered');
            await stop();
            await startBack();
            await pause(1000);
            expect(written(), 'once, not at every start').to.deep.equal([{ [REF1]: 'Renamed offline' }]);
        });

        it('writes what was renamed while the system was not connected', async () => {
            await inStep();
            box!.dropStreams();
            await waitFor(() => db.getState(`${NS}.info.connection`)?.val === false, 5000, 'disconnected');
            rename(CH1, 'Renamed offline');
            await waitFor(() => box!.metaWrites.length === 1, 10_000, 'the write after the reconnect');
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(true);
            expect(written()).to.deep.equal([{ [REF1]: 'Renamed offline' }]);
        });

        it('writes what was renamed while the interface process was stopped', async () => {
            await inStep();
            box!.setInterface(IFACE, false);
            await pause(300);
            rename(CH1, 'Renamed meanwhile');
            await pause(1000);
            expect(box!.metaWrites).to.deep.equal([]);
            box!.setInterface(IFACE, true);
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            expect(written()).to.deep.equal([{ [REF1]: 'Renamed meanwhile' }]);
        });

        it('writes nothing when it is switched on; later renames are written', async () => {
            existing({ dev: 'Mine', ch1: 'My switch' });
            box = await startFakeBox();
            await startBack();
            await pause(1000);
            expect(box.metaWrites).to.deep.equal([]);
            expect([nameOf(DEV), nameOf(CH1)]).to.deep.equal(['Mine', 'My switch']);
            expect(markOf(DEV), 'never the same on both sides').to.be.undefined;
            rename(DEV, 'Mine too');
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            expect(written()).to.deep.equal([{ [REF]: 'Mine too' }]);
        });

        it('forgets the names in common while another mode is set', async () => {
            await inStep();
            await stop();
            await startBack(liteConfig({ liteNamesMode: 'off' }));
            await waitFor(() => !markOf(CH1) && !markOf(DEV), 5000, 'the names forgotten');
            rename(CH1, 'Renamed meanwhile');
            await pause();
            await stop();
            await startBack();
            await pause(1000);
            expect(box!.metaWrites, 'switching on again writes nothing').to.deep.equal([]);
            expect(nameOf(CH1)).to.equal('Renamed meanwhile');
        });

        it('keeps the name of a device the system announces again', async () => {
            await inStep();
            rename(DEV, 'Lamp');
            rename(CH1, { en: 'Lamp switch', de: 'Lampenschalter' });
            await waitFor(() => box!.metaWrites.length > 0, 5000, 'the write');
            echo();
            await waitFor(() => markOf(CH1) === 'Lamp switch', 3000, 'the name remembered');
            await stop();
            // a firmware update: the descriptions have another version, the objects are written anew
            for (const device of box!.opts.devices![IFACE]) {
                device.VERSION = 2;
            }
            await startBack();
            await waitFor(() => db.getObject(CH1)?.native.VERSION === 2, 5000, 'the objects written anew');
            await pause(1000);
            expect(nameOf(DEV)).to.equal('Lamp');
            expect(nameOf(CH1)).to.deep.equal({ en: 'Lamp switch', de: 'Lampenschalter' });
            expect(markOf(CH1)).to.equal('Lamp switch');
            expect(box!.metaWrites.length, 'nothing written again').to.equal(1);
        });

        it('keeps running without the permission and says once what to do', async () => {
            box = await startFakeBox({ scopes: ['rpc:read', 'rpc:control', 'rpc:configure', 'meta:read'] });
            await startBack();
            await waitFor(() => markOf(CH1) === 'Stehlampe Schalter', 5000, 'the names');
            rename(CH1, 'Kitchen lamp');
            await pause(1000);
            rename(CH1, 'Kitchen light');
            await pause(1000);
            expect(box.metaWrites).to.deep.equal([]);
            const warnings = (adapter!.log.warn.args as string[][]).filter(([m]) => /Pair the instance again/.test(m));
            expect(warnings.length).to.equal(1);
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(true);
            expect(nameOf(CH1)).to.equal('Kitchen light');
            expect(await send(adapter!, onMessage, 'lite:writeNames', {})).to.deep.equal({ error: 'no-access' });
            box.event(IFACE, `${DEVICE}:1`, 'STATE', false);
            await waitFor(() => db.getState(`${CH1}.STATE`)?.val === false, 3000, 'the event');
            await stop();
            // paired again: the renames since then are written
            box.opts.scopes = ['*'];
            await startBack();
            await waitFor(() => box!.metaWrites.length === 1, 5000, 'the write');
            expect(written()).to.deep.equal([{ [REF1]: 'Kitchen light' }]);
        });

        it('takes a permission withdrawn while it runs (403) the same way', async () => {
            await inStep();
            box!.opts.scopes = ['rpc:read', 'rpc:control', 'rpc:configure', 'meta:read'];
            rename(CH1, 'Kitchen lamp');
            await waitFor(() => adapter!.log.warn.calledWithMatch(/Pair the instance again/), 5000, 'the warning');
            rename(DEV, 'Lamp');
            await pause(1000);
            const warnings = (adapter!.log.warn.args as string[][]).filter(([m]) => /Pair the instance again/.test(m));
            expect(warnings.length).to.equal(1);
            expect(markOf(CH1), 'still to be written').to.equal('Stehlampe Schalter');
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(true);
        });

        it('compares and writes all names for the settings', async () => {
            existing({ dev: 'Mine', ch1: 'Stehlampe Schalter' });
            box = await startFakeBox();
            await startBack();
            await waitFor(() => markOf(CH1) === 'Stehlampe Schalter', 5000, 'the first pass');
            expect(await send(adapter!, onMessage, 'lite:compareNames', {})).to.deep.equal({
                result: 'compared',
                args: [1, 2],
            });
            expect(box.metaWrites).to.deep.equal([]);
            expect(await send(adapter!, onMessage, 'lite:writeNames', {})).to.deep.equal({
                result: 'written',
                args: [1],
            });
            expect(written()).to.deep.equal([{ [REF]: 'Mine' }]);
            echo();
            expect(await send(adapter!, onMessage, 'lite:compareNames', {})).to.deep.equal({
                result: 'compared',
                args: [0, 2],
            });
            expect(await send(adapter!, onMessage, 'lite:writeNames', {})).to.deep.equal({
                result: 'written',
                args: [0],
            });
            expect(box.metaWrites.length).to.equal(1);
            box.setInterface(IFACE, false);
            await pause(300);
            expect(await send(adapter!, onMessage, 'lite:compareNames', {})).to.deep.equal({ error: 'not-connected' });
        });

        it('answers the buttons with an error while another mode is set', async () => {
            box = await startFakeBox();
            await startBack(liteConfig());
            expect(await send(adapter!, onMessage, 'lite:compareNames', {})).to.deep.equal({ error: 'not-active' });
            expect(await send(adapter!, onMessage, 'lite:writeNames', {})).to.deep.equal({ error: 'not-active' });
        });

        it('asks for the permission to write names in this mode only', async () => {
            box = await startFakeBox();
            await startBack(liteConfig({ liteToken: '' }));
            const parts = liteUrlPartsOf(box.url);
            const message = { address: parts.homematicAddress, port: parts.homematicPort, https: 'false' };
            for (const names of [undefined, '', 'system', 'off', 'iobroker']) {
                const pending = send(adapter!, onMessage, 'lite:pair', { ...message, names });
                await waitFor(() => box!.pairings.size === 1, 3000, 'the request');
                const [[id, request]] = [...box.pairings];
                const write = names === 'iobroker';
                expect(request.access).to.deep.equal({ devices: 'configure', names: write ? 'configure' : 'read' });
                expect(request.scopes.includes('meta:write')).to.equal(write);
                box.approve(id);
                expect((await pending).native.liteToken).to.match(/^olt_/);
            }
        });
    });

    describe('connection failures', () => {
        it('does not retry a refused token, asks for a new pairing', async () => {
            box = await startFakeBox();
            await start(liteConfig({ liteToken: 'olt_wrong' }));
            expect(adapter!.log.error.calledWithMatch(/Pair the instance again/)).to.equal(true);
            expect(adapter!.restartCalls).to.equal(0);
            expect(db.getState(`${NS}.info.connection`)?.val).to.equal(false);
            // a state change finds no connection
            await adapter!.stateChangeHandler(`${CH1}.STATE`, { val: true, ack: false } as ioBroker.State);
            expect(box.calls.some(c => c.method === 'setValue')).to.equal(false);
        });

        it('restarts later when the system is no openccu-lite system', async () => {
            const http = await import('node:http');
            const server = http.createServer((req, res) => {
                res.writeHead(200, { 'Content-Type': 'text/html' });
                res.end('<html>WebUI</html>');
            });
            await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
            const port = (server.address() as { port: number }).port;
            try {
                box = await startFakeBox(); // only for liteConfig's address fields
                await start(
                    liteConfig({ homematicAddress: '127.0.0.1', homematicPort: String(port), useHttps: false }),
                );
                expect(adapter!.log.error.calledWithMatch(/Restarting in 30 seconds/)).to.equal(true);
            } finally {
                await new Promise(res => server.close(res));
            }
        });
    });

    describe('the messages of the instance settings', () => {
        it('pairs: shows the code, stores the token and the address the system answered', async () => {
            box = await startFakeBox();
            await start(liteConfig({ liteToken: '' }));
            const parts = liteUrlPartsOf(box.url);
            const pending = send(adapter!, onMessage, 'lite:pair', {
                address: parts.homematicAddress,
                port: parts.homematicPort,
                https: 'false',
            });
            // the code with the link to the system, live in info.pairing
            await waitFor(
                () => /Pairing code <b[^>]*>\d{6}<\/b>/.test(String(db.getState(`${NS}.info.pairing`)?.val)),
                5000,
                'the code',
            );
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain(`<a href="${box.url}" target="_blank"`);
            const [id] = [...box.pairings.keys()];
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain(box.pairingCode(id));
            box.approve(id);
            const response = await pending;
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain('Paired with');
            expect(response.saveConfig).to.equal(true);
            expect(response.native.daemon).to.equal('openccu-lite');
            expect(response.native.type).to.equal('xml');
            expect(response.native.homematicAddress).to.equal(parts.homematicAddress);
            expect(response.native.homematicPort).to.equal(parts.homematicPort);
            expect(response.native.useHttps).to.equal(false);
            expect(response.native.liteToken).to.match(/^olt_/);
            expect(response.native.liteFingerprint).to.equal('');
        });

        it('reports a rejected request, and a second request while one runs', async () => {
            box = await startFakeBox();
            await start(liteConfig({ liteToken: '' }));
            const parts = liteUrlPartsOf(box.url);
            const message = { address: parts.homematicAddress, port: parts.homematicPort, https: 'false' };
            adapter!.sendTo.resetHistory();
            const first = onMessage({ command: 'lite:pair', message, from: 'admin', callback: { id: 1 } } as any);
            await waitFor(
                () => String(db.getState(`${NS}.info.pairing`)?.val).includes('Pairing code'),
                5000,
                'the code',
            );
            await onMessage({ command: 'lite:pair', message, from: 'admin', callback: { id: 2 } } as any);
            box.pairings.get([...box.pairings.keys()][0])!.state = 'rejected';
            await first;
            const answers = (adapter!.sendTo.args as unknown[][]).map(a => a[2]);
            expect(answers).to.deep.include({ error: 'busy' });
            expect(answers).to.deep.include({ error: 'rejected' });
            expect(db.getState(`${NS}.info.pairing`)?.val).to.contain('rejected');
        });

        it('lists the interfaces of the system, or the ones lite-rpc carries without a token', async () => {
            box = await startFakeBox({ interfaces: [IFACE, { name: 'BidCos-RF', running: false }] });
            await start(liteConfig());
            const parts = liteUrlPartsOf(box.url);
            const list = await send(adapter!, onMessage, 'lite:interfaces', {
                address: parts.homematicAddress,
                port: parts.homematicPort,
                https: 'false',
                token: TOKEN,
                fingerprint: '',
            });
            expect(list).to.deep.equal([
                { value: 'BidCos-RF', label: 'BidCos-RF', description: 'not running' },
                { value: IFACE, label: IFACE, description: 'running' },
            ]);
            const fallback = await send(adapter!, onMessage, 'lite:interfaces', {
                address: parts.homematicAddress,
                token: '',
            });
            expect(fallback.map((i: { value: string }) => i.value)).to.deep.equal([
                'HmIP-RF',
                'BidCos-RF',
                'BidCos-Wired',
                'VirtualDevices',
            ]);
            const refused = await send(adapter!, onMessage, 'lite:interfaces', {
                ...parts,
                address: parts.homematicAddress,
                port: parts.homematicPort,
                https: 'false',
                token: 'olt_wrong',
            });
            expect(refused.length).to.equal(4);
            expect(adapter!.log.warn.calledWithMatch(/Cannot read the interfaces/)).to.equal(true);
        });

        it('answers an unknown lite command with an error', async () => {
            box = await startFakeBox();
            await start(liteConfig());
            expect(await send(adapter!, onMessage, 'lite:nothing', {})).to.deep.equal({ error: 'Unknown command' });
        });
    });
});

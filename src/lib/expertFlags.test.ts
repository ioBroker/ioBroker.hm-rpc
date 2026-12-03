import { expect } from 'chai';
import { describe, it } from 'mocha';
import { expertChanges, groupObjects, usedStateIds } from './expertFlags';

const NS = 'hm-rpc.0';
/** switch actuator, like the HmIP-BSM: a key channel and a switch channel */
const SWITCH = `${NS}.0001D3C99C0001`;
/** radiator thermostat, like the HmIP-eTRV-2 */
const THERMOSTAT = `${NS}.000A18A9A64DAD`;

type Objects = Record<string, ioBroker.Object>;

function device(objects: Objects, id: string, type: string): void {
    objects[id] = { _id: id, type: 'device', common: { name: type }, native: { TYPE: type } };
}

function channel(objects: Objects, id: string, type: string): void {
    objects[id] = { _id: id, type: 'channel', common: { name: type }, native: { TYPE: type } };
}

function state(
    objects: Objects,
    id: string,
    role: string,
    type: ioBroker.CommonType,
    common: Partial<ioBroker.StateCommon> = {},
): void {
    objects[id] = {
        _id: id,
        type: 'state',
        common: { name: id.split('.').pop()!, role, type, read: true, write: false, ...common },
        native: {},
    };
}

/** the objects of a switch actuator and a thermostat as the adapter creates them, and the states of the instance */
function installation(): Objects {
    const objects: Objects = {};

    device(objects, SWITCH, 'HmIP-BSM');
    channel(objects, `${SWITCH}.0`, 'MAINTENANCE');
    state(objects, `${SWITCH}.0.UNREACH`, 'indicator.unreach', 'boolean');
    state(objects, `${SWITCH}.0.LOW_BAT`, 'indicator.lowbat', 'boolean');
    state(objects, `${SWITCH}.0.CONFIG_PENDING`, 'indicator', 'boolean');
    state(objects, `${SWITCH}.0.DUTY_CYCLE`, 'indicator', 'boolean');
    state(objects, `${SWITCH}.0.UPDATE_PENDING`, 'indicator', 'boolean');
    state(objects, `${SWITCH}.0.ERROR_CODE`, 'value.error', 'number');
    state(objects, `${SWITCH}.0.FIRMWARE_UPDATE_STATE`, 'info.status', 'string');
    channel(objects, `${SWITCH}.1`, 'KEY_TRANSCEIVER');
    state(objects, `${SWITCH}.1.PRESS_SHORT`, 'button', 'boolean', { read: false, write: true });
    channel(objects, `${SWITCH}.3`, 'SWITCH_VIRTUAL_RECEIVER');
    state(objects, `${SWITCH}.3.STATE`, 'switch', 'boolean', { write: true });
    state(objects, `${SWITCH}.3.ON_TIME`, 'timer.off', 'number', { write: true });
    state(objects, `${SWITCH}.3.SECTION`, 'value', 'number');
    state(objects, `${SWITCH}.3.SECTION_STATUS`, 'value', 'number');

    device(objects, THERMOSTAT, 'HmIP-eTRV-2');
    channel(objects, `${THERMOSTAT}.0`, 'MAINTENANCE');
    state(objects, `${THERMOSTAT}.0.UNREACH`, 'indicator.unreach', 'boolean');
    state(objects, `${THERMOSTAT}.0.LOW_BAT`, 'indicator.lowbat', 'boolean');
    channel(objects, `${THERMOSTAT}.1`, 'HEATING_CLIMATECONTROL_TRANSCEIVER');
    state(objects, `${THERMOSTAT}.1.ACTUAL_TEMPERATURE`, 'value.temperature', 'number', { unit: '°C' });
    state(objects, `${THERMOSTAT}.1.SET_POINT_TEMPERATURE`, 'level.temperature', 'number', {
        write: true,
        unit: '°C',
        min: 4.5,
        max: 30.5,
    });
    state(objects, `${THERMOSTAT}.1.FROST_PROTECTION`, 'indicator', 'boolean');
    state(objects, `${THERMOSTAT}.1.QUICK_VETO_TIME`, 'value', 'number');

    state(objects, `${NS}.updated`, 'indicator', 'boolean');
    objects[`${NS}.info`] = {
        _id: `${NS}.info`,
        type: 'channel',
        common: { name: 'Information' },
        native: {},
    };
    state(objects, `${NS}.info.connection`, 'indicator.connected', 'boolean');

    return objects;
}

/** the IDs that need a change to the given value, relative to `top` */
function changed(objects: Objects, top: string, expert: boolean): string[] {
    return expertChanges(objects)
        .filter(change => change.expert === expert)
        .map(change => change.id.substring(top.length + 1))
        .sort();
}

describe('groupObjects', () => {
    it('groups every device, the info channel and the states at the top of the instance', () => {
        const groups = groupObjects(installation(), NS);
        expect([...groups.keys()].sort()).to.deep.equal([SWITCH, THERMOSTAT, `${NS}.info`, `${NS}.updated`].sort());
        expect(Object.keys(groups.get(THERMOSTAT)!)).to.have.length(9);
        expect(Object.keys(groups.get(`${NS}.info`)!)).to.deep.equal([`${NS}.info`, `${NS}.info.connection`]);
    });

    it('leaves out the objects of other instances', () => {
        const objects = installation();
        state(objects, 'hm-rpc.1.updated', 'indicator', 'boolean');
        state(objects, 'hm-rpc.01.updated', 'indicator', 'boolean');
        const ids = [...groupObjects(objects, NS).values()].flatMap(group => Object.keys(group));
        expect(ids).not.to.include('hm-rpc.1.updated');
        expect(ids).not.to.include('hm-rpc.01.updated');
    });
});

describe('usedStateIds', () => {
    it('takes the indicators of channel 0 into the devices of the other channels', () => {
        const used = usedStateIds(groupObjects(installation(), NS).get(SWITCH)!);
        expect(used).to.include(`${SWITCH}.3.STATE`);
        expect(used).to.include(`${SWITCH}.1.PRESS_SHORT`);
        expect(used).to.include(`${SWITCH}.0.UNREACH`);
        expect(used).to.include(`${SWITCH}.0.LOW_BAT`);
    });

    it('does not count the type "info", which takes every state', () => {
        const objects: Objects = {};
        device(objects, SWITCH, 'HmIP-BSM');
        channel(objects, `${SWITCH}.0`, 'MAINTENANCE');
        state(objects, `${SWITCH}.0.CONFIG_PENDING`, 'indicator', 'boolean');
        state(objects, `${SWITCH}.0.DUTY_CYCLE`, 'indicator', 'boolean');
        expect([...usedStateIds(objects)]).to.deep.equal([]);
    });
});

describe('expertChanges', () => {
    it('hides every state of a device the type-detector does not use', () => {
        const groups = groupObjects(installation(), NS);

        expect(changed(groups.get(SWITCH)!, SWITCH, true)).to.deep.equal([
            '0.CONFIG_PENDING',
            '0.DUTY_CYCLE',
            '0.ERROR_CODE',
            '0.FIRMWARE_UPDATE_STATE',
            '0.UPDATE_PENDING',
            '3.ON_TIME',
            '3.SECTION',
            '3.SECTION_STATUS',
        ]);
        expect(changed(groups.get(THERMOSTAT)!, THERMOSTAT, true)).to.deep.equal([
            '1.FROST_PROTECTION',
            '1.QUICK_VETO_TIME',
        ]);
    });

    it('hides the states of the instance itself', () => {
        const groups = groupObjects(installation(), NS);
        expect(expertChanges(groups.get(`${NS}.updated`)!)).to.deep.equal([{ id: `${NS}.updated`, expert: true }]);
        expect(expertChanges(groups.get(`${NS}.info`)!)).to.deep.equal([{ id: `${NS}.info.connection`, expert: true }]);
    });

    it('shows a state again that the type-detector uses', () => {
        const objects = groupObjects(installation(), NS).get(THERMOSTAT)!;
        objects[`${THERMOSTAT}.1.SET_POINT_TEMPERATURE`].common.expert = true;
        expect(changed(objects, THERMOSTAT, false)).to.deep.equal(['1.SET_POINT_TEMPERATURE']);
    });

    it('reports nothing for flags that are right', () => {
        const objects = groupObjects(installation(), NS).get(THERMOSTAT)!;
        for (const { id } of expertChanges(objects)) {
            objects[id].common.expert = true;
        }
        expect(expertChanges(objects)).to.deep.equal([]);
    });

    it('ignores channels and devices', () => {
        const objects = groupObjects(installation(), NS).get(SWITCH)!;
        const ids = expertChanges(objects).map(change => change.id);
        expect(ids).not.to.include(SWITCH);
        expect(ids).not.to.include(`${SWITCH}.0`);
    });
});

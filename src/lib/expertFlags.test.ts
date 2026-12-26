import { expect } from 'chai';
import { describe, it } from 'mocha';
import { expertChanges } from './expertFlags';

const NS = 'hm-rpc.0';

type Objects = Record<string, ioBroker.Object>;

/**
 * The objects of an instance with the given states
 *
 * @param ids IDs of the states, relative to the instance
 * @param expert value of `common.expert`, `undefined`: the states do not have it
 */
function states(ids: string[], expert?: boolean): Objects {
    const objects: Objects = {};
    for (const id of ids) {
        const parts = `${NS}.${id}`.split('.');
        const channel = parts.slice(0, -1).join('.');
        const device = parts.slice(0, -2).join('.');
        if (parts.length === 5) {
            objects[device] = { _id: device, type: 'device', common: { name: device }, native: {} };
            objects[channel] = { _id: channel, type: 'channel', common: { name: channel }, native: {} };
        }
        const common: ioBroker.StateCommon = { name: id, role: 'state', type: 'number', read: true, write: false };
        if (expert !== undefined) {
            // the type allows only `true`, the user can enter `false`
            (common as { expert?: boolean }).expert = expert;
        }
        objects[parts.join('.')] = { _id: parts.join('.'), type: 'state', common, native: {} };
    }
    return objects;
}

/** the IDs that need a change to the given value, relative to the instance */
function changed(objects: Objects, expert: boolean): string[] {
    return expertChanges(objects, NS)
        .filter(change => change.expert === expert)
        .map(change => change.id.substring(NS.length + 1));
}

/** what the users of 4.3.3 missed (#1602 and the forum) */
const MAIN_VALUES: Record<string, string[]> = {
    'HM-Sec-RHS': ['A.0.UNREACH', 'A.0.LOWBAT', 'A.1.STATE'],
    'HM-CC-VD': ['A.0.UNREACH', 'A.0.LOWBAT', 'A.1.VALVE_STATE', 'A.1.ERROR'],
    'HM-WDS100-C6-O': [
        'A.1.RAINING',
        'A.1.RAIN_COUNTER',
        'A.1.SUNSHINEDURATION',
        'A.1.WIND_DIRECTION',
        'A.1.WIND_DIRECTION_RANGE',
        'A.1.WIND_SPEED',
    ],
    'HmIP-SWSD': ['A.0.UNREACH', 'A.0.LOW_BAT', 'A.1.SMOKE_DETECTOR_ALARM_STATUS'],
    'HmIP-BROLL': ['A.3.LEVEL', 'A.3.ACTIVITY_STATE', 'A.4.LEVEL', 'A.4.STOP'],
    'HmIP-BDT': ['A.3.LEVEL', 'A.4.LEVEL'],
};

describe('expertChanges', () => {
    for (const [type, ids] of Object.entries(MAIN_VALUES)) {
        it(`leaves the values of ${type} visible and shows them again after 4.3.3`, () => {
            expect(expertChanges(states(ids), NS)).to.deep.equal([]);
            expect(changed(states(ids, true), false)).to.deep.equal(ids);
        });
    }

    it('hides the technical states', () => {
        const ids = ['A.0.CONFIG_PENDING', 'A.0.DUTY_CYCLE', 'A.0.RSSI_DEVICE', 'A.3.SECTION', 'A.4.ON_TIME'];
        expect(changed(states(ids), true)).to.deep.equal(ids);
    });

    it('hides a _STATUS only next to its value', () => {
        const ids = ['A.1.ACTUAL_TEMPERATURE', 'A.1.ACTUAL_TEMPERATURE_STATUS', 'A.2.HUMIDITY_STATUS'];
        expect(changed(states(ids), true)).to.deep.equal(['A.1.ACTUAL_TEMPERATURE_STATUS']);
    });

    it('treats the service messages of hm-rega like their data points', () => {
        const ids = ['A.0.CONFIG_PENDING_ALARM', 'A.0.LOWBAT_ALARM', 'A.0.UNREACH_ALARM'];
        expect(changed(states(ids), true)).to.deep.equal(['A.0.CONFIG_PENDING_ALARM']);
    });

    it('hides the states of the instance itself', () => {
        const ids = ['updated', 'info.connection', 'info.pairing'];
        expect(changed(states(ids), true)).to.deep.equal(ids);
    });

    it('respects `expert: false` set by the user', () => {
        expect(expertChanges(states(['A.0.RSSI_DEVICE', 'A.1.STATE'], false), NS)).to.deep.equal([]);
    });

    it('reports nothing for flags that are right', () => {
        expect(expertChanges(states(['A.0.RSSI_DEVICE'], true), NS)).to.deep.equal([]);
    });

    it('ignores channels, devices and the objects of other instances', () => {
        const objects = states(['A.0.CONFIG_PENDING']);
        const id = 'hm-rpc.01.A.0.CONFIG_PENDING';
        objects[id] = { ...objects[`${NS}.A.0.CONFIG_PENDING`], _id: id } as ioBroker.StateObject;
        expect(changed(objects, true)).to.deep.equal(['A.0.CONFIG_PENDING']);
    });
});

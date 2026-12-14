'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { selectLatestService, collectPages } = require('../src/renderer/recent-services');
test('suggests the last edited plan, not the furthest future service date', () => {
  const local = [{id:'future',serviceDate:'2027-01-01',updatedAt:'2026-09-01'}, {id:'recent-local',updatedAt:'2026-09-20'}];
  const community = [{syncId:'most-recent',serviceDate:'2026-09-20',changedAt:'2026-09-23'}, {syncId:'archived',status:'archived',changedAt:'2026-09-24'}];
  assert.equal(selectLatestService(local, community).id, 'most-recent');
  assert.equal(selectLatestService(local, []).id, 'recent-local');
  assert.equal(selectLatestService([], []), null);
});
test('follows local and Community pagination before choosing latest', async () => {
  const calls = [];
  const local = await collectPages(async options => {
    calls.push(options);
    return options.offset === 0 ? { items:[{id:'old',updatedAt:'2026-09-01'}],nextOffset:100 } : {items:[{id:'new',updatedAt:'2026-09-22'}],nextOffset:null};
  }, {local:true});
  assert.equal(calls[1].offset, 100);
  assert.equal(selectLatestService(local, []).id, 'new');
  const remote = await collectPages(async ({cursor}) => ({success:true,data:cursor ? {items:[{syncId:'new',changedAt:'2026-09-23'}],nextCursor:null} : {items:[],nextCursor:'page2'}}));
  assert.equal(selectLatestService(local, remote).source, 'community');
});
test('pagination failures cannot silently imply an authoritative empty library', async () => {
  await assert.rejects(collectPages(async () => ({success:false,error:{message:'Offline'}})), /Offline/);
  await assert.rejects(collectPages(async () => ({items:[],nextCursor:'same'})), /repeated/);
});
test('offers the service dated today, else the next within a week, else the last edited', () => {
  const { selectServiceForDate } = require('../src/renderer/recent-services');
  // The weekend of December 13: Sunday's plan was edited first, two others after it.
  const community = [
    { syncId: 'sunday-13', serviceDate: '2026-12-13', changedAt: '2026-12-12T09:23:50Z' },
    { syncId: 'saturday-12', serviceDate: '2026-12-12', changedAt: '2026-12-12T22:02:00Z' },
    { syncId: 'monday-14', serviceDate: '2026-12-14', changedAt: '2026-12-13T21:44:00Z' },
    { syncId: 'old', serviceDate: '2026-12-06', changedAt: '2026-12-06T07:08:00Z' },
  ];
  assert.deepEqual(selectServiceForDate([], community, '2026-12-13'), { service: { ...community[0], id: 'sunday-13', source: 'community' }, reason: 'today' });
  assert.equal(selectServiceForDate([], community, '2026-12-11').service.id, 'saturday-12', 'the nearest coming date');
  assert.equal(selectServiceForDate([], community, '2026-12-11').reason, 'upcoming');
  // Nothing within a week: the last edited, as before (never the furthest future plan).
  const far = [{ syncId: 'far', serviceDate: '2027-03-01', changedAt: '2026-11-01T00:00:00Z' }, { syncId: 'edited', serviceDate: '2026-10-01', changedAt: '2026-11-02T00:00:00Z' }];
  assert.deepEqual([selectServiceForDate([], far, '2026-11-03').service.id, selectServiceForDate([], far, '2026-11-03').reason], ['edited', 'latest']);
  // Two plans for today: the one edited last; archived plans never.
  const twice = [{ syncId: 'a', serviceDate: '2026-12-13', changedAt: '2026-12-10T00:00:00Z' }, { syncId: 'b', serviceDate: '2026-12-13', changedAt: '2026-12-11T00:00:00Z' },
    { syncId: 'c', serviceDate: '2026-12-13', changedAt: '2026-12-12T00:00:00Z', status: 'archived' }];
  assert.equal(selectServiceForDate([], twice, '2026-12-13').service.id, 'b');
  assert.equal(selectServiceForDate([], [], '2026-12-13').service, null);
});
test('lists the church services by date: today, then coming, then earlier', () => {
  const { servicesByDate } = require('../src/renderer/recent-services');
  const community = [
    { syncId: 'old', serviceDate: '2026-12-06' }, { syncId: 'next', serviceDate: '2026-12-20' }, { syncId: 'today', serviceDate: '2026-12-13' },
    { syncId: 'yesterday', serviceDate: '2026-12-12' }, { syncId: 'gone', serviceDate: '2026-12-27', status: 'archived' },
  ];
  assert.deepEqual(servicesByDate(community, '2026-12-13').map(item => item.id), ['today', 'next', 'yesterday', 'old']);
});

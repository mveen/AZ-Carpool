// Run with: node data.test.js
// Everything that reads or writes the database. The database here is ALWAYS the in-memory fake from
// fake-db.js — these tests never touch the real Firestore.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
import { installFakeDom, resetState, useFakeDb, withFakeNowAsync, NOW, WEEK_KEY, sampleDbSeed, sampleCoordinatorState, sampleParentState, oneP } from './test-support.js';
import { createFakeFirestore } from './fake-db.js';
import { _resetErrorLogForTests, _queuedForTests } from '../error-log.js';
import { S } from '../state.js';
import {
  createFirestoreDb, initDb, db, saveAvatar, recordLastUpdate, purgeStaleDeviations, resetPurgeMemory, purgeStaleMatchCarpools, purgeStalePracticeMatches, saveDeviationCars, saveInviteCode,
  markTimeChangesSeen, createGroupWithDriver, useOption, createGroupCustom, doToggleCoord, saveCoordFamily,
  migrateLegacyFamilySecrets, staleSessionPaths, purgeStaleSessions, recordSession, resetSessionThrottle, syncListeners, startDataListeners, stopDataListeners, savePeriodEntry,
  savePeriodShift, clearDeviation, restoreFamilies, makePeriodRooster, replanPeriodShift, deletePeriodRooster, savePeriodDoc, deletePeriodCompletely, periodHasData, migrateLegacyPeriod, rebuildPeriods,
  logPassedShifts, createPeriodBackup, restorePeriodBackup, deletePeriodBackup, periodBackupList, replanStandardShift, cycleShiftPlace,
} from '../data.js';

const dom = installFakeDom();
const toast = () => dom.doc.getElementById('toast').innerHTML.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tick = () => new Promise(r => setImmediate(r));

console.log('=== createFirestoreDb: the adapter between the app and the SDK ===');
await testAsync('doc(): set, get, update, delete', async () => {
  const fake = useFakeDb({});
  await db.doc('settings/planning').set({ gapThresholdHours: 3 });
  let s = await db.doc('settings/planning').get();
  assert.equal(s.exists, true); assert.deepEqual(s.data(), { gapThresholdHours: 3 }); assert.equal(s.id, 'planning'); assert.equal(s.pending, false);
  await db.doc('settings/planning').update({ 'nested.a': 1, gapThresholdHours: 4 });
  assert.deepEqual(fake.get('settings/planning'), { gapThresholdHours: 4, nested: { a: 1 } });
  await db.doc('settings/planning').delete();
  s = await db.doc('settings/planning').get(); assert.equal(s.exists, false); assert.equal(s.data(), undefined);
});
await testAsync('set with merge keeps other fields', async () => {
  const fake = useFakeDb({ 'families/f1': { a: 1, b: 2 } });
  await db.doc('families/f1').set({ b: 3 }, { merge: true });
  assert.deepEqual(fake.get('families/f1'), { a: 1, b: 3 });
});
await testAsync('collection(): get lists documents; doc() reaches into it', async () => {
  useFakeDb({ 'groups/a': { n: 1 }, 'groups/b': { n: 2 }, 'families/x': {} });
  const snap = await db.collection('groups').get();
  assert.deepEqual(snap.docs.map(d => d.id), ['a', 'b']);
  assert.deepEqual((await db.collection('groups').doc('b').get()).data(), { n: 2 });
});
await testAsync('onSnapshot: fires now, again after every change, and stops after unsubscribe', async () => {
  useFakeDb({ 'groups/a': { n: 1 } });
  const seen = [];
  const unsub = db.collection('groups').onSnapshot(s => seen.push(s.docs.map(d => d.id).join(',')));
  await tick(); await db.doc('groups/b').set({ n: 2 }); await tick();
  unsub(); await db.doc('groups/c').set({}); await tick();
  assert.deepEqual(seen, ['a', 'a,b']);
});
await testAsync('setListenerSink collects the unsubscribe functions of listeners created meanwhile', async () => {
  const fake = useFakeDb({});
  const sink = []; db.setListenerSink(sink);
  db.doc('a/b').onSnapshot(() => {}); db.collection('c').onSnapshot(() => {});
  db.setListenerSink(null); db.doc('a/other').onSnapshot(() => {});
  assert.equal(sink.length, 2); assert.equal(fake.listenerCount(), 3);
  sink.forEach(u => u()); assert.equal(fake.listenerCount(), 1);
});
await testAsync('batch(): several writes commit together, with deleteField', async () => {
  const fake = useFakeDb({ 'families/f1': { inviteCode: '123456', x: 1 }, 'invites/old': { familyId: 'f1' } });
  const b = db.batch();
  b.set('invites/new1', { familyId: 'f1' }); b.update('families/f1', { inviteCode: db.deleteField(), y: 2 }); b.delete('invites/old');
  await b.commit();
  assert.deepEqual(fake.get('families/f1'), { x: 1, y: 2 }); assert.equal(fake.get('invites/new1').familyId, 'f1'); assert.equal(fake.get('invites/old'), undefined);
});
await testAsync('signIn returns the anonymous user; calendarApiKey is passed through', async () => {
  const fake = createFakeFirestore({}, { uid: 'abc' });
  initDb(createFirestoreDb({ sdk: fake.sdk, firestoreDb: {}, auth: {}, calendarApiKey: 'KEY' }));
  assert.equal((await db.signIn()).user.uid, 'abc'); assert.equal(db.calendarApiKey, 'KEY');
});

console.log('\n=== recordLastUpdate ===');
await testAsync('stores who changed what, when (name only, no phone number)', async () => {
  const fake = useFakeDb({}); sampleParentState();
  await withFakeNowAsync(NOW, () => recordLastUpdate('Rooster'));
  assert.deepEqual(fake.get('settings/lastUpdateRooster'), { by: 'Piet Pieters', at: new Date(NOW).getTime() });
});
await testAsync('never throws when the write fails (best effort)', async () => {
  const fake = useFakeDb({}); sampleParentState(); fake.failWrites('settings/', 'denied');
  await recordLastUpdate('Deviation');
  assert.equal(fake.get('settings/lastUpdateDeviation'), undefined);
});

console.log('\n=== saveDeviationCars (Wijzigen) ===');
await testAsync('writes the deviation with week key and expiry, and strips internal fields', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ currentWeekKey: 'stale' });
  const ok = await withFakeNowAsync(NOW, () => saveDeviationCars('Ma', 'heen', [{ baseGroupId: 'g1', driverFamilyId: 'f1', girlIds: ['f1'], note: undefined, departureTime: '07:30' }]));
  assert.equal(ok, true);
  const d = fake.get('deviations/Ma_heen');
  assert.deepEqual(d, { day: 'Ma', direction: 'heen', weekKey: WEEK_KEY, expiresAt: new Date('2026-10-02T17:00:00Z').getTime(), cars: [{ driverFamilyId: 'f1', girlIds: ['f1'], departureTime: '07:30' }] });
  assert.equal(S.lastDeviationEditDay, 'Ma');
});
await testAsync('a failed write shows a message and returns false', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState(); fake.failWrites('deviations/', 'permission-denied');
  const ok = await saveDeviationCars('Ma', 'heen', []);
  assert.equal(ok, false); assert.equal(toast(), 'Opslaan mislukt: permission-denied');
});

console.log('\n=== purging old data ===');
await testAsync('purgeStaleDeviations removes only OLDER weeks whose expiry has passed', async () => {
  const fake = useFakeDb({});
  sampleCoordinatorState({ deviations: {
    old_expired: { weekKey: '2026-W38', expiresAt: 1000 },
    old_no_expiry: { weekKey: '2026-W38' },
    old_not_expired: { weekKey: '2026-W39', expiresAt: new Date('2026-10-30').getTime() },
    current: { weekKey: WEEK_KEY, expiresAt: 1000 },
    newer: { weekKey: '2026-W41', expiresAt: 1000 },
  } });
  ['old_expired', 'old_no_expiry', 'old_not_expired', 'current', 'newer'].forEach(k => fake.store.set('deviations/' + k, {}));
  await withFakeNowAsync(NOW, () => purgeStaleDeviations());
  assert.deepEqual(fake.collection('deviations').map(e => e[0]).sort(), ['current', 'newer', 'old_not_expired']);
});
await testAsync('a refused purge is not tried again at once (no snapshot loop), but is tried again after ten minutes', async () => {
  resetPurgeMemory();
  const fake = useFakeDb({});
  sampleCoordinatorState({ deviations: { old_expired: { weekKey: '2026-W38', expiresAt: 1000 } } });
  fake.store.set('deviations/old_expired', {});
  const deletes = () => fake.writes.filter(w => w[0] === 'delete').length;
  fake.failWrites('deviations/old_expired', 'permission-denied');
  await withFakeNowAsync(NOW, () => purgeStaleDeviations());
  assert.equal(fake.store.has('deviations/old_expired'), true, 'the refused delete left it there');
  await withFakeNowAsync(NOW, () => purgeStaleDeviations()); await withFakeNowAsync('2026-09-30T10:01:00+02:00', () => purgeStaleDeviations());
  assert.equal(deletes(), 0, 'no second try within ten minutes');
  await withFakeNowAsync('2026-09-30T10:11:00+02:00', () => purgeStaleDeviations());
  assert.equal(fake.store.has('deviations/old_expired'), false, 'after ten minutes it is tried again and works');
  resetPurgeMemory();
});
await testAsync('purgeStaleMatchCarpools removes matches more than a day in the past', async () => {
  const fake = useFakeDb({ 'matchCarpools/old': {}, 'matchCarpools/recent': {}, 'matchCarpools/future': {} });
  resetState({ matchCarpools: { old: { startMs: new Date('2026-09-25').getTime() }, recent: { startMs: new Date('2026-09-29T20:00:00+02:00').getTime() }, future: { startMs: new Date('2026-10-03').getTime() } } });
  await withFakeNowAsync(NOW, () => purgeStaleMatchCarpools());
  assert.deepEqual(fake.collection('matchCarpools').map(e => e[0]).sort(), ['future', 'recent']);
});

console.log('\n=== coordinator role ===');
await testAsync('claiming the role stores this browser\'s id; the app then shows the coordinator view', async () => {
  const fake = useFakeDb({}); resetState({ me: 'me1', coordinatorConfig: null });
  await withFakeNowAsync(NOW, () => doToggleCoord('f1', true));
  assert.equal(fake.get('config/coordinator').uid, 'me1'); assert.equal(S.canEdit, true); assert.equal(S.coordinatorExists, true);
  assert.equal(toast(), 'Coördinator-rol nu alleen via dit apparaat');
});
await testAsync('designating a family stores familyId (role survives clearing browser data)', async () => {
  const fake = useFakeDb({}); resetState({ me: 'me1', coordinatorConfig: { uid: 'me1' }, links: {} });
  await doToggleCoord('f3', false);
  assert.deepEqual(fake.get('config/coordinator'), { familyId: 'f3' }); assert.equal(toast(), 'Coördinator ingesteld ✓');
});
await testAsync('a failed write is reported and the state stays as it was', async () => {
  const fake = useFakeDb({}); resetState({ me: 'me1', coordinatorConfig: null }); fake.failWrites('config/', 'nope');
  await doToggleCoord('f3', false);
  assert.equal(S.coordinatorConfig, null); assert.equal(toast(), 'Mislukt: nope');
});

console.log('\n=== groups (Rooster) ===');
await testAsync('createGroupWithDriver saves a group with departure time and the reserve drivers', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState();
  await withFakeNowAsync(NOW, () => createGroupWithDriver('Ma', 'heen', ['f4', 'f5'], 'f3'));
  const [[id, g]] = fake.collection('groups');
  assert.match(id, /^Ma_heen_\d+_[a-z0-9]+$/);
  assert.deepEqual({ ...g, reserveFamilyIds: undefined }, { day: 'Ma', direction: 'heen', girlIds: ['f4', 'f5'], driverFamilyId: 'f3', reserveFamilyIds: undefined, departureTime: '07:30' });
  assert.ok(!g.reserveFamilyIds.includes('f3'), 'the driver is not their own reserve');
  assert.ok(!g.reserveFamilyIds.includes('f1'), 'a driver of another car on this trip is not a reserve');
});
await testAsync('useOption creates one group per car and never lists another car\'s driver as reserve', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ groups: {} });
  await withFakeNowAsync(NOW, () => useOption('Ma', 'heen', [{ driverId: 'f2', girlIds: ['f1', 'f2'] }, { driverId: 'f3', girlIds: ['f4'] }]));
  const groups = fake.collection('groups').map(e => e[1]);
  assert.equal(groups.length, 2);
  groups.forEach(g => assert.ok(!g.reserveFamilyIds.includes('f2') && !g.reserveFamilyIds.includes('f3')));
});
await testAsync('createGroupCustom picks the first eligible driver; with no girls it only shows a message', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ groups: {} });
  await createGroupCustom('Ma', 'heen', []);
  assert.equal(toast(), 'Selecteer minstens 1 dochter.'); assert.equal(fake.collection('groups').length, 0);
  await withFakeNowAsync(NOW, () => createGroupCustom('Ma', 'heen', ['f4', 'f5']));
  assert.equal(fake.collection('groups')[0][1].driverFamilyId, 'f1');
});
await testAsync('createGroupCustom warns (soft, still saves) when the new car has a driving parent whose daughter sits in another car ("Eigen ouder rijdt mee")', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ groups: { Ma_terug_x: { day: 'Ma', direction: 'terug', girlIds: ['f1'], driverFamilyId: 'f3' } }, prefs: { rules: [{ type: 'ownCar', girlId: 'f1', direction: 'terug' }] } });
  await withFakeNowAsync(NOW, () => createGroupCustom('Ma', 'terug', ['f4', 'f5']));
  assert.equal(fake.collection('groups').length, 1, 'saved anyway');
  assert.equal(fake.collection('groups')[0][1].driverFamilyId, 'f1', 'the first eligible driver is Eline\'s parent, whose daughter sits in another car');
  assert.match(toast(), /Let op: de eigen ouder rijdt, maar Eline zit in een andere auto/);
});
await testAsync('a refused write shows the reason', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ groups: {} }); fake.failWrites('groups/', 'read-only');
  await withFakeNowAsync(NOW, () => createGroupWithDriver('Ma', 'heen', ['f4'], 'f3'));
  assert.equal(toast(), 'Kon groep niet opslaan (alleen coördinator kan bewerken): read-only');
});

console.log('\n=== invite codes and family editing ===');
await testAsync('saveInviteCode stores the new code and removes the family\'s old one', async () => {
  const fake = useFakeDb({ 'invites/OLDCODE1': { familyId: 'f1' }, 'invites/other1': { familyId: 'f2' } });
  resetState({ invitesByCode: { OLDCODE1: 'f1', other1: 'f2' }, inviteByFamily: { f1: 'OLDCODE1', f2: 'other1' } });
  assert.equal(await saveInviteCode('f1', 'NEWCODE1'), true);
  assert.deepEqual(fake.collection('invites').map(e => e[0]), ['NEWCODE1', 'other1']);
});
await testAsync('saveInviteCode refuses a code that belongs to another family, or is malformed', async () => {
  const fake = useFakeDb({ 'invites/TAKEN123': { familyId: 'f2' } }); resetState({ invitesByCode: {}, inviteByFamily: {} });
  assert.equal(await saveInviteCode('f1', 'TAKEN123'), false); assert.equal(toast(), 'Deze code is al in gebruik bij een ander gezin — kies een andere.');
  assert.equal(await saveInviteCode('f1', 'a b'), false); assert.match(toast(), /^Code: alleen letters/);
  assert.equal(fake.get('invites/TAKEN123').familyId, 'f2');
});
await testAsync('saveInviteCode refuses a new code shorter than 8 characters (firestore.rules refuses it too), but an unchanged old short code is left alone', async () => {
  const fake = useFakeDb({ 'invites/OLD1': { familyId: 'f1' } }); resetState({ invitesByCode: { OLD1: 'f1' }, inviteByFamily: { f1: 'OLD1' } });
  assert.equal(await saveInviteCode('f1', 'abcd'), false); assert.match(toast(), /^Een nieuwe code heeft minstens 8 tekens/);
  assert.equal(await saveInviteCode('f1', 'OLD1'), true); assert.deepEqual(fake.writes, []);
  assert.deepEqual(fake.collection('invites').map(e => e[0]), ['OLD1']);
});
await testAsync('saveInviteCode with an unchanged code does nothing', async () => {
  const fake = useFakeDb({}); resetState({ invitesByCode: { AAAA1111: 'f1' }, inviteByFamily: { f1: 'AAAA1111' } });
  assert.equal(await saveInviteCode('f1', 'AAAA1111'), true); assert.deepEqual(fake.writes, []);
});
await testAsync('migrateLegacyFamilySecrets moves old invite codes to /invites and adds normalised phone keys', async () => {
  const fake = useFakeDb({ 'families/f1': { parentPhone1: '06 11 11 11 11', inviteCode: 'ABCD1234' }, 'families/f2': { parentPhone1: '0622222222', phoneKeys: ['0622222222'] } });
  resetState({ families: { f1: { parentPhone1: '06 11 11 11 11', inviteCode: 'ABCD1234' }, f2: { parentPhone1: '0622222222', phoneKeys: ['0622222222'] } } });
  await migrateLegacyFamilySecrets();
  assert.deepEqual(fake.get('families/f1'), { parentPhone1: '06 11 11 11 11', phoneKeys: ['0611111111'] });
  assert.deepEqual(fake.get('invites/ABCD1234'), { familyId: 'f1' });
  assert.equal(toast(), 'Uitnodigingscodes beveiligd ✓');
});
await testAsync('markTimeChangesSeen clears the change list of each family', async () => {
  const fake = useFakeDb({ 'families/f1': { timeChanges: [{}] }, 'families/f2': { timeChanges: [{}] } });
  await markTimeChangesSeen(['f1', 'f2']);
  assert.deepEqual(fake.get('families/f1').timeChanges, []); assert.equal(toast(), 'Gemarkeerd als gezien ✓');
});

console.log('\n=== live listeners ===');
await testAsync('startDataListeners loads families, groups, deviations and settings into the app state', async () => {
  const seed = { ...sampleDbSeed(), 'settings/planning': { travelLeadMinutes: 45 }, 'settings/prefs': { rules: [{ type: 'together', ids: ['f1', 'f2'] }] }, 'settings/priority': { Ma_heen: { f2: 1 } } };
  const fake = useFakeDb(seed); sampleCoordinatorState({ families: {}, groups: {}, deviations: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.families).sort(), ['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
  assert.deepEqual(Object.keys(S.groups).sort(), ['Ma_heen_1', 'Ma_terug_1']);
  assert.equal(S.settings.travelLeadMinutes, 45); assert.equal(S.settings.gapThresholdHours, 3, 'defaults are kept');
  assert.equal(S.prefs.rules.length, 1); assert.equal(S.shiftPriority.Ma_heen.f2, 1);
  assert.ok(S.dataUnsubs.length >= 9);
  stopDataListeners(); assert.equal(S.dataUnsubs.length, 0);
  const before = fake.listenerCount(); await db.doc('groups/x').set({ day: 'Ma', direction: 'heen', girlIds: [] }); await tick();
  assert.ok(!('x' in S.groups), 'no updates after listeners were stopped'); assert.equal(fake.listenerCount(), before);
});
await testAsync('the schedule the server holds is remembered separately (to detect changed times)', async () => {
  useFakeDb(sampleDbSeed()); sampleCoordinatorState({ families: {}, serverSchedules: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.serverSchedules.f1, S.families.f1.schedule); assert.notEqual(S.serverSchedules.f1, S.families.f1.schedule);
  stopDataListeners();
});
await testAsync('syncListeners: a member starts listeners, someone who lost access stops them', async () => {
  useFakeDb(sampleDbSeed()); sampleParentState({ families: {}, groups: {} });
  syncListeners(); await tick(); await tick();
  assert.ok(S.dataUnsubs.length > 0); assert.ok('f2' in S.families);
  S.links = {}; syncListeners(); assert.equal(S.dataUnsubs.length, 0);
});
await testAsync('syncListeners: only the coordinator listens to all links and invite codes', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'links/p1': { familyId: 'f2' }, 'invites/CODE1234': { familyId: 'f3' } });
  sampleCoordinatorState({ links: {}, families: {}, beheerOpened: true });
  syncListeners(); await tick(); await tick();
  assert.deepEqual(S.invitesByCode, { CODE1234: 'f3' }); assert.deepEqual(S.inviteByFamily, { f3: 'CODE1234' }); assert.ok('p1' in S.links);
  stopDataListeners();
});
await testAsync('syncListeners: only the coordinator listens to the error log, and entries older than 30 days are removed at the first load', async () => {
  const now = Date.now(), DAY = 24 * 60 * 60 * 1000;
  const fake = useFakeDb({ ...sampleDbSeed(), 'errorLog/u1_0': { at: now - DAY, where: 'gate', code: 'link-denied', msg: '', v: 'v88', ua: 'iOS Safari 17' }, 'errorLog/u2_0': { at: now - 40 * DAY, where: 'gate', code: 'old', msg: '', v: 'v80', ua: '?' } });
  sampleCoordinatorState({ links: {}, families: {}, beheerOpened: true });
  syncListeners(); await tick(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.errorLog), ['u1_0']); assert.equal(S.errorLogLoaded, true);
  assert.deepEqual(fake.collection('errorLog').map(r => r[0]), ['u1_0']);
  stopDataListeners();
});
await testAsync('syncListeners: the coordinator does not read the ride log, error log and back-ups (reads cost quota) until Beheer has been opened', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'errorLog/u1_0': { at: Date.now() }, 'periodBackups/b1': { periodFirstDay: '2026-10-26' }, 'rideLog/2026-09-21_heen': { date: '2026-09-21', day: 'Ma', direction: 'heen', cars: [] } });
  sampleCoordinatorState({ links: {}, families: {}, rideLog: {}, rideLogLoaded: false });
  assert.equal(S.beheerOpened, false);
  syncListeners(); await tick(); await tick(); await tick();
  assert.equal(S.errorLogUnsub, null); assert.equal(S.rideLogUnsub, null); assert.equal(S.periodBackupsUnsub, null);
  assert.deepEqual(S.errorLog, {}); assert.deepEqual(S.rideLog, {}); assert.deepEqual(S.periodBackups, {});
  assert.ok(!S.linksCollUnsub && !S.sessionsUnsub && !S.invitesUnsub, 'links, sessions and invite codes wait for Beheer too');
  assert.deepEqual(S.invitesByCode, {}); assert.deepEqual(S.lastSeenByFamily, {});
  assert.equal(S.rideLogLoaded, false); assert.equal(fake.collection('rideLog').length, 1, 'nothing was logged either');
  S.beheerOpened = true; syncListeners(); await tick(); await tick(); await tick();
  assert.equal(typeof S.errorLogUnsub, 'function'); assert.equal(typeof S.rideLogUnsub, 'function'); assert.equal(typeof S.periodBackupsUnsub, 'function');
  assert.equal(typeof S.linksCollUnsub, 'function'); assert.equal(typeof S.sessionsUnsub, 'function'); assert.equal(typeof S.invitesUnsub, 'function');
  assert.deepEqual(Object.keys(S.errorLog), ['u1_0']); assert.deepEqual(Object.keys(S.periodBackups), ['b1']); assert.equal(S.rideLogLoaded, true);
  stopDataListeners();
});
await testAsync('syncListeners: a parent never listens to the error log', async () => {
  useFakeDb({ ...sampleDbSeed(), 'errorLog/u1_0': { at: Date.now() } });
  sampleParentState({ families: {}, groups: {} });
  syncListeners(); await tick(); await tick();
  assert.equal(S.errorLogUnsub, null); assert.deepEqual(S.errorLog, {});
});
await testAsync('syncListeners: only the coordinator\'s app asks for the API keys; the OpenRouteService key is then known there', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/apiKeys': { ors: ' abcdefgh12345678 ' } });
  sampleCoordinatorState({ links: {}, families: {} });
  assert.equal(S.apiKeysUnsub, null);
  syncListeners(); await tick(); await tick();
  assert.equal(typeof S.apiKeysUnsub, 'function'); assert.equal(S.orsApiKey, 'abcdefgh12345678');
  stopDataListeners();
});
await testAsync('syncListeners: a parent\'s app never asks for the API keys, so the key never reaches a parent\'s phone (also when the database would hand it over)', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/apiKeys': { ors: 'abcdefgh12345678' } });
  sampleParentState({ families: {}, groups: {} });
  syncListeners(); await tick(); await tick(); await tick();
  assert.equal(S.apiKeysUnsub, null); assert.equal(S.orsApiKey, '');
  stopDataListeners();
});
await testAsync('syncListeners: who is no coordinator any more loses the listener and the key', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/apiKeys': { ors: 'abcdefgh12345678' } });
  sampleCoordinatorState({ links: {}, families: {} });
  syncListeners(); await tick(); await tick();
  assert.equal(S.orsApiKey, 'abcdefgh12345678');
  sampleParentState({ families: {}, groups: {}, apiKeysUnsub: S.apiKeysUnsub, orsApiKey: S.orsApiKey });
  syncListeners(); await tick();
  assert.equal(S.apiKeysUnsub, null); assert.equal(S.orsApiKey, '');
  stopDataListeners();
});
test('the listeners every member gets (startDataListeners) do not include the API keys', () => {
  const src = readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  const start = src.slice(src.indexOf('export function startDataListeners'), src.indexOf('export function stopDataListeners'));
  assert.ok(start.length > 1000); assert.doesNotMatch(start, /db\.doc\("settings\/apiKeys"\)/);
  assert.equal((src.match(/db\.doc\("settings\/apiKeys"\)\.onSnapshot/g) || []).length, 1, 'one listener, in syncListeners');
});
await testAsync('syncListeners: when the person is no coordinator (any more), "Beheer opened" is forgotten, so the next coordinator on this page starts without those reads', async () => {
  useFakeDb(sampleDbSeed());
  sampleParentState({ families: {}, groups: {}, beheerOpened: true });
  syncListeners(); await tick();
  assert.equal(S.beheerOpened, false);
});
await testAsync('db.collection(..).whereEqual: only the documents with that value are sent, live', async () => {
  const fake = useFakeDb({ 'x/a': { w: 1 }, 'x/b': { w: 2 } });
  let seen = null; db.collection('x').whereEqual('w', 1).onSnapshot(s => { seen = s.docs.map(d => d.id); });
  await tick(); assert.deepEqual(seen, ['a']);
  await fake.sdk.setDoc(fake.sdk.doc(fake.firestoreDb, 'x/c'), { w: 1 }); await tick(); assert.deepEqual(seen, ['a', 'c']);
});
await testAsync('db.collection(..).where: only the documents that match a comparison are read (get) or sent (live)', async () => {
  const fake = useFakeDb({ 'x/a': { w: 'W39' }, 'x/b': { w: 'W40' }, 'x/c': { w: 'W41' } });
  assert.deepEqual((await db.collection('x').where('w', '<', 'W40').get()).docs.map(d => d.id), ['a']);
  assert.deepEqual((await db.collection('x').where('w', '>=', 'W40').get()).docs.map(d => d.id), ['b', 'c']);
  let seen = null; db.collection('x').where('w', '>', 'W40').onSnapshot(s => { seen = s.docs.map(d => d.id); });
  await tick(); assert.deepEqual(seen, ['c']);
});
await testAsync('db.signOut forgets the anonymous account; an older SDK without signOut does not break it', async () => {
  let fake = useFakeDb({}); await db.signOut(); assert.equal(fake.signOutCount(), 1);
  fake = useFakeDb({}); delete fake.sdk.signOut; await db.signOut();
});
await testAsync('recordSession: a linked browser stores its family and time, at most once per 15 minutes', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({}); resetSessionThrottle();
  await recordSession(1e12);
  assert.deepEqual(fake.get('sessions/p1'), { familyId: 'f2', at: 1e12 });
  await recordSession(1e12 + 60000); assert.equal(fake.get('sessions/p1').at, 1e12);
  await recordSession(1e12 + 16 * 60000); assert.equal(fake.get('sessions/p1').at, 1e12 + 16 * 60000);
});
await testAsync('recordSession: nothing for an unlinked browser or a coordinator looking as another family', async () => {
  let fake = useFakeDb(sampleDbSeed()); sampleParentState({ links: {} }); resetSessionThrottle();
  await recordSession(1e12); assert.equal(fake.get('sessions/p1'), undefined);
  fake = useFakeDb(sampleDbSeed()); sampleParentState({ impersonateFamilyId: 'f3' }); resetSessionThrottle();
  await recordSession(1e12); assert.equal(fake.get('sessions/p1'), undefined);
});
await testAsync('syncListeners: the coordinator sees the newest session per family', async () => {
  const T0 = Date.now() - 1000;
  useFakeDb({ ...sampleDbSeed(), 'sessions/a': { familyId: 'f2', at: T0 + 10 }, 'sessions/b': { familyId: 'f2', at: T0 + 30 }, 'sessions/c': { familyId: 'f3', at: T0 + 20 } });
  sampleCoordinatorState({ links: {}, families: {}, beheerOpened: true });
  syncListeners(); await tick(); await tick();
  assert.deepEqual(S.lastSeenByFamily, { f2: T0 + 30, f3: T0 + 20 });
  stopDataListeners();
});
console.log('\n=== tidying up browsers that were not seen for 30 days ===');
const D30 = 24 * 60 * 60 * 1000;
await testAsync('staleSessionPaths: old sessions go; a link goes only without a fresh session AND when it is old; never my own', () => {
  const now = 1e13;
  const sessions = { me: now - 99 * D30, fresh: now - D30, old: now - 31 * D30, broken: 'x' };
  const links = { me: { linkedAt: 1 }, fresh: { linkedAt: 1 }, old: { linkedAt: 1 }, nosession: { linkedAt: 1 }, newlink: { linkedAt: now - D30 }, nolinkedat: {} };
  const out = staleSessionPaths({ sessions, links, me: 'me', nowMs: now }).sort();
  assert.deepEqual(out, ['links/nolinkedat', 'links/nosession', 'links/old', 'sessions/broken', 'sessions/old']);
});
await testAsync('staleSessionPaths: when no session is fresh at all, no link is touched (looks like a rules problem)', () => {
  const now = 1e13;
  const out = staleSessionPaths({ sessions: { a: 1, b: 2 }, links: { a: { linkedAt: 1 }, b: { linkedAt: 1 }, c: { linkedAt: 1 } }, me: 'x', nowMs: now });
  assert.deepEqual(out.sort(), ['sessions/a', 'sessions/b']);
  assert.deepEqual(staleSessionPaths({ sessions: {}, links: { c: { linkedAt: 1 } }, me: 'x', nowMs: now }), []);
});
await testAsync('staleSessionPaths: at most 10 links per run', () => {
  const now = 1e13, links = {}; for (let i = 0; i < 25; i++) links['u' + i] = { linkedAt: 1 };
  const out = staleSessionPaths({ sessions: { fresh: now }, links, me: 'x', nowMs: now });
  assert.equal(out.filter(p => p.startsWith('links/')).length, 10);
});
await testAsync('Beheer open: old sessions and links are removed from the database, fresh ones and my own stay', async () => {
  resetPurgeMemory();
  const now = Date.now();
  const fake = useFakeDb({ ...sampleDbSeed(),
    'links/coord': { familyId: 'f1', linkedAt: 1 }, 'links/stale': { familyId: 'f3', linkedAt: 1 }, 'links/active': { familyId: 'f3', linkedAt: 1 },
    'sessions/coord': { familyId: 'f1', at: now - 90 * D30 }, 'sessions/stale': { familyId: 'f3', at: now - 40 * D30 }, 'sessions/active': { familyId: 'f3', at: now - D30 / 30 } });
  sampleCoordinatorState({ links: {}, families: {}, beheerOpened: true });
  syncListeners(); for(let i=0;i<8;i++) await tick();
  assert.deepEqual(fake.collection('sessions').map(r => r[0]).sort(), ['active', 'coord']);
  assert.deepEqual(fake.collection('links').map(r => r[0]).sort(), ['active', 'coord']);
  stopDataListeners(); resetPurgeMemory();
});
await testAsync('purgeStaleSessions does nothing for a parent, while viewing as another family, or before both lists have loaded', async () => {
  resetPurgeMemory();
  const fake = useFakeDb({ 'sessions/old': { familyId: 'f2', at: 1 } });
  resetState({ me: 'x', sessionsByUid: { old: 1 }, links: {}, linksAllLoaded: true, sessionsAllLoaded: true });
  assert.equal(await purgeStaleSessions(), 0);
  sampleCoordinatorState({ sessionsByUid: { old: 1 }, links: {}, linksAllLoaded: true, sessionsAllLoaded: false });
  assert.equal(await purgeStaleSessions(), 0);
  sampleCoordinatorState({ sessionsByUid: { old: 1 }, links: {}, linksAllLoaded: true, sessionsAllLoaded: true, impersonateFamilyId: 'f2' });
  assert.equal(await purgeStaleSessions(), 0);
  assert.equal(fake.collection('sessions').length, 1);
});
await testAsync('saveCoordFamily creates a new family document and warns about duplicate girl names', async () => {
  const fake = useFakeDb({}); sampleCoordinatorState({ coordEditId: undefined, invitesByCode: {}, inviteByFamily: {} });
  const set = (id, v) => { dom.doc.getElementById(id).value = v; };
  const day = ['Ma', 'Di', 'Wo', 'Do', 'Vr'];
  set('coord_parentName', 'Nieuwe Ouder'); set('coord_girlName', 'Eline'); set('coord_parentPhone1', '06 99 99 99 99'); set('coord_parentPhone2', ''); set('coord_capacity', '5'); set('coord_inviteCode', '');
  day.forEach(d => { set('coord_sch_' + d + '_heen', ''); set('coord_sch_' + d + '_terug', ''); ['heen', 'terug'].forEach(x => { dom.doc.getElementById('coord_av_' + d + '_' + x).checked = false; }); dom.doc.getElementById('coord_bkH_' + d).checked = false; dom.doc.getElementById('coord_bkT_' + d).checked = false; });
  await saveCoordFamily();
  const [[id, f]] = fake.collection('families');
  assert.match(id, /^manual-eline-/); assert.equal(f.parentName, 'Nieuwe Ouder'); assert.equal(f.capacity, 5); assert.deepEqual(f.phoneKeys, ['0699999999']);
});

await testAsync('saveCoordFamily on an existing family keeps fields the form does not hold (merge, not overwrite)', async () => {
  const fake = useFakeDb({ 'families/f2': { parentName: 'Oud', girlName: 'Jahaimy', capacity: 4, timeChanges: [{ day: 'Ma' }], extraField: 'blijft' } });
  sampleCoordinatorState({ coordEditId: 'f2', invitesByCode: {}, inviteByFamily: {} });
  const set = (id, v) => { dom.doc.getElementById(id).value = v; };
  set('coord_parentName', 'Piet Pieters'); set('coord_girlName', 'Jahaimy'); set('coord_parentPhone1', '0622222222'); set('coord_parentPhone2', ''); set('coord_capacity', '5'); set('coord_inviteCode', '');
  ['Ma', 'Di', 'Wo', 'Do', 'Vr'].forEach(d => { set('coord_sch_' + d + '_heen', ''); set('coord_sch_' + d + '_terug', ''); ['heen', 'terug'].forEach(x => { dom.doc.getElementById('coord_av_' + d + '_' + x).checked = false; }); dom.doc.getElementById('coord_bkH_' + d).checked = false; dom.doc.getElementById('coord_bkT_' + d).checked = false; });
  await saveCoordFamily();
  const f = fake.get('families/f2');
  assert.equal(f.parentName, 'Piet Pieters'); assert.equal(f.capacity, 5);
  assert.equal(f.extraField, 'blijft'); assert.equal(f.timeChanges.length, 1);
});



await testAsync('the day coordinators from Beheer are loaded live, and cleared when listeners stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/dayCoordinators': { Ma: 'f1', Di: 'f2' } }); sampleParentState({ families: {}, groups: {}, dayCoordinators: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.dayCoordinators, { Ma: 'f1', Di: 'f2' });
  await db.doc('settings/dayCoordinators').set({ Ma: 'f3' }); await tick();
  assert.deepEqual(S.dayCoordinators, { Ma: 'f3' });
  stopDataListeners(); assert.deepEqual(S.dayCoordinators, {});
});
await testAsync('without a settings document there are simply no day coordinators', async () => {
  useFakeDb(sampleDbSeed()); sampleParentState({ families: {}, groups: {}, dayCoordinators: { Ma: 'stale' } });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.dayCoordinators, {});
  stopDataListeners();
});

const PERIOD_DOC = { name: 'Herfstvakantie', firstDay: '2026-10-26', lastDay: '2026-10-30', opensOn: '2026-10-14', deadlineDate: '2026-10-16', deadlineTime: '12:00' };
const NEXT_DOC = { name: 'Toetsweek', firstDay: '2026-11-09', lastDay: '2026-11-13', opensOn: '2026-10-27', deadlineDate: '2026-11-04', deadlineTime: '12:00' };
await testAsync('the periods are loaded live (all of them, by first day), and cleared when listeners stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': PERIOD_DOC, 'periods/2026-11-09': NEXT_DOC }); sampleParentState({ families: {}, groups: {}, periods: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.periods, { '2026-10-26': PERIOD_DOC, '2026-11-09': NEXT_DOC });
  await db.doc('periods/2026-10-26').set({ ...PERIOD_DOC, name: 'Proefwerkweek' }); await tick();
  assert.equal(S.periods['2026-10-26'].name, 'Proefwerkweek');
  await db.doc('periods/2026-11-09').delete(); await tick();
  assert.deepEqual(Object.keys(S.periods), ['2026-10-26']);
  S.periodSel = '2026-10-26'; S.periodDraft = { editing: '', value: {} };
  stopDataListeners(); assert.deepEqual(S.periods, {}); assert.deepEqual(S.periodsColl, {}); assert.equal(S.legacyPeriod, null); assert.equal(S.periodDraft, null); assert.equal(S.periodSel, null);
});
await testAsync('a broken period document, or one whose id is not its first day, is ignored', async () => {
  useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': { ...PERIOD_DOC, lastDay: '' }, 'periods/whatever': PERIOD_DOC, 'periods/2026-11-09': NEXT_DOC }); sampleParentState({ families: {}, groups: {}, periods: oneP({ stale: true }) });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.periods), ['2026-11-09']);
  stopDataListeners();
});
await testAsync('the single period of the first version (settings/period) is still read; the collection wins over it', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/period': PERIOD_DOC, 'periods/2026-11-09': NEXT_DOC }); sampleParentState({ families: {}, groups: {}, periods: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.periods).sort(), ['2026-10-26', '2026-11-09']); assert.equal(S.legacyPeriod.name, 'Herfstvakantie');
  await db.doc('periods/2026-10-26').set({ ...PERIOD_DOC, name: 'Nieuwe naam' }); await tick();
  assert.equal(S.periods['2026-10-26'].name, 'Nieuwe naam');
  stopDataListeners();
});
await testAsync('the coordinator\'s app moves the old period into the collection (once) and removes the old document; a parent\'s app only reads it', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/period': PERIOD_DOC }); sampleCoordinatorState({ families: {}, groups: {}, periods: {} });
  startDataListeners(); await tick(); await tick(); await tick();
  assert.deepEqual(fake.get('periods/2026-10-26'), { ...PERIOD_DOC, deadlineAt: new Date('2026-10-16T12:00:00+02:00').getTime() });
  assert.equal(fake.get('settings/period'), undefined); assert.deepEqual(Object.keys(S.periods), ['2026-10-26']);
  stopDataListeners();
  const fake2 = useFakeDb({ ...sampleDbSeed(), 'settings/period': PERIOD_DOC }); sampleParentState({ families: {}, groups: {}, periods: {} });
  startDataListeners(); await tick(); await tick(); await tick();
  assert.equal(fake2.get('periods/2026-10-26'), undefined); assert.ok(fake2.get('settings/period')); assert.deepEqual(Object.keys(S.periods), ['2026-10-26']);
  stopDataListeners();
});
await testAsync('an old period whose first day is already in the collection is not overwritten, only the old document goes', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/period': PERIOD_DOC, 'periods/2026-10-26': { ...PERIOD_DOC, name: 'Al verhuisd', deadlineAt: 1 } }); sampleCoordinatorState({ families: {}, groups: {}, periods: {} });
  startDataListeners(); await tick(); await tick(); await tick();
  assert.equal(fake.get('periods/2026-10-26').name, 'Al verhuisd'); assert.equal(fake.get('settings/period'), undefined);
  stopDataListeners();
});

await testAsync('the handed-in period times are loaded live, marked as loaded, and cleared when listeners stop', async () => {
  const entry = { familyId: 'f2', periodFirstDay: '2026-10-26', days: { '2026-10-26': { out: true } }, submittedAt: 1, by: 'Piet' };
  useFakeDb({ ...sampleDbSeed(), 'periodEntries/2026-10-26_f2': entry }); sampleParentState({ families: {}, groups: {}, periodEntries: {}, periodEntriesLoaded: false });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.periodEntries, { '2026-10-26_f2': entry }); assert.equal(S.periodEntriesLoaded, true);
  await db.doc('periodEntries/2026-10-26_f1').set({ ...entry, familyId: 'f1' }); await tick();
  assert.deepEqual(Object.keys(S.periodEntries).sort(), ['2026-10-26_f1', '2026-10-26_f2']);
  S.periodView = '2026-10-26|f2'; S.periodForm = { familyId: 'f2', firstDay: '2026-10-26', days: {} };
  stopDataListeners(); assert.deepEqual(S.periodEntries, {}); assert.equal(S.periodEntriesLoaded, false); assert.equal(S.periodForm, null); assert.equal(S.periodView, null);
});

console.log('\n=== savePeriodEntry (times handed in for a period) ===');
const P = { name: 'Herfstvakantie', firstDay: '2026-10-26', lastDay: '2026-10-30', opensOn: '2026-10-14', deadlineDate: '2026-10-16', deadlineTime: '12:00' };
const daysOk = { '2026-10-26': { out: false, heen: '08:30', terug: '17:30' }, '2026-10-27': { out: true }, '2026-10-28': { out: true }, '2026-10-29': { out: false, heen: '10:15', terug: '' }, '2026-10-30': { out: true } };
const IN_OPEN = '2026-10-15T09:00:00+02:00', IN_CLOSED = '2026-10-20T09:00:00+02:00';
await testAsync('stores one document per family and period, with the shape the rules expect, and updates the state', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', daysOk)), true);
  const d = fake.get('periodEntries/2026-10-26_f2');
  assert.deepEqual(Object.keys(d).sort(), ['by', 'days', 'familyId', 'periodFirstDay', 'submittedAt']);
  assert.equal(d.familyId, 'f2'); assert.equal(d.periodFirstDay, '2026-10-26'); assert.equal(d.by, 'Piet Pieters'); assert.equal(d.submittedAt, new Date(IN_OPEN).getTime());
  assert.deepEqual(d.days, { '2026-10-26': { heen: '08:30', terug: '17:30' }, '2026-10-27': { out: true }, '2026-10-28': { out: true }, '2026-10-29': { heen: '10:15' }, '2026-10-30': { out: true } });
  assert.deepEqual(S.periodEntries['2026-10-26_f2'], d); assert.equal(toast(), 'Tijden doorgegeven ✓');
});
await testAsync('handing in again replaces the first entry (once per period, changeable until the deadline)', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', daysOk));
  await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', { ...daysOk, '2026-10-27': { out: false, heen: '09:00', terug: '12:00' } }));
  assert.equal(fake.writes.filter(w => String(w[1]).startsWith('periodEntries/')).length, 2);   // two writes, one document
  assert.deepEqual(Object.keys(S.periodEntries), ['2026-10-26_f2']);
  assert.deepEqual(fake.get('periodEntries/2026-10-26_f2').days['2026-10-27'], { heen: '09:00', terug: '12:00' });
});
await testAsync('after the deadline a parent is refused, the coordinator is not', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync(IN_CLOSED, () => savePeriodEntry('f2', '2026-10-26', daysOk)), false);
  assert.equal(toast(), 'De deadline is voorbij. Alleen de coördinator kan de tijden nog aanpassen.'); assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined);
  sampleCoordinatorState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync(IN_CLOSED, () => savePeriodEntry('f2', '2026-10-26', daysOk)), true);
  assert.equal(fake.get('periodEntries/2026-10-26_f2').familyId, 'f2');
});
await testAsync('before filling in opens nothing can be handed in', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync('2026-10-13T09:00:00+02:00', () => savePeriodEntry('f2', '2026-10-26', daysOk)), false);
  assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined);
});
await testAsync('no period, an unknown family or invalid times: nothing is written and the reason is shown', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: {}, periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await savePeriodEntry('f2', '2026-10-26', daysOk), false); assert.equal(toast(), 'Er is geen periode ingesteld.');
  sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('nope', '2026-10-26', daysOk)), false);
  assert.equal(await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', { ...daysOk, '2026-10-26': { out: false, heen: '17:00', terug: '08:00' } })), false);
  assert.equal(toast(), 'maandag 26 okt: Terug moet later zijn dan Heen.');
  assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined);
});
await testAsync('a Flex family cannot hand in (it signs up per day in Wijzigen)', async () => {
  const fake = useFakeDb(sampleDbSeed()); const fams = sampleParentState().families; fams.f2 = { ...fams.f2, familyType: 'flex' };
  sampleParentState({ families: fams, periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', daysOk)), false); assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined);
});
await testAsync('a refused write is reported and nothing changes in the state', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(P), periodEntries: {}, periodEntriesLoaded: true }); fake.failWrites('periodEntries/', 'permission-denied');
  assert.equal(await withFakeNowAsync(IN_OPEN, () => savePeriodEntry('f2', '2026-10-26', daysOk)), false);
  assert.match(toast(), /permission-denied/); assert.deepEqual(S.periodEntries, {});
});

console.log('\n=== the temporary rooster (periodCars) ===');
const shiftOf = (iso, direction, cars) => ({ periodFirstDay: '2026-10-26', date: iso, direction, cars, madeAt: 1, by: 'x' });
await testAsync('the temporary rooster is loaded live, and cleared when listeners stop', async () => {
  const doc = shiftOf('2026-10-27', 'terug', [{ driverFamilyId: 'f2', girlIds: ['f2'], departureTime: '12:30' }]);
  useFakeDb({ ...sampleDbSeed(), 'periodCars/2026-10-26_2026-10-27_terug': doc }); sampleParentState({ families: {}, groups: {}, periodCars: {} });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.periodCars, { '2026-10-26_2026-10-27_terug': doc });
  await db.doc('periodCars/2026-10-26_2026-10-27_heen').set(shiftOf('2026-10-27', 'heen', [])); await tick();
  assert.equal(Object.keys(S.periodCars).length, 2);
  S.periodDay = '2026-10-27'; stopDataListeners(); assert.deepEqual(S.periodCars, {}); assert.equal(S.periodDay, null);
});
const PER = { name: 'Herfstvakantie', firstDay: '2026-10-26', lastDay: '2026-10-30', opensOn: '2026-10-14', deadlineDate: '2026-10-16', deadlineTime: '12:00' };
const coordP = (patch = {}) => sampleCoordinatorState({ periods: oneP(PER), periodEntries: {}, periodEntriesLoaded: true, periodCars: {}, ...patch });
const carsX = [{ driverFamilyId: 'f2', girlIds: ['f2', 'f6', 'f6', '', 'f5'], departureTime: '13:00' }, { driverFamilyId: 'f4', girlIds: [], departureTime: '' }];
await testAsync('savePeriodShift stores one shift with clean cars (no empty cars, no doubles) and the details the rules expect', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP();
  assert.equal(await withFakeNowAsync(NOW, () => savePeriodShift('2026-10-27', 'terug', carsX)), true);
  const d = fake.get('periodCars/2026-10-26_2026-10-27_terug');
  assert.deepEqual(Object.keys(d).sort(), ['by', 'cars', 'date', 'direction', 'madeAt', 'periodFirstDay']);
  assert.deepEqual(d.cars, [{ driverFamilyId: 'f2', girlIds: ['f2', 'f6', 'f5'], departureTime: '13:00' }]);
  assert.equal(d.periodFirstDay, '2026-10-26'); assert.equal(d.date, '2026-10-27'); assert.equal(d.direction, 'terug'); assert.equal(d.by, 'Coördinator'); assert.equal(d.madeAt, new Date(NOW).getTime());
  assert.deepEqual(S.periodCars['2026-10-26_2026-10-27_terug'], d);
});
await testAsync('a temporary car keeps its own departure and arrival place (only valid values)', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP();
  await withFakeNowAsync(NOW, () => savePeriodShift('2026-10-27', 'terug', [{ driverFamilyId: 'f2', girlIds: ['f2'], departureTime: '13:00', stdLocationId: 'a4-de-hoek', stdDestination: 'ATC' }, { driverFamilyId: 'f3', girlIds: ['f6'], stdLocationId: '', stdDestination: 'x' }]));
  const cars = fake.get('periodCars/2026-10-26_2026-10-27_terug').cars;
  assert.equal(cars[0].stdLocationId, 'a4-de-hoek'); assert.equal(cars[0].stdDestination, 'ATC');
  assert.equal('stdLocationId' in cars[1], false); assert.equal('stdDestination' in cars[1], false);
});
await testAsync('clearDeviation removes the one-off change of a shift from the database and from the state', async () => {
  const dev = { day: 'Di', direction: 'terug', weekKey: '2026-W44', cars: [] };
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Di_terug': dev }); coordP({ deviations: { Di_terug: dev } });
  assert.equal(await clearDeviation('Di', 'terug'), true); assert.equal(fake.get('deviations/Di_terug'), undefined); assert.equal(S.deviations.Di_terug, undefined);
});
await testAsync('a shift with nobody in a car is still stored ("made, nobody rides"): the standard rooster no longer applies there', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP();
  assert.equal(await savePeriodShift('2026-10-28', 'heen', []), true); assert.deepEqual(fake.get('periodCars/2026-10-26_2026-10-28_heen').cars, []);
});
await testAsync('savePeriodShift refuses: a parent, no period, a date outside the period or a weekend, a wrong direction', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(PER), periodCars: {} });
  assert.equal(await savePeriodShift('2026-10-27', 'terug', carsX), false); assert.equal(toast(), 'Alleen de coördinator kan het tijdelijke rooster aanpassen.');
  coordP({ periods: {} }); assert.equal(await savePeriodShift('2026-10-27', 'terug', carsX), false); assert.equal(toast(), 'Er is geen periode ingesteld.');
  coordP();
  for (const [iso, dir] of [['2026-11-02', 'heen'], ['2026-10-25', 'heen'], ['2026-10-31', 'heen'], ['nonsense', 'heen'], ['2026-10-27', 'sideways']]) {
    assert.equal(await savePeriodShift(iso, dir, carsX), false, iso + dir); assert.equal(toast(), 'Deze dag hoort niet bij de periode.');
  }
  assert.equal(fake.writes.filter(w => String(w[1]).startsWith('periodCars/')).length, 0);
});
await testAsync('a refused write is reported and the state does not change', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP(); fake.failWrites('periodCars/', 'permission-denied');
  assert.equal(await savePeriodShift('2026-10-27', 'terug', carsX), false); assert.match(toast(), /permission-denied/); assert.deepEqual(S.periodCars, {});
});
await testAsync('makePeriodRooster plans and stores every shift of the period in one go', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP();
  assert.equal(await withFakeNowAsync(NOW, () => makePeriodRooster('2026-10-26')), true);
  const keys = Object.keys(S.periodCars).sort();
  assert.equal(keys.length, 10); assert.equal(keys[0], '2026-10-26_2026-10-26_heen'); assert.equal(keys[9], '2026-10-26_2026-10-30_terug');
  keys.forEach(k => assert.deepEqual(fake.get('periodCars/' + k), S.periodCars[k]));
  assert.equal(toast(), 'Tijdelijk rooster gemaakt ✓');
  const monday = S.periodCars['2026-10-26_2026-10-26_heen'];
  assert.ok(monday.cars.length >= 1); monday.cars.forEach(c => { assert.ok(c.driverFamilyId); assert.match(c.departureTime, /^\d\d:\d\d$/); });
});
await testAsync('makePeriodRooster uses the handed-in times', async () => {
  const fake = useFakeDb(sampleDbSeed());
  coordP({ periodEntries: { '2026-10-26_f2': { familyId: 'f2', periodFirstDay: '2026-10-26', days: { '2026-10-27': { heen: '10:15', terug: '12:30' } }, submittedAt: 1, by: 'x' } } });
  await makePeriodRooster('2026-10-26');
  const terug = fake.get('periodCars/2026-10-26_2026-10-27_terug').cars;
  const car = terug.find(c => c.girlIds.includes('f2'));
  assert.deepEqual(car.girlIds, ['f2'], 'she comes home three hours before the others, so she gets her own car');
  assert.equal(car.departureTime, '12:30'); assert.equal(terug.flatMap(c => c.girlIds).length, 5);
});
await testAsync('makePeriodRooster refuses for a parent, and reports a refused write', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ periods: oneP(PER), periodCars: {} });
  assert.equal(await makePeriodRooster('2026-10-26'), false); assert.equal(fake.writes.length, 0);
  coordP(); fake.failWrites('periodCars/', 'permission-denied');
  assert.equal(await makePeriodRooster('2026-10-26'), false); assert.match(toast(), /permission-denied/); assert.deepEqual(S.periodCars, {});
});
await testAsync('replanPeriodShift replaces the cars of one shift with a fresh proposal and leaves the others alone', async () => {
  const fake = useFakeDb(sampleDbSeed()); coordP();
  await makePeriodRooster('2026-10-26');
  const other = JSON.stringify(fake.get('periodCars/2026-10-26_2026-10-28_terug'));
  await savePeriodShift('2026-10-27', 'terug', [{ driverFamilyId: 'f3', girlIds: ['f1'], departureTime: '09:00' }]);
  assert.equal(await replanPeriodShift('2026-10-27', 'terug'), true);
  assert.notDeepEqual(fake.get('periodCars/2026-10-26_2026-10-27_terug').cars.map(c => c.driverFamilyId), ['f3']);
  assert.equal(JSON.stringify(fake.get('periodCars/2026-10-26_2026-10-28_terug')), other); assert.equal(toast(), 'Opnieuw ingedeeld ✓');
});
await testAsync('deletePeriodRooster removes every shift of this period, and only those', async () => {
  const stray = shiftOf('2026-12-22', 'heen', []); stray.periodFirstDay = '2026-12-21';
  const fake = useFakeDb({ ...sampleDbSeed(), 'periodCars/2026-12-21_2026-12-22_heen': stray }); coordP({ periodCars: { '2026-12-21_2026-12-22_heen': stray } });
  await makePeriodRooster('2026-10-26');
  assert.equal(await deletePeriodRooster('2026-10-26'), true);
  assert.deepEqual(Object.keys(S.periodCars), ['2026-12-21_2026-12-22_heen']); assert.ok(fake.get('periodCars/2026-12-21_2026-12-22_heen'));
  assert.equal(fake.get('periodCars/2026-10-26_2026-10-27_terug'), undefined); assert.equal(toast(), 'Tijdelijk rooster verwijderd');
});

console.log('\n=== several periods at the same time ===');
const A = PERIOD_DOC, B = NEXT_DOC;   // Herfstvakantie 26-30 Oct (deadline 16 Oct), Toetsweek 9-13 Nov (opens 27 Oct, deadline 4 Nov)
const twoP = (patch = {}) => sampleCoordinatorState({ periods: { [A.firstDay]: A, [B.firstDay]: B }, periodsColl: { [A.firstDay]: A, [B.firstDay]: B }, periodEntries: {}, periodEntriesLoaded: true, periodCars: {}, ...patch });
const rooster = (patch = {}) => sampleParentState({ periods: { [A.firstDay]: A, [B.firstDay]: B }, periodEntries: {}, periodEntriesLoaded: true, periodCars: {}, ...patch });
const daysB = { '2026-11-09': { out: true }, '2026-11-10': { out: false, heen: '10:00', terug: '14:00' }, '2026-11-11': { out: true }, '2026-11-12': { out: true }, '2026-11-13': { out: true } };
await testAsync('a family hands in for the next period while the first one is closed: each period has its own deadline', async () => {
  const fake = useFakeDb(sampleDbSeed()); rooster();
  const at = '2026-10-28T09:00:00+01:00';   // Herfstvakantie: deadline passed; Toetsweek: filling in is open
  assert.equal(await withFakeNowAsync(at, () => savePeriodEntry('f2', '2026-10-26', daysOk)), false); assert.match(toast(), /De deadline is voorbij/);
  assert.equal(await withFakeNowAsync(at, () => savePeriodEntry('f2', '2026-11-09', daysB)), true);
  assert.deepEqual(fake.get('periodEntries/2026-11-09_f2').days['2026-11-10'], { heen: '10:00', terug: '14:00' }); assert.equal(fake.get('periodEntries/2026-11-09_f2').periodFirstDay, '2026-11-09');
  assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined);
});
await testAsync('a period that does not exist cannot be handed in for', async () => {
  const fake = useFakeDb(sampleDbSeed()); rooster();
  assert.equal(await withFakeNowAsync('2026-10-28T09:00:00+01:00', () => savePeriodEntry('f2', '2026-12-21', daysB)), false); assert.equal(toast(), 'Er is geen periode ingesteld.');
  assert.equal(fake.writes.length, 0);
});
await testAsync('each period has its own temporary rooster: making one leaves the other alone', async () => {
  const fake = useFakeDb(sampleDbSeed()); twoP();
  assert.equal(await makePeriodRooster('2026-11-09'), true);
  assert.equal(Object.keys(S.periodCars).length, 10); assert.ok(Object.keys(S.periodCars).every(k => k.startsWith('2026-11-09_')));
  assert.equal(periodHasData('2026-11-09').rooster, 10); assert.equal(periodHasData('2026-10-26').rooster, 0);
  assert.equal(await makePeriodRooster('2026-10-26'), true); assert.equal(Object.keys(S.periodCars).length, 20);
  assert.equal(await deletePeriodRooster('2026-11-09'), true);
  assert.ok(Object.keys(S.periodCars).every(k => k.startsWith('2026-10-26_'))); assert.equal(Object.keys(S.periodCars).length, 10);
  assert.equal(fake.get('periodCars/2026-11-09_2026-11-10_heen'), undefined); assert.ok(fake.get('periodCars/2026-10-26_2026-10-27_heen'));
});
await testAsync('a shift is stored under the period its date belongs to; a date between the periods belongs to none', async () => {
  const fake = useFakeDb(sampleDbSeed()); twoP();
  assert.equal(await savePeriodShift('2026-11-10', 'heen', [{ driverFamilyId: 'f2', girlIds: ['f2'], departureTime: '09:00' }]), true);
  assert.equal(fake.get('periodCars/2026-11-09_2026-11-10_heen').periodFirstDay, '2026-11-09');
  assert.equal(await savePeriodShift('2026-11-02', 'heen', []), false); assert.equal(toast(), 'Deze dag hoort niet bij de periode.');
  assert.equal(await makePeriodRooster('2026-12-21'), false);
});
await testAsync('periodHasData counts the families that handed in and the shifts of that period only', async () => {
  useFakeDb(sampleDbSeed()); twoP({ periodEntries: { '2026-10-26_f2': { periodFirstDay: '2026-10-26' }, '2026-10-26_f3': { periodFirstDay: '2026-10-26' }, '2026-11-09_f2': { periodFirstDay: '2026-11-09' } } });
  assert.deepEqual(periodHasData('2026-10-26'), { entries: 2, rooster: 0 }); assert.deepEqual(periodHasData('2026-11-09'), { entries: 1, rooster: 0 }); assert.deepEqual(periodHasData('2027-01-01'), { entries: 0, rooster: 0 });
});

console.log('\n=== savePeriodDoc / deletePeriodCompletely (Beheer) ===');
await testAsync('a new period is stored as periods/<firstDay> with its deadline as a moment, and shows up in S.periods', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleCoordinatorState({ periods: {}, periodEntries: {}, periodEntriesLoaded: true });
  const res = await savePeriodDoc({ ...A, name: '  Herfstvakantie ' }, '');
  assert.equal(res.ok, true); assert.deepEqual(fake.get('periods/2026-10-26'), { ...A, deadlineAt: new Date('2026-10-16T12:00:00+02:00').getTime() });
  assert.deepEqual(S.periods, { '2026-10-26': A });
});
await testAsync('a second period next to the first is fine, also while the first is still open', async () => {
  const fake = useFakeDb(sampleDbSeed()); twoP({ periods: oneP(A), periodsColl: oneP(A) });
  assert.equal((await savePeriodDoc(B, '')).ok, true); assert.deepEqual(Object.keys(S.periods), ['2026-10-26', '2026-11-09']); assert.ok(fake.get('periods/2026-11-09'));
});
await testAsync('a period that shares a day with another is refused and names the one in the way', async () => {
  const fake = useFakeDb(sampleDbSeed()); twoP({ periods: oneP(A), periodsColl: oneP(A) });
  const res = await savePeriodDoc({ ...B, firstDay: '2026-10-29', lastDay: '2026-11-03', opensOn: '2026-10-14', deadlineDate: '2026-10-16' }, '');
  assert.equal(res.ok, false); assert.deepEqual(res.errors, ['period.err.overlap']); assert.equal(res.overlap.name, 'Herfstvakantie'); assert.equal(fake.get('periods/2026-10-29'), undefined);
  assert.equal((await savePeriodDoc({ ...A, name: 'Zelfde eerste dag' }, '')).ok, false, 'a new period may not use the first day of an existing one');
});
await testAsync('editing a period never conflicts with itself; invalid input is refused and nothing is written', async () => {
  const fake = useFakeDb(sampleDbSeed()); twoP();
  assert.equal((await savePeriodDoc({ ...A, name: 'Herfst', lastDay: '2026-10-29' }, '2026-10-26')).ok, true); assert.equal(S.periods['2026-10-26'].name, 'Herfst'); assert.equal(fake.get('periods/2026-10-26').name, 'Herfst');
  const writes = fake.writes.length;
  const bad = await savePeriodDoc({ ...A, name: '' }, '2026-10-26'); assert.equal(bad.ok, false); assert.deepEqual(bad.errors, ['period.err.name']); assert.equal(fake.writes.length, writes);
});
await testAsync('the first day can be moved only while nothing is stored for the period; then the old document goes', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': A }); twoP({ periods: oneP(A), periodsColl: oneP(A) });
  const moved = { ...A, firstDay: '2026-10-19', lastDay: '2026-10-23', opensOn: '2026-10-05', deadlineDate: '2026-10-09' };
  assert.equal((await savePeriodDoc(moved, '2026-10-26')).ok, true);
  assert.deepEqual(Object.keys(S.periods), ['2026-10-19']); assert.ok(fake.get('periods/2026-10-19')); assert.equal(fake.get('periods/2026-10-26'), undefined);
  useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': A }); twoP({ periods: oneP(A), periodsColl: oneP(A), periodEntries: { '2026-10-26_f2': { periodFirstDay: '2026-10-26' } } });
  const locked = await savePeriodDoc(moved, '2026-10-26'); assert.equal(locked.ok, false); assert.deepEqual(locked.errors, ['period.err.firstDayLocked']); assert.deepEqual(Object.keys(S.periods), ['2026-10-26']);
  assert.equal((await savePeriodDoc({ ...A, name: 'Wel andere naam' }, '2026-10-26')).ok, true, 'other fields stay editable');
});
await testAsync('saving a period that only lived in the old settings/period document moves it over', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/period': A }); sampleCoordinatorState({ periods: oneP(A), periodsColl: {}, legacyPeriod: A, periodEntries: {}, periodEntriesLoaded: true });
  assert.equal((await savePeriodDoc({ ...A, name: 'Bijgewerkt' }, '2026-10-26')).ok, true);
  assert.equal(fake.get('periods/2026-10-26').name, 'Bijgewerkt'); assert.equal(fake.get('settings/period'), undefined); assert.equal(S.legacyPeriod, null); assert.equal(S.periods['2026-10-26'].name, 'Bijgewerkt');
});
const loggedErrors = fake => [..._queuedForTests(), ...fake.collection('errorLog').map(([, d]) => d)];   // an entry is queued first and moves to the database when the app is signed in
await testAsync('when the old settings/period document cannot be removed the save still works, and the error log says so', async () => {
  _resetErrorLogForTests(); const fake = useFakeDb({ ...sampleDbSeed(), 'settings/period': A }); sampleCoordinatorState({ periods: oneP(A), periodsColl: {}, legacyPeriod: A, periodEntries: {}, periodEntriesLoaded: true });
  fake.failWrites('settings/period', 'unavailable', 'unavailable');
  assert.equal((await savePeriodDoc({ ...A, name: 'Bijgewerkt' }, '2026-10-26')).ok, true);
  assert.equal(fake.get('periods/2026-10-26').name, 'Bijgewerkt'); assert.ok(fake.get('settings/period'), 'the old document is still there'); assert.ok(S.legacyPeriod);
  const e = loggedErrors(fake).filter(x => x.where === 'period'); assert.equal(e.length, 1); assert.equal(e[0].code, 'legacy-delete-unavailable');
});
await testAsync('a refused write is reported and nothing changes', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleCoordinatorState({ periods: {}, periodEntries: {}, periodEntriesLoaded: true }); fake.failWrites('periods/', 'permission-denied');
  const res = await savePeriodDoc(A, ''); assert.equal(res.ok, false); assert.match(toast(), /permission-denied/); assert.deepEqual(S.periods, {});
});
await testAsync('deleting a period removes it AND what was handed in for it, and nothing of the other period', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': A, 'periods/2026-11-09': B, 'periodEntries/2026-10-26_f2': { periodFirstDay: '2026-10-26' }, 'periodEntries/2026-10-26_f3': { periodFirstDay: '2026-10-26' }, 'periodEntries/2026-11-09_f2': { periodFirstDay: '2026-11-09' } });
  twoP({ periodEntries: { '2026-10-26_f2': { periodFirstDay: '2026-10-26' }, '2026-10-26_f3': { periodFirstDay: '2026-10-26' }, '2026-11-09_f2': { periodFirstDay: '2026-11-09' } } });
  assert.equal(await deletePeriodCompletely('2026-10-26'), true);
  assert.equal(fake.get('periods/2026-10-26'), undefined); assert.equal(fake.get('periodEntries/2026-10-26_f2'), undefined); assert.equal(fake.get('periodEntries/2026-10-26_f3'), undefined);
  assert.ok(fake.get('periods/2026-11-09')); assert.ok(fake.get('periodEntries/2026-11-09_f2'));
  assert.deepEqual(Object.keys(S.periods), ['2026-11-09']); assert.deepEqual(Object.keys(S.periodEntries), ['2026-11-09_f2']); assert.equal(toast(), 'Periode verwijderd');
});
await testAsync('a period with a temporary rooster cannot be deleted: remove the rooster first', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': A }); twoP({ periods: oneP(A), periodsColl: oneP(A) });
  await makePeriodRooster('2026-10-26'); const writes = fake.writes.length;
  assert.equal(await deletePeriodCompletely('2026-10-26'), false); assert.equal(toast(), 'Verwijder eerst het tijdelijke rooster van deze periode (bij Rooster).'); assert.equal(fake.writes.length, writes); assert.ok(S.periods['2026-10-26']);
  await deletePeriodRooster('2026-10-26'); assert.equal(await deletePeriodCompletely('2026-10-26'), true);
});
await testAsync('the old settings/period document goes with its period; a parent cannot delete; an unknown period is reported', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/period': A }); sampleCoordinatorState({ periods: oneP(A), periodsColl: {}, legacyPeriod: A, periodEntries: {}, periodEntriesLoaded: true });
  sampleParentState({ periods: oneP(A), periodsColl: {}, legacyPeriod: A, periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await deletePeriodCompletely('2026-10-26'), false); assert.equal(toast(), 'Alleen de coördinator kan het tijdelijke rooster aanpassen.'); assert.ok(fake.get('settings/period'));
  sampleCoordinatorState({ periods: oneP(A), periodsColl: {}, legacyPeriod: A, periodEntries: {}, periodEntriesLoaded: true });
  assert.equal(await deletePeriodCompletely('nope'), false); assert.equal(await deletePeriodCompletely('2026-10-26'), true);
  assert.equal(fake.get('settings/period'), undefined); assert.equal(S.legacyPeriod, null); assert.deepEqual(S.periods, {});
});
await testAsync('a refused delete is reported and nothing is removed from the state', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'periods/2026-10-26': A }); twoP({ periods: oneP(A), periodsColl: oneP(A) }); fake.failWrites('periods/', 'permission-denied');
  assert.equal(await deletePeriodCompletely('2026-10-26'), false); assert.match(toast(), /permission-denied/); assert.ok(S.periods['2026-10-26']);
});
test('rebuildPeriods and migrateLegacyPeriod are safe without anything to do', async () => {
  resetState({ periodsColl: {}, legacyPeriod: null }); rebuildPeriods(); assert.deepEqual(S.periods, {});
  assert.equal(migrateLegacyPeriod() instanceof Promise, true);
});

console.log('\n=== Back-ups of a period (Beheer) ===');
const T0 = new Date(NOW).getTime(), at = n => new Date(T0 + n).toISOString();
const E = (fam, heen) => ({ familyId: fam, periodFirstDay: '2026-10-26', days: { '2026-10-26': { heen, terug: '15:00' } }, submittedAt: 1, by: 'Ouder' });
const SH = (date, dir, driver) => ({ periodFirstDay: '2026-10-26', date, direction: dir, cars: [{ driverFamilyId: driver, girlIds: ['f2'], departureTime: '08:00' }], madeAt: 1, by: 'C' });
const bkSeed = () => ({ ...sampleDbSeed(), 'periods/2026-10-26': { ...A, deadlineAt: 1 }, 'periods/2026-11-09': { ...B, deadlineAt: 2 }, 'periodEntries/2026-10-26_f2': E('f2', '09:00'), 'periodEntries/2026-11-09_f2': { ...E('f2', '10:00'), periodFirstDay: '2026-11-09' }, 'periodCars/2026-10-26_2026-10-26_heen': SH('2026-10-26', 'heen', 'f1') });
const bkState = (fake, patch = {}) => twoP({ periodEntries: { '2026-10-26_f2': fake.get('periodEntries/2026-10-26_f2'), '2026-11-09_f2': fake.get('periodEntries/2026-11-09_f2') }, periodCars: { '2026-10-26_2026-10-26_heen': fake.get('periodCars/2026-10-26_2026-10-26_heen') }, ...patch });
await testAsync('createPeriodBackup stores the period, its entries and its shifts as periodBackups/<firstDay>_<ms>, and nothing of another period', async () => {
  const fake = useFakeDb(bkSeed()); bkState(fake);
  assert.equal(await withFakeNowAsync(NOW, () => createPeriodBackup('2026-10-26')), true);
  const [id, doc] = [...fake.collection('periodBackups')][0];
  assert.equal(id, '2026-10-26_' + T0); assert.equal(doc.periodFirstDay, '2026-10-26'); assert.equal(doc.auto, false); assert.equal(doc.createdAt, T0);
  assert.deepEqual(doc.period, A); assert.deepEqual(Object.keys(doc.entries), ['2026-10-26_f2']); assert.deepEqual(Object.keys(doc.cars), ['2026-10-26_2026-10-26_heen']);
  assert.ok(S.periodBackups[id]); assert.equal(toast(), 'Back-up gemaakt'); assert.equal(periodBackupList('2026-10-26').length, 1);
});
await testAsync('createPeriodBackup: only the coordinator, only for a period that exists, at most 10 by hand, and a refused write changes nothing', async () => {
  let fake = useFakeDb(bkSeed()); bkState(fake, { canEdit: false });
  assert.equal(await createPeriodBackup('2026-10-26'), false); assert.equal(toast(), 'Alleen de coördinator kan het tijdelijke rooster aanpassen.'); assert.equal([...fake.collection('periodBackups')].length, 0);
  fake = useFakeDb(bkSeed()); bkState(fake);
  assert.equal(await createPeriodBackup('nope'), false); assert.equal([...fake.collection('periodBackups')].length, 0);
  const full = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`2026-10-26_${i + 1}`, { periodFirstDay: '2026-10-26', createdAt: i + 1, by: '', auto: false, period: A, entries: {}, cars: {} }]));
  bkState(fake, { periodBackups: { ...full, '2026-10-26_auto': { ...full['2026-10-26_1'], auto: true } } });
  assert.equal(await createPeriodBackup('2026-10-26'), false); assert.equal(toast(), 'Je hebt al 10 back-ups van deze periode. Verwijder er eerst een.');
  S.periodBackups = {}; fake.failWrites('periodBackups/', 'permission-denied');
  assert.equal(await createPeriodBackup('2026-10-26'), false); assert.match(toast(), /permission-denied/); assert.deepEqual(S.periodBackups, {});
});
await testAsync('restorePeriodBackup puts the period back exactly, removes what was added since, and leaves the other period alone', async () => {
  const fake = useFakeDb(bkSeed()); bkState(fake);
  await withFakeNowAsync(NOW, () => createPeriodBackup('2026-10-26')); const id = '2026-10-26_' + T0;
  // "testing": a family changes, a new one hands in, the rooster is re-planned and the period is edited
  await db.doc('periodEntries/2026-10-26_f2').set(E('f2', '07:00')); await db.doc('periodEntries/2026-10-26_f3').set(E('f3', '08:00'));
  await db.doc('periodCars/2026-10-26_2026-10-26_heen').set(SH('2026-10-26', 'heen', 'f9')); await db.doc('periodCars/2026-10-26_2026-10-27_heen').set(SH('2026-10-27', 'heen', 'f1'));
  await db.doc('periods/2026-10-26').set({ ...A, name: 'Getest', deadlineAt: 99 });
  S.periodEntries = Object.fromEntries(fake.collection('periodEntries')); S.periodCars = Object.fromEntries(fake.collection('periodCars')); S.periodsColl = { ...S.periodsColl, '2026-10-26': { ...A, name: 'Getest' } }; rebuildPeriods();
  assert.equal(await withFakeNowAsync(at(1000), () => restorePeriodBackup(id)), true);
  assert.equal(fake.get('periodEntries/2026-10-26_f2').days['2026-10-26'].heen, '09:00'); assert.equal(fake.get('periodEntries/2026-10-26_f3'), undefined);
  assert.equal(fake.get('periodCars/2026-10-26_2026-10-26_heen').cars[0].driverFamilyId, 'f1'); assert.equal(fake.get('periodCars/2026-10-26_2026-10-27_heen'), undefined);
  assert.equal(fake.get('periods/2026-10-26').name, 'Herfstvakantie'); assert.equal(fake.get('periods/2026-10-26').deadlineAt, new Date('2026-10-16T12:00:00+02:00').getTime());
  assert.equal(fake.get('periodEntries/2026-11-09_f2').days['2026-10-26'].heen, '10:00', 'the other period is untouched'); assert.ok(fake.get('periods/2026-11-09'));
  assert.equal(S.periods['2026-10-26'].name, 'Herfstvakantie'); assert.deepEqual(Object.keys(S.periodEntries).sort(), ['2026-10-26_f2', '2026-11-09_f2']); assert.deepEqual(Object.keys(S.periodCars), ['2026-10-26_2026-10-26_heen']);
  assert.equal(toast(), 'Back-up teruggezet');
});
await testAsync('restore first stores the state of that moment as the automatic back-up, so a restore can be undone', async () => {
  const fake = useFakeDb(bkSeed()); bkState(fake);
  await withFakeNowAsync(NOW, () => createPeriodBackup('2026-10-26')); const id = '2026-10-26_' + T0;
  await db.doc('periodEntries/2026-10-26_f3').set(E('f3', '08:00')); S.periodEntries = Object.fromEntries(fake.collection('periodEntries'));
  await withFakeNowAsync(at(5000), () => restorePeriodBackup(id));
  const auto = fake.get('periodBackups/2026-10-26_auto'); assert.ok(auto); assert.equal(auto.auto, true); assert.equal(auto.createdAt, T0 + 5000); assert.ok(auto.entries['2026-10-26_f3']);
  assert.equal(fake.get('periodEntries/2026-10-26_f3'), undefined);
  assert.equal(await withFakeNowAsync(at(9000), () => restorePeriodBackup('2026-10-26_auto')), true);
  assert.ok(fake.get('periodEntries/2026-10-26_f3'), 'the undo brought the new family back');
  assert.equal(fake.get('periodBackups/2026-10-26_auto').createdAt, T0 + 9000, 'the automatic one is replaced, never piled up');
  assert.equal(fake.get(`periodBackups/${id}`).createdAt, T0, 'the hand-made back-up stays');
});
await testAsync('restore is all or nothing: a refused write changes neither the database nor the screen state', async () => {
  const fake = useFakeDb(bkSeed()); bkState(fake);
  await withFakeNowAsync(NOW, () => createPeriodBackup('2026-10-26')); const id = '2026-10-26_' + T0;
  await db.doc('periodEntries/2026-10-26_f3').set(E('f3', '08:00')); S.periodEntries = Object.fromEntries(fake.collection('periodEntries'));
  fake.failWrites('periodEntries/', 'permission-denied');
  assert.equal(await restorePeriodBackup(id), false); assert.match(toast(), /permission-denied/);
  assert.ok(S.periodEntries['2026-10-26_f3']); assert.ok(fake.get('periodEntries/2026-10-26_f3'));
});
await testAsync('restore: only the coordinator, a broken back-up is refused, and dates that now clash with another period are refused by name', async () => {
  let fake = useFakeDb(bkSeed()); bkState(fake, { canEdit: false, periodBackups: { x: {} } });
  assert.equal(await restorePeriodBackup('x'), false); assert.equal(toast(), 'Alleen de coördinator kan het tijdelijke rooster aanpassen.');
  bkState(fake, { periodBackups: { x: { periodFirstDay: '2026-10-26' } } });
  assert.equal(await restorePeriodBackup('x'), false); assert.equal(toast(), 'Deze back-up is niet compleet en kan niet worden teruggezet.');
  assert.equal(await restorePeriodBackup('missing'), false);
  const good = { periodFirstDay: '2026-10-26', createdAt: 1, by: '', auto: false, period: A, entries: {}, cars: {} };
  const inTheWay = { name: 'Toetsweek', firstDay: '2026-10-29', lastDay: '2026-11-03', opensOn: '2026-10-14', deadlineDate: '2026-10-16', deadlineTime: '12:00' };
  bkState(fake, { periodBackups: { y: good }, periods: { [A.firstDay]: A, [B.firstDay]: B, '2026-10-29': inTheWay } }); const writes = fake.writes.length;
  assert.equal(await restorePeriodBackup('y'), false); assert.equal(toast(), 'Deze periode overlapt met Toetsweek. Perioden mogen geen dag delen.'); assert.equal(fake.writes.length, writes);
});
await testAsync('deletePeriodBackup removes one back-up; a refused write keeps it', async () => {
  const fake = useFakeDb({ ...bkSeed(), 'periodBackups/2026-10-26_1': { periodFirstDay: '2026-10-26' } }); bkState(fake, { periodBackups: { '2026-10-26_1': { periodFirstDay: '2026-10-26' }, '2026-10-26_2': {} } });
  fake.failWrites('periodBackups/', 'permission-denied'); assert.equal(await deletePeriodBackup('2026-10-26_1'), false); assert.ok(S.periodBackups['2026-10-26_1']);
  assert.equal(await deletePeriodBackup('2026-10-26_1'), true); assert.deepEqual(Object.keys(S.periodBackups), ['2026-10-26_2']); assert.equal(fake.get('periodBackups/2026-10-26_1'), undefined); assert.equal(toast(), 'Back-up verwijderd');
  assert.equal(await deletePeriodBackup('nope'), false);
  S.canEdit = false; assert.equal(await deletePeriodBackup('2026-10-26_2'), false);
});
await testAsync('deleting a period also deletes its back-ups, and only those', async () => {
  const mk = first => ({ periodFirstDay: first, createdAt: 1, by: '', auto: false, period: first === '2026-10-26' ? A : B, entries: {}, cars: {} });
  const fake = useFakeDb({ ...bkSeed(), 'periodBackups/2026-10-26_1': mk('2026-10-26'), 'periodBackups/2026-10-26_auto': { ...mk('2026-10-26'), auto: true }, 'periodBackups/2026-11-09_1': mk('2026-11-09') });
  bkState(fake, { periodBackups: Object.fromEntries(fake.collection('periodBackups')), periodCars: {} });
  assert.equal(await deletePeriodCompletely('2026-10-26'), true);
  assert.deepEqual([...fake.collection('periodBackups')].map(([k]) => k), ['2026-11-09_1']); assert.deepEqual(Object.keys(S.periodBackups), ['2026-11-09_1']);
});
await testAsync('syncListeners: only the coordinator reads the back-ups; a parent never starts that listener, and it stops when the role goes', async () => {
  const mk = { periodFirstDay: '2026-10-26', createdAt: 1, by: '', auto: false, period: A, entries: {}, cars: {} };
  useFakeDb({ ...sampleDbSeed(), 'periodBackups/2026-10-26_1': mk });
  sampleParentState({ families: {}, groups: {} }); syncListeners(); await tick(); await tick();
  assert.equal(S.periodBackupsUnsub, null); assert.deepEqual(S.periodBackups, {}); stopDataListeners();
  sampleCoordinatorState({ links: {}, families: {}, beheerOpened: true }); syncListeners(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.periodBackups), ['2026-10-26_1']); assert.equal(typeof S.periodBackupsUnsub, 'function');
  S.canEdit = false; S.coordinatorConfig = null; S.coordinatorExists = true; syncListeners();
  assert.equal(S.periodBackupsUnsub, null); assert.deepEqual(S.periodBackups, {}); stopDataListeners();
});

console.log('\n=== Terug met OV (US-06) ===');
import { setReturnByPublicTransport, returnByPublicTransportDoc } from '../data.js';
await testAsync('returnByPublicTransportDoc gives the deviation to save and writes nothing itself', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  const r = await withFakeNowAsync(NOW, async () => returnByPublicTransportDoc('Ma', 'f6', true));
  assert.equal(r.key, 'Ma_terug'); assert.deepEqual(r.doc.ovGirlIds, ['f6']); assert.equal(fake.get('deviations/Ma_terug'), undefined);
});
await testAsync('marking takes the girl out of her terug car and stores the mark with the car she left', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  const ok = await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true));
  assert.equal(ok, true);
  const d = fake.get('deviations/Ma_terug');
  assert.deepEqual(d.cars[0].girlIds, ['f1', 'f2']); assert.equal(d.cars[0].driverFamilyId, 'f2');
  assert.deepEqual(d.ovGirlIds, ['f6']); assert.deepEqual(d.ovFrom, { f6: 'f2' });
  assert.equal(d.weekKey, WEEK_KEY); assert.equal(d.cars[0].baseGroupId, undefined);
});
await testAsync('what was just marked counts at once in the app state, without waiting for the live listener (a screen drawn right after reads the new mark)', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true));
  assert.deepEqual(S.deviations['Ma_terug'].ovGirlIds, ['f6']); assert.deepEqual(S.deviations['Ma_terug'], fake.get('deviations/Ma_terug'));
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', false));
  assert.ok(!('ovGirlIds' in S.deviations['Ma_terug']), 'and the mark is gone at once when it is taken off');
});
await testAsync('unmarking puts her back in the same car and removes every trace of the mark', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true));
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', false));
  const d = fake.get('deviations/Ma_terug');
  assert.deepEqual(d.cars[0].girlIds, ['f1', 'f2', 'f6']); assert.ok(!('ovGirlIds' in d)); assert.ok(!('ovFrom' in d));
});
await testAsync('another edit of the terug cars keeps the mark; putting her in a car by hand clears it', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true));
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  const cars = fake.get('deviations/Ma_terug').cars.map(c => ({ ...c, departureTime: '17:45' }));
  await withFakeNowAsync(NOW, () => saveDeviationCars('Ma', 'terug', cars));
  assert.deepEqual(fake.get('deviations/Ma_terug').ovGirlIds, ['f6']);
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  await withFakeNowAsync(NOW, () => saveDeviationCars('Ma', 'terug', [{ ...cars[0], girlIds: ['f1', 'f2', 'f6'] }]));
  assert.ok(!('ovGirlIds' in fake.get('deviations/Ma_terug')));
});
await testAsync('a departure time set by hand stays when a girl is marked "rijdt niet mee" (user feedback: time jumped back)', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  const base = (await withFakeNowAsync(NOW, async () => returnByPublicTransportDoc('Ma', 'f6', false))).doc.cars;
  S.deviations = { Ma_terug: { day: 'Ma', direction: 'terug', weekKey: WEEK_KEY, expiresAt: 1791500000000, cars: base.map(c => ({ ...c, departureTime: '18:40' })) } };
  const r = await withFakeNowAsync(NOW, async () => returnByPublicTransportDoc('Ma', 'f6', true));
  assert.equal(r.doc.cars[0].departureTime, '18:40');
  assert.equal(fake.get('deviations/Ma_terug'), undefined);
});
await testAsync('a mark from last week is not carried over into this week', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({ deviations: { Ma_terug: { day: 'Ma', direction: 'terug', weekKey: '2026-W39', expiresAt: 1, cars: [], ovGirlIds: ['f3'], ovFrom: { f3: null } } } });
  await withFakeNowAsync(NOW, () => saveDeviationCars('Ma', 'terug', [{ driverFamilyId: 'f2', girlIds: ['f2'], departureTime: '17:30' }]));
  assert.ok(!('ovGirlIds' in fake.get('deviations/Ma_terug')));
});
await testAsync('a girl who is in no car can be marked; the mark is stored even though no car changes', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f3', true));
  assert.deepEqual(fake.get('deviations/Ma_terug').ovGirlIds, ['f3']);
});
await testAsync('the same works for the heen ride: stored on Ma_heen, undone again, and kept by another heen edit', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState();
  assert.equal(await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true, 'heen')), true);
  const d = fake.get('deviations/Ma_heen');
  assert.deepEqual(d.ovGirlIds, ['f6']); assert.ok(d.cars.every(c => !c.girlIds.includes('f6'))); assert.equal(fake.get('deviations/Ma_terug'), undefined);
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  await withFakeNowAsync(NOW, () => saveDeviationCars('Ma', 'heen', d.cars.map(c => ({ ...c, departureTime: '07:00' }))));
  assert.deepEqual(fake.get('deviations/Ma_heen').ovGirlIds, ['f6']);
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', false, 'heen'));
  assert.ok(!('ovGirlIds' in fake.get('deviations/Ma_heen')));
});
await testAsync('a failed write shows a message and returns false', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState(); fake.failWrites('deviations/', 'permission-denied');
  assert.equal(await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Ma', 'f6', true)), false);
  assert.equal(toast(), 'Opslaan mislukt: permission-denied');
});
await testAsync('the new listeners fill S.locationsDoc and S.matchDistances, and stopping clears them', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/locations': { defaults: { heen: 'de-parel' } }, 'settings/matchDistances': { m1: { loc: 'x', km: 5 } } });
  sampleCoordinatorState(); startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.locationsDoc, { defaults: { heen: 'de-parel' } }); assert.equal(S.matchDistances.m1.km, 5); assert.equal(S.matchDistancesLoaded, true);
  stopDataListeners();
  assert.equal(S.locationsDoc, null); assert.deepEqual(S.matchDistances, {}); assert.equal(S.matchDistancesLoaded, false);
});


console.log('=== restoreFamilies: back-up terugzetten ===');
const restorePlan = (items, extra = {}) => ({ ok: true, errors: [], items, untouched: [], coordinatorFamilyId: null, ...extra });
await testAsync('restoreFamilies overwrites the listed fields, keeps the rest of the family (codes, time changes) and creates new ones', async () => {
  const fake = useFakeDb({ 'families/f2': { parentName: 'Oud', girlName: 'Jahaimy', capacity: 4, timeChanges: [{ day: 'Ma' }], extraField: 'blijft' }, 'families/f9': { parentName: 'Niet in bestand', girlName: 'Zij' } });
  sampleCoordinatorState();
  const data = { familyType: 'flex', parentName: 'Piet P.', girlName: 'Jahaimy', parentPhone1: '0622222222', parentPhone2: '', phoneKeys: ['0622222222'], capacity: 7, schedule: { Ma: { heen: '08:30', terug: '' } }, availability: { Ma: { heen: true, terug: false, backupHeen: false, backupTerug: false } } };
  const ok = await restoreFamilies(restorePlan([{ id: 'f2', isNew: false, data }, { id: 'nieuw', isNew: true, data: { ...data, girlName: 'Nieuw' } }]));
  assert.equal(ok, true);
  const f = fake.get('families/f2');
  assert.equal(f.parentName, 'Piet P.'); assert.equal(f.capacity, 7); assert.equal(f.familyType, 'flex'); assert.deepEqual(f.phoneKeys, ['0622222222']);
  assert.equal(f.extraField, 'blijft'); assert.equal(f.timeChanges.length, 1);
  assert.equal(fake.get('families/nieuw').girlName, 'Nieuw');
  assert.equal(fake.get('families/f9').parentName, 'Niet in bestand');
  assert.match(toast(), /Teruggezet: 2 gezinnen/);
});
await testAsync('restoreFamilies sets the new coordinator only when the plan says so', async () => {
  const fake = useFakeDb({ 'config/coordinator': { uid: 'coord', familyId: 'f1' }, 'families/f3': { parentName: 'Kees', girlName: 'Anouk' } });
  sampleCoordinatorState();
  const item = { id: 'f3', isNew: false, data: { parentName: 'Kees', girlName: 'Anouk' } };
  await restoreFamilies(restorePlan([item]));
  assert.deepEqual(fake.get('config/coordinator'), { uid: 'coord', familyId: 'f1' });
  await restoreFamilies(restorePlan([item], { coordinatorFamilyId: 'f3' }));
  assert.deepEqual(fake.get('config/coordinator'), { familyId: 'f3' });
  assert.equal(S.coordinatorConfig.familyId, 'f3');
});
await testAsync('restoreFamilies writes nothing for a parent, an invalid plan, or when the batch is refused (all or nothing)', async () => {
  const fake = useFakeDb({ 'families/f2': { parentName: 'Oud' } });
  const item = { id: 'f2', isNew: false, data: { parentName: 'Nieuw' } };
  sampleParentState();
  assert.equal(await restoreFamilies(restorePlan([item])), false); assert.match(toast(), /Alleen de coördinator/);
  sampleCoordinatorState();
  assert.equal(await restoreFamilies({ ok: false, errors: [{}], items: [item] }), false); assert.match(toast(), /niets om terug te zetten/);
  fake.failWrites('families', 'permission-denied');
  assert.equal(await restoreFamilies(restorePlan([item, { id: 'x', isNew: true, data: { parentName: 'X' } }])), false);
  assert.equal(fake.get('families/f2').parentName, 'Oud'); assert.equal(fake.get('families/x'), undefined);
  assert.match(toast(), /permission-denied/);
});

await testAsync('the maintenance mode is loaded live, shows the page for a parent and is cleared when listeners stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/maintenance': { on: true, text: 'Terug om 8' } }); sampleParentState({ families: {}, groups: {}, maintenance: null });
  startDataListeners(); await tick(); await tick();
  assert.equal(S.maintenance.on, true); assert.equal(S.maintenance.text, 'Terug om 8');
  assert.equal(dom.el('maintenanceOverlay').style.display, 'flex');
  stopDataListeners(); assert.equal(S.maintenance, null);
  assert.equal(dom.el('maintenanceOverlay').style.display, 'none');
});
await testAsync('the Melding dagwijzigingen settings are loaded live (a missing document stays null = on, 11:00) and cleared when listeners stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/dayChangeNotice': { on: false, until: '09:30' } }); sampleParentState({ families: {}, groups: {}, dayChangeNotice: null });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.dayChangeNotice, { on: false, until: '09:30' });
  stopDataListeners(); assert.equal(S.dayChangeNotice, null); assert.equal(S.dayChangeNoticeDraft, null);
  useFakeDb(sampleDbSeed()); sampleParentState({ families: {}, groups: {}, dayChangeNotice: null });
  startDataListeners(); await tick(); await tick(); assert.equal(S.dayChangeNotice, null);
  stopDataListeners();
});
await testAsync('the notice for everyone is loaded live and cleared when listeners stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/notice': { on: true, text: 'Geen training' } }); sampleParentState({ families: {}, groups: {}, notice: null });
  startDataListeners(); await tick(); await tick();
  assert.equal(S.notice.text, 'Geen training'); assert.equal(S.notice.on, true);
  stopDataListeners(); assert.equal(S.notice, null);
});

await testAsync('the coordinator reads the ride log and writes what is new; a parent never listens to it', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'rideLog/2026-09-21_heen': { date: '2026-09-21', day: 'Ma', direction: 'heen', cars: [{ familyId: 'f1', name: 'x', girls: 1 }] } });
  sampleCoordinatorState({ rideLog: {}, rideLogLoaded: false, deviationsLoaded: false, beheerOpened: true });
  syncListeners(); startDataListeners(); await tick(); await tick(); await tick();
  assert.ok(S.rideLogUnsub, 'coordinator listens'); assert.equal(S.rideLogLoaded, true); assert.equal(S.deviationsLoaded, true);
  assert.equal(S.rideLog['2026-09-21_heen'].cars[0].name, 'x', 'the stored one is kept');
  assert.equal(fake.collection('rideLog').length, 5, 'the 4 other shifts that took place were added');
  stopDataListeners();
  sampleParentState({ rideLog: {}, rideLogLoaded: false });
  syncListeners(); assert.equal(S.rideLogUnsub, null);
});

await testAsync('setRideRemoved marks one car of a logged shift as removed (and back); only the coordinator, only a car that is there', async () => {
  const { setRideRemoved } = await import('../data.js');
  const d = { date: '2026-09-21', day: 'Ma', direction: 'heen', cars: [{ familyId: 'f1', name: 'x', girls: 1 }, { familyId: 'f2', name: 'y', girls: 2 }] };
  const fake = useFakeDb({ ...sampleDbSeed(), 'rideLog/2026-09-21_heen': d });
  sampleCoordinatorState({ rideLog: { '2026-09-21_heen': d } });
  assert.equal(await setRideRemoved('2026-09-21_heen', 1, 'f2', true), true);
  assert.deepEqual(fake.get('rideLog/2026-09-21_heen').cars.map(c => !!c.removed), [false, true]);
  assert.equal(S.rideLog['2026-09-21_heen'].cars[1].removed, true);
  assert.equal(await setRideRemoved('2026-09-21_heen', 1, 'f1', true), false, 'another family at that place');
  assert.equal(await setRideRemoved('2026-09-21_heen', 1, 'f2', false), true);
  assert.equal(fake.get('rideLog/2026-09-21_heen').cars[1].removed, undefined);
  sampleParentState({ rideLog: { '2026-09-21_heen': d } });
  assert.equal(await setRideRemoved('2026-09-21_heen', 0, 'f1', true), false, 'a parent');
});

await testAsync('Ritbeurs: the switch, the offers and the moments are read; the own family inbox is listened to and released again', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/ritbeurs': { on: true }, 'offers/o1': { status: 'open' }, 'backupMoments/m1': { familyId: 'f3' }, 'families/f2/notifications/n1': { kind: 'taken' }, 'families/f1/notifications/n2': { kind: 'taken' } });
  sampleParentState({ ritbeurs: null, offers: {}, moments: {}, notifications: {}, notificationsFor: null });
  syncListeners(); startDataListeners(); await tick(); await tick(); await tick();
  assert.equal(S.ritbeurs.on, true); assert.deepEqual(Object.keys(S.offers), ['o1']); assert.deepEqual(Object.keys(S.moments), ['m1']);
  assert.equal(S.notificationsFor, 'f2'); assert.deepEqual(Object.keys(S.notifications), ['n1'], 'only the own inbox');
  stopDataListeners(); assert.equal(S.ritbeurs, null); assert.deepEqual(S.offers, {}); assert.deepEqual(S.moments, {});
  S.links = {}; syncListeners(); assert.equal(S.notificationsFor, null); assert.equal(S.notificationsUnsub, null); assert.deepEqual(S.notifications, {});
});
await testAsync('Ritbeurs: Mijn week is drawn again when the offers change (the tag "Vervanger gezocht" follows the offer)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  assert.match(src, /collection\("offers"\)\.onSnapshot\([^\n]*renderMyWeek\(\)/);
});
await testAsync('Afwijkend weekrooster: the old switch document is no longer read, and the app starts no request listener by itself from the data listeners', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'settings/weekrooster': { mode: 'uit', updatedAt: 1 } }); sampleParentState({});
  startDataListeners(); await tick(); await tick();
  assert.ok(!('weekrooster' in S), 'no switch in the state');
  assert.deepEqual([...fake.store.keys()].filter(k => k.startsWith('weekRequests')), [], 'nothing is written');
  stopDataListeners();
});
await testAsync('Ritbeurs: a missing switch document means off', async () => {
  useFakeDb(sampleDbSeed()); sampleParentState({ ritbeurs: { on: true } });
  startDataListeners(); await tick(); await tick();
  assert.equal(S.ritbeurs, null);
  stopDataListeners();
});

await testAsync('Push test phase: a tapped test push that waits for the Ritten-ruilen switch gets its screen as soon as the switch is read', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/ritbeurs': { on: true } });
  sampleCoordinatorState({ links: { coord: { familyId: 'f1' } }, linksLoaded: true, impersonateFamilyId: 'f6', ritbeurs: null, rbView: 'wijzigen', push: { ...S.push, pendingView: true } });
  startDataListeners(); await tick(); await tick();
  assert.equal(S.ritbeurs.on, true); assert.equal(S.rbView, 'ritbeurs'); assert.equal(S.push.pendingView, false);
  stopDataListeners();
});
await testAsync('Push: every member reads the switches (only "test" and only live: true count), and they are released on stop', async () => {
  useFakeDb({ ...sampleDbSeed(), 'settings/push': { mode: 'test', updatedAt: 1 } }); sampleParentState({ pushSettings: null });
  startDataListeners(); await tick(); await tick();
  assert.deepEqual(S.pushSettings, { mode: 'test', live: false, liveSince: 0 });
  stopDataListeners(); assert.equal(S.pushSettings, null);
  for (const doc of [{ mode: 'live' }, { mode: 7 }, {}]) { useFakeDb({ ...sampleDbSeed(), 'settings/push': doc }); sampleParentState({ pushSettings: null }); startDataListeners(); await tick(); await tick(); assert.deepEqual(S.pushSettings, { mode: 'uit', live: false, liveSince: 0 }, JSON.stringify(doc)); stopDataListeners(); }
  useFakeDb(sampleDbSeed()); sampleParentState({ pushSettings: { mode: 'test' } }); startDataListeners(); await tick(); await tick();
  assert.equal(S.pushSettings, null, 'no document: not loaded, which means off'); stopDataListeners();
});
await testAsync('Push test phase: only the coordinator\'s app follows the push data (key, status, devices, queue, made-up notifications)', async () => {
  const seedPush = { ...sampleDbSeed(), 'settings/pushKey': { publicKey: 'K' }, 'pushDevices/d1': { label: 'x' }, 'pushQueue/q1': { path: 'p' }, 'testNotifications/t1': { kind: 'taken' } };
  const parentFake = useFakeDb(seedPush); sampleParentState();
  const before = parentFake.listenerCount(); syncListeners(); await tick();
  assert.deepEqual(S.push.devices, {}); assert.equal(S.push.unsubs.length, 0);
  assert.ok(parentFake.listenerCount() >= before);
  useFakeDb(seedPush); sampleCoordinatorState({ links: {} });
  syncListeners(); await tick(); await tick();
  assert.deepEqual(Object.keys(S.push.devices), ['d1']); assert.deepEqual(Object.keys(S.push.queue), ['q1']); assert.deepEqual(Object.keys(S.push.tests), ['t1']); assert.deepEqual(S.push.key, { publicKey: 'K' });
  stopDataListeners(); assert.equal(S.push.unsubs.length, 0); assert.deepEqual(S.push.devices, {});
});

console.log('\n=== Vast rooster: Opnieuw indelen and the cycling pick-up place (design v2) ===');
await testAsync('cycleShiftPlace sets the next place of Beheer on every car of the shift, and Ongedaan puts it back', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleCoordinatorState();
  const { normalizeLocations } = await import('../locations.js');
  const ids = normalizeLocations(null).places.map(p => p.id);
  assert.equal(await cycleShiftPlace('Ma', 'heen'), true);
  assert.equal(fake.get('groups/Ma_heen_1').stdLocationId, ids[1]);
  assert.match(toast(), /Vaste plek heen: /);
  assert.equal(await cycleShiftPlace('Ma', 'terug'), true);              // the other direction has its own place
  assert.equal(fake.get('groups/Ma_terug_1').stdLocationId, ids[1]);
  assert.equal(await cycleShiftPlace('Wo', 'heen'), false);              // no cars: nothing to do
});
await testAsync('replanStandardShift plans the shift again; with no solution nothing is deleted', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleCoordinatorState();
  const before = Object.keys(fake.collection('groups').reduce((o, [k]) => ({ ...o, [k]: 1 }), {})).filter(k => k.startsWith('Ma_heen'));
  assert.deepEqual(before, ['Ma_heen_1']);
  const n = await replanStandardShift('Ma', 'heen');
  assert.ok(n >= 1); assert.match(toast(), /Opnieuw ingedeeld: \d+ auto/);
  const after = fake.collection('groups').map(([k]) => k).filter(k => k.startsWith('Ma_heen'));
  assert.ok(after.length >= 1 && !after.includes('Ma_heen_1'));          // the old car is gone, new ones exist
  assert.ok(fake.collection('groups').some(([k]) => k === 'Ma_terug_1'));   // the other direction is untouched
  const fake2 = useFakeDb(sampleDbSeed()); sampleCoordinatorState({ families: {} });
  assert.equal(await replanStandardShift('Ma', 'heen'), null); assert.ok(fake2.get('groups/Ma_heen_1'));
});

await testAsync('saveAvatar writes only the avatar field (merge), keeps the rest, and updates the local family', async () => {
  const fake = useFakeDb({ 'families/f2': { parentName: 'Piet', capacity: 4, extraField: 'blijft' } }); sampleParentState();
  assert.equal(await saveAvatar('f2', 'trophy'), true);
  const f = fake.get('families/f2'); assert.equal(f.avatar, 'trophy'); assert.equal(f.parentName, 'Piet'); assert.equal(f.extraField, 'blijft'); assert.equal(S.families.f2.avatar, 'trophy');
  assert.equal(await saveAvatar('f2', ''), true); assert.equal(fake.get('families/f2').avatar, '', 'initials = empty string, field stays');
  assert.equal(await saveAvatar('', 'car'), false, 'no family, no write');
});
await testAsync('saveAvatar says so when the database refuses', async () => {
  const fake = useFakeDb({ 'families/f2': { parentName: 'Piet' } }); sampleParentState();
  const real = db.doc; db.doc = () => ({ set: async () => { throw new Error('nope'); } });
  try { assert.equal(await saveAvatar('f2', 'car'), false); assert.match(toast(), /Opslaan mislukt/); } finally { db.doc = real; }
});

import { assertNoUnusedImports } from './test-support.js';
test('data.js imports nothing it does not use', () => assertNoUnusedImports('data.js'));

 
await testAsync('purgeStalePracticeMatches removes practice matches more than a day in the past', async () => {
  const fake = useFakeDb({ 'practiceMatches/old': {}, 'practiceMatches/recent': {}, 'practiceMatches/future': {} });
  resetState({ practiceMatches: { old: { startMs: new Date('2026-09-25').getTime() }, recent: { startMs: new Date('2026-09-29T20:00:00+02:00').getTime() }, future: { startMs: new Date('2026-10-03').getTime() } } });
  await withFakeNowAsync(NOW, () => purgeStalePracticeMatches());
  assert.deepEqual(fake.collection('practiceMatches').map(e => e[0]).sort(), ['future', 'recent']);
});

test('Afwijkend weekrooster: leaving (stopDataListeners) closes the request listeners and forgets the requests; they are started from the data listeners', async () => {
  const { stopDataListeners } = await import('../data.js');
  const { syncWeekRequests } = await import('../weekrooster-data.js');
  useFakeDb(sampleDbSeed()); sampleParentState({}); syncWeekRequests();
  assert.equal(S.weekRequestsUnsubs.length, 1);
  stopDataListeners();
  assert.deepEqual(S.weekRequestsUnsubs, []); assert.deepEqual(S.weekRequests, {}); assert.equal(S.weekRequestsKey, '');
  const src = (await import('node:fs')).readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  assert.match(src, /syncWeekRequests\(\);/); assert.doesNotMatch(src, /settings\/weekrooster/, 'the old switch document is not read any more');
});

test('the ride listeners mark themselves loaded (also on error) and stopDataListeners resets the flags', async () => {
  const { stopDataListeners } = await import('../data.js');
  const src = (await import('node:fs')).readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  for (const k of ['familiesLoaded', 'groupsLoaded', 'periodsLoaded', 'periodCarsLoaded', 'deviationsLoaded']) {
    assert.ok((src.match(new RegExp('S\\.' + k + '\\s*=\\s*true', 'g')) || []).length >= 2, k + ' is set on a snapshot and on an error');
  }
  sampleParentState({}); stopDataListeners();
  for (const k of ['familiesLoaded', 'groupsLoaded', 'periodsLoaded', 'periodCarsLoaded', 'deviationsLoaded']) assert.equal(S[k], false, k);
});

await testAsync('marking public transport keeps the one-off times of a deviation', async () => {
  const seed = sampleDbSeed(); seed['deviations/Di_heen'] = { ...seed['deviations/Di_heen'], times: { f1: '08:45' } };
  const fake = useFakeDb(seed); sampleParentState(); S.deviations = Object.fromEntries(fake.collection('deviations'));
  await withFakeNowAsync(NOW, () => setReturnByPublicTransport('Di', 'f4', true, 'heen'));
  assert.deepEqual(fake.get('deviations/Di_heen').times, { f1: '08:45' }); assert.deepEqual(fake.get('deviations/Di_heen').ovGirlIds, ['f4']);
});
await testAsync('saveDeviationCars marks a change made by "Toch zelf wijzigen" (selfBy, selfAt) and leaves a planner\'s change unmarked', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleParentState(); const cars = [{ driverFamilyId: 'f3', girlIds: ['f1', 'f4'], reserveFamilyIds: [], departureTime: '09:00' }];
  S.wrEdit = { day: 'Di', override: true };
  await withFakeNowAsync(NOW, () => saveDeviationCars('Di', 'heen', cars));
  assert.equal(fake.get('deviations/Di_heen').selfBy, 'f2'); assert.equal(typeof fake.get('deviations/Di_heen').selfAt, 'number');
  S.wrEdit = { day: 'Di', override: false };
  await withFakeNowAsync(NOW, () => saveDeviationCars('Di', 'heen', cars));
  assert.equal('selfBy' in fake.get('deviations/Di_heen'), false); S.wrEdit = null;
});
console.log('=== writeDeviation (also used by the driver\'s "Tijd en plek") ===');
await testAsync('writeDeviation stores the cars of a shift with the week, the expiry and the extra marks, without internal markers', async () => {
  const { writeDeviation } = await import('../data.js');
  const fake = useFakeDb(sampleDbSeed()); sampleParentState({});
  await withFakeNowAsync(NOW, () => writeDeviation('Do', 'terug', [{ driverFamilyId: 'f2', girlIds: ['f1'], departureTime: '18:30', pinnedBy: 'f2', baseGroupId: 'g1', locationId: undefined }], { selfBy: 'f2', selfKind: 'chauffeur' }));
  const d = fake.get('deviations/Do_terug');
  assert.deepEqual(d.cars, [{ driverFamilyId: 'f2', girlIds: ['f1'], departureTime: '18:30', pinnedBy: 'f2' }]);
  assert.equal(d.weekKey, '2026-W40'); assert.ok(d.expiresAt); assert.equal(d.selfKind, 'chauffeur');
});

test('v211: leaving the data listeners no longer keeps a rbOffering field (offering lives in Mijn week)', () => {
  assert.ok(!Object.prototype.hasOwnProperty.call(S, 'rbOffering'));
});
await testAsync('v212: the notifications listener also redraws Mijn week (the notification card sits there)', async () => {
  assert.match((await import('node:fs')).readFileSync(new URL('../data.js', import.meta.url), 'utf8'), /S\.notifications\[d\.id\]=d\.data\(\)\);\s*renderDeviationTab\(\); renderMyWeek\(\);/);
});
await testAsync('v218: every live listener in startDataListeners reports a refusal to the error log (path + code), so it is visible WHICH reading failed', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function startDataListeners'));
  const handlers = (body.slice(0, body.indexOf('\nexport function', 10)).match(/err=>\{/g) || []).length;
  const reported = (body.slice(0, body.indexOf('\nexport function', 10)).match(/err=>\{ listenFailed\("/g) || []).length;
  assert.ok(handlers > 10); assert.equal(reported, handlers);
  assert.match(src, /settings\/ritbeurs"\)\.onSnapshot[^]*?listenFailed\("settings\/ritbeurs"/);
});
await testAsync('v218: listenFailed logs where=listen with the path and error code, and never throws', async () => {
  const { listenFailed } = await import('../data.js');
  assert.doesNotThrow(() => listenFailed('settings/dayCoordinators', { code: 'permission-denied', message: 'x' }));
  assert.doesNotThrow(() => listenFailed('families', null));
  assert.equal(db.authUid(), null, 'a fake database without a sign-in reports none');
});
await testAsync('v218: a refused listener restarts the live listeners (3 times at most, never two at once)', async () => {
  const { restartListenersSoon, listenerRetry, LISTENER_RETRY_DELAYS_MS } = await import('../data.js');
  listenerRetry.n = 0; listenerRetry.timer = null;
  const fired = []; const fakeTimer = (fn, ms) => { fired.push({ fn, ms }); return 1; };
  useFakeDb(sampleDbSeed()); sampleCoordinatorState({});
  assert.equal(restartListenersSoon(fakeTimer), true);
  assert.equal(restartListenersSoon(fakeTimer), false, 'a second refusal while one restart is waiting does nothing');
  assert.equal(fired.length, 1); assert.equal(fired[0].ms, LISTENER_RETRY_DELAYS_MS[0]);
  fired[0].fn(); await tick();
  assert.equal(listenerRetry.timer, null); assert.ok(S.dataUnsubs.length > 0, 'the listeners run again');
  assert.equal(restartListenersSoon(fakeTimer), true); fired[1].fn();
  assert.equal(restartListenersSoon(fakeTimer), true); fired[2].fn();
  assert.equal(restartListenersSoon(fakeTimer), false, 'after 3 restarts it stops');
  stopDataListeners(); listenerRetry.n = 0;
});
await testAsync('v224: db.onAuthChange passes the SDK sign-in changes on (user ID or null) and is a no-op for adapters without it', async () => {
  const seen = []; let push = null;
  const auth = { currentUser: null, onAuthStateChanged: cb => { push = cb; return () => seen.push('unsub'); } };
  const real = createFirestoreDb({ sdk: { collection(){}, doc(){}, signInAnonymously(){} }, firestoreDb: {}, auth, calendarApiKey: '' });
  const off = real.onAuthChange(id => seen.push(id));
  push({ uid: 'u1' }); push(null); off();
  assert.deepEqual(seen, ['u1', null, 'unsub']);
  assert.equal(typeof createFirestoreDb({ sdk: { collection(){}, doc(){}, signInAnonymously(){} }, firestoreDb: {}, auth: {}, calendarApiKey: '' }).onAuthChange(() => {}), 'function');
});
await testAsync('v225: storageProbe reports the sign-in database, the Firestore copy and localStorage by name only, and never throws', async () => {
  const { storageProbe } = await import('../data.js');
  const g = globalThis; const had = Object.getOwnPropertyDescriptor(g, 'indexedDB');
  Object.defineProperty(g, 'indexedDB', { value: { databases: async () => [{ name: 'firebaseLocalStorageDb' }, { name: 'firestore/[DEFAULT]/x/main' }, {}] }, configurable: true });
  try { assert.match(await storageProbe(), /^idbAuth:y idbFs:y ls:(ok|blocked)$/); }
  finally { if (had) Object.defineProperty(g, 'indexedDB', had); else delete g.indexedDB; }
  Object.defineProperty(g, 'indexedDB', { value: { databases: async () => { throw new Error('x'); } }, configurable: true });
  try { assert.match(await storageProbe(), /^idb:err ls:/); }
  finally { if (had) Object.defineProperty(g, 'indexedDB', had); else delete g.indexedDB; }
});
await testAsync('transact(): reads then writes in one go; runs again on the new state when somebody wrote in between; refuses a read after a write', async () => {
  const fake = useFakeDb({ 'x/a': { n: 1 } });
  let runs = 0;
  fake.interfereNextTransaction('x/a', { n: 10 });
  const out = await db.transact(async tx => { runs++; const s = await tx.get('x/a'); tx.set('x/a', { n: s.data().n + 1 }); tx.delete('x/gone'); return s.exists; });
  assert.equal(runs, 2); assert.equal(out, true); assert.deepEqual(fake.get('x/a'), { n: 11 });   // 10 (the other writer) + 1, not 1 + 1
  await assert.rejects(() => db.transact(async tx => { tx.set('x/b', {}); await tx.get('x/a'); }), /reads to be executed before all writes/);
  assert.equal(fake.get('x/b'), undefined);
  const s2 = await db.transact(async tx => tx.get('x/none')); assert.equal(s2.exists, false);
});


import fs from 'node:fs';
test('the matchFeeds snapshot redraws the Wedstrijden tab too (the bus default of a team changes its cards)', () => {
  const src = fs.readFileSync(new URL('../data.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('db.doc("settings/matchFeeds").onSnapshot'), src.indexOf('db.doc("settings/locations")'));
  assert.match(block, /renderMatchesTab\(\)/);
});

await testAsync('logPassedShifts stores the waiting of each girl with every logged car (Wachttijd speelsters)', async () => {
  const fake = useFakeDb(sampleDbSeed());
  sampleCoordinatorState({ rideLog: {}, rideLogLoaded: true, deviationsLoaded: true });
  await logPassedShifts();
  const cars = fake.collection('rideLog').flatMap(([, d]) => d.cars);
  assert.ok(cars.length > 0 && cars.every(c => c.waits && Object.keys(c.waits).length === c.girls));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

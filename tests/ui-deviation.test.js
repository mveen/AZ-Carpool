// Run with: node ui-deviation.test.js
// The Wijzigen tab: one-off changes for this week, open to every parent, plus the match carpools and the
// "Deel update via WhatsApp" button.
import assert from 'node:assert/strict';
import { readFileSync as readSrcInline } from 'node:fs';
import { readFileSync as readSrcFile } from 'node:fs';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
import { installFakeDom, sampleParentState, sampleFlexParentState, sampleCoordinatorState, useFakeDb, sampleDbSeed, withFakeNow, NOW, expectSnapshot, oneP } from './test-support.js';
import { S } from '../state.js';
import { setAskedTimeOf } from '../rides.js';
import { todayKey } from '../constants.js';
import {
  renderDeviationTab, wireWhatsAppButton, sendWhatsAppUpdate, renderDevDirection, ownCarCardHtml,
} from '../ui-deviation.js';

const dom = installFakeDom();
// A choice sheet (openChoiceSheet) made from its HTML, so a test can read it and tap its two buttons.
let lastSheet = null;
const withSheets = async fn => {
  const real = dom.doc.createElement; lastSheet = null;
  dom.doc.createElement = () => {
    const cache = {};
    const el = { className: '', id: '', innerHTML: '', children: [], addEventListener() {}, remove() {}, focus() {}, querySelector(sel) { return this.querySelectorAll(sel)[0]; },
      querySelectorAll(sel) { if (cache[sel]) return cache[sel]; const name = sel.replace(/^\[|\]$/g, ''), out = [];
        for (const m of this.innerHTML.matchAll(/<button\b([^>]*)>/g)) { if (!new RegExp('\\b' + name + '(=|\\s|$)').test(m[1])) continue; const dataset = {}; for (const a of m[1].matchAll(/data-([\w-]+)="([^"]*)"/g)) dataset[a[1]] = a[2]; out.push({ dataset, onclick: null, focus() {} }); }
        return (cache[sel] = out); } };
    lastSheet = el; return el;
  };
  try { await fn(); } finally { dom.doc.createElement = real; }
};
const choice = which => lastSheet.querySelectorAll('[data-choice]').find(b => b.dataset.choice === which);
useFakeDb(sampleDbSeed());
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const toastText = () => dom.doc.getElementById('toast').innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const kick = new Date('2026-10-03T10:30:00+02:00').getTime();
const feeds = [{ calendarId: 'cal1', label: 'AZ O15-1' }];
const matchCarpools = { ev_cal1__e1: { calendarId: 'cal1', eventId: 'e1', teamLabel: 'AZ O15-1', summary: 'AZ O15-1-Hoorn O15-2', location: 'Sportpark Hoorn', startMs: kick, cars: [{ driverFamilyId: 'f1', girlIds: ['f2', 'f4'], departureTime: '09:15' }] } };
const liveMatch = { calendarId: 'cal1', eventId: 'e2', teamLabel: 'AZ O15-1', summary: 'Ajax O15-1-AZ O15-1', location: 'De Toekomst', start: new Date('2026-10-01T18:00:00+02:00') };
function render(state, patch) { withFakeNow(NOW, () => { state(patch); S.devOpen = {}; S.devKid = null; S.devUndo = null; S.devFree = {}; renderDeviationTab(); }); return dom.html('tab-deviation'); }
// Same, with every ride card unfolded ("Wijzig"): the form with time, driver, place, arrival and children.
const ALL_KEYS = ['Ma', 'Di', 'Wo', 'Do', 'Vr'].flatMap(d => ['heen', 'terug'].flatMap(dir => [0, 1, 2, 3].map(i => `${d}|${dir}|${i}`)));
function renderOpen(state, patch) { withFakeNow(NOW, () => { state(patch); S.devOpen = Object.fromEntries(ALL_KEYS.map(k => [k, true])); S.devKid = null; S.devUndo = null; S.devFree = {}; renderDeviationTab(); }); return dom.html('tab-deviation'); }

console.log('=== Eigen ouder rijdt mee: the quiet line after Toch doorgaan ===');
test('only after Toch doorgaan a quiet line stays (while the rule is still broken); before that and when the rule holds again nothing', () => {
  withFakeNow(NOW, () => {
    sampleCoordinatorState({ prefs: { rules: [{ type: 'ownCar', girlId: 'f2', direction: 'terug' }] } });
    const broken = [{ driverFamilyId: 'f2', girlIds: ['f6'] }, { driverFamilyId: 'f3', girlIds: ['f2'] }];
    S.devOwn = {};
    assert.equal(ownCarCardHtml('Do', 'terug', broken), '', 'no line without a change that asked for it');
    S.devOwn = { 'Do|terug': { prev: [], kept: false } };
    assert.equal(ownCarCardHtml('Do', 'terug', broken), '', 'the choice is asked in a sheet, not in the page');
    S.devOwn['Do|terug'].kept = true;
    const quiet = ownCarCardHtml('Do', 'terug', broken);
    assert.match(text(quiet), /Bewust ingedeeld tegen de regel: Jahaimy zit niet bij haar eigen ouder/);
    assert.equal(ownCarCardHtml('Do', 'terug', [{ driverFamilyId: 'f2', girlIds: ['f2', 'f6'] }]), '', 'gone when the rule holds again');
    S.devOwn = {};
  });
});

console.log('=== day pills (same design as Rooster) ===');
test('shows the week, one pill per day and the content of one day straight away', () => {
  const html = render(sampleFlexParentState, { matches: [liveMatch], matchesSource: 'live', matchFeeds: feeds, deviationDay: null });
  const s = text(html);
  assert.match(s, /^vandaag 30 do 1 vr 2 Eenmalige ritaanpassing voor deze week\. Het standaardrooster blijft intact; wijzigingen worden elke vrijdag om 19:00 automatisch gewist\./);
  assert.equal((html.match(/data-devday=/g) || []).length, 3);   // today (Wed) and the two days after it
  assert.match(html, /class="dayPills dayPills--3"/);
  assert.doesNotMatch(html, /devDayBtn|grid5/);            // the old day tiles are gone
  const day = todayKey || 'Ma';
  assert.match(html, new RegExp(`dayPill devDayPill on[^"]*" data-devday="${day}"`)); // today (or Monday) is open by default
  assert.match(html, /Heen · Aalsmeer → Alkmaar/);          // day content is loaded without an extra tap
  assert.equal(S.deviationDay, day);
});
test('the day name is a capitalised heading and the info line no longer repeats it', () => {
  const s = text(render(sampleFlexParentState, { deviationDay: 'Do' }));
  assert.match(s, /gewist\. .*Donderdag Heen Heen · Aalsmeer → Alkmaar/);
  sampleParentState({ dayCoordinators: { Do: 'f2' } });
  assert.match(text(conclusieCardHtml('Do')), /Jij bent dagcoördinator op donderdag\./);
});
test('design v2: the pills are today and the days after it (the open day stays visible)', () => {
  const html = render(sampleFlexParentState, { deviationDay: 'Wo' });
  assert.deepEqual([...html.matchAll(/data-devday="(\w\w)"/g)].map(m => m[1]), ['Wo', 'Do', 'Vr']); assert.match(html, /class="dayPills dayPills--3"/);
  assert.deepEqual([...render(sampleFlexParentState, { deviationDay: 'Ma' }).matchAll(/data-devday="(\w\w)"/g)].map(m => m[1]), ['Ma', 'Wo', 'Do', 'Vr']);
});
test('a day that was changed this week is marked on its pill', () => {
  const html = render(sampleFlexParentState, { deviationDay: 'Di' });
  assert.match(html, /devDayPill on changed" data-devday="Di"/);
  assert.match(text(html), /= deze week gewijzigd/);
});
test('tapping a pill loads that day (like Rooster)', () => {
  render(sampleFlexParentState, { deviationDay: 'Ma' });
  const btn = { dataset: { devday: 'Vr' } };
  const all = dom.doc.querySelectorAll; dom.doc.querySelectorAll = sel => sel === '[data-devday]' ? [btn] : all(sel);
  withFakeNow(NOW, () => { renderDeviationTab(); btn.onclick(); });
  dom.doc.querySelectorAll = all;
  assert.equal(S.deviationDay, 'Vr');
  assert.match(text(dom.html('tab-deviation')), /gewist\. .*Vrijdag Heen/);
  expectSnapshot('ui-deviation', 'flex parent day pills with a live match', render(sampleFlexParentState, { matches: [liveMatch], matchesSource: 'live', matchFeeds: feeds, deviationDay: 'Ma' }));
});
test('an unknown day falls back to today (or Monday)', () => {
  render(sampleFlexParentState, { deviationDay: 'Zo' });
  assert.equal(S.deviationDay, todayKey || 'Ma');
});

console.log('\n=== match carpools are not in Wijzigen any more (they live in the Wedstrijden tab) ===');
test('with upcoming matches Wijzigen still shows only one-off ride changes: no match carpool section', () => {
  const html = render(sampleParentState, { matches: [liveMatch], matchesSource: 'live', matchFeeds: feeds, deviationDay: 'Ma' });
  assert.doesNotMatch(html, /matchCarpoolCard|Wedstrijdcarpool|data-addmatchcar|Geen wedstrijden/);
});
test('a day does not show a match card of its own, even when a carpool is stored for that day', () => {
  const home = { calendarId: 'cal1', eventId: 'e1', teamLabel: 'AZ O15-1', summary: 'AZ O15-1-Hoorn O15-2', location: 'Sportpark Hoorn', start: new Date(kick) };
  const html = render(sampleParentState, { matchCarpools, matchFeeds: feeds, matches: [home], matchesSource: 'live', deviationDay: 'Vr' });
  assert.doesNotMatch(html, /data-gomatchcarpool|Alleen lezen|matchCarpoolCard/);
});

console.log('\n=== periode met andere tijden: the card sits on top of Wijzigen ===');
const periodDoc = { name: 'Herfstvakantie', firstDay: '2026-10-26', lastDay: '2026-10-30', opensOn: '2026-10-14', deadlineDate: '2026-10-16', deadlineTime: '12:00' };
test('while filling in is open the task card comes first, then the pointer to Tijden wijzigen; without a period only the pointer', () => {
  const html = withFakeNow('2026-10-15T09:00:00+02:00', () => { sampleParentState({ periods: oneP(periodDoc), periodEntries: {}, periodEntriesLoaded: true }); renderDeviationTab(); return dom.html('tab-deviation'); });
  assert.ok(html.indexOf('id="periodTask_2026-10-26"') > -1 && html.indexOf('id="periodTask_2026-10-26"') < html.indexOf('id="wrOpenFlow"'));
  assert.doesNotMatch(render(sampleParentState, { deviationDay: 'Ma' }), /periodTask|periodDone/);
});

console.log('\n=== editing one day ===');
test('a parent editing Tuesday sees both directions with drivers, and a way back to the standard rooster', () => {
  const s = text(renderOpen(sampleFlexParentState, { deviationDay: 'Di', matchFeeds: feeds }));
  assert.match(s, /automatisch gewist\. = deze week gewijzigd Dinsdag Heen Heen · Aalsmeer/);
  assert.doesNotMatch(s, /Andere dag/);   // no separate day picker screen any more
  assert.match(s, /Heen · Aalsmeer → Alkmaar [\d:-]+ .*? Klaar Vertrek Chauffeur -- geen chauffeur -- Jan Jansen \(geen beschikbaarheid\) Piet Pieters/);
  assert.match(s, /Terug naar standaard rooster/);
  assert.match(s, /Terug · Alkmaar → Aalsmeer Geen ritten gepland in het standaard Rooster voor dit moment\./);
  expectSnapshot('ui-deviation', 'flex parent editing Tuesday', dom.html('tab-deviation'));
});
test('a driver without availability gets a warning', () => {
  assert.match(text(renderOpen(sampleFlexParentState, { deviationDay: 'Di' })), /Deze ouder heeft voor dit moment geen beschikbaarheid opgegeven/);
});
test('girls who are in no car can be added with "+ Passagier toevoegen" (design v2)', () => {
  const closed = text(renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' }));
  assert.match(closed, /\+ Passagier toevoegen/); assert.doesNotMatch(closed, /Andere meiden/);
  S.devPick['Ma|heen|0'] = true;
  const html = withFakeNow(NOW, () => renderDeviationTab());
  const open = text(dom.html('tab-deviation'));
  assert.match(open, /Annuleren/); assert.match(dom.html('tab-deviation'), /data-devaddpick="Ma\|heen\|0\|f5"/);
  S.devPick = {};
});
test('"Niet ingedeeld" offers one-tap buttons for every car that still has room (time and free places), no car needs to be opened first', () => {
  const html = withFakeNow(NOW, () => { sampleCoordinatorState({ deviations: {} }); S.devOpen = {}; return renderDevDirection('Ma', 'heen'); });
  assert.match(html, /data-devquick="Ma\|heen\|0\|f5"/); assert.match(html, /quickAssign__room">\d+ plek/); assert.match(html, /aria-label="[^"]+ indelen bij Jan Jansen"/);
  const s = text(html); assert.match(s, /Niet ingedeeld: .* · kies een auto/); assert.doesNotMatch(s, /Open een auto met plek/);
  assert.match(html, /<button type="button" class="btn small secondary" data-devquick/);
  assert.match(html, /quickAssign__who/);   // several children without a car: each row says whose buttons they are (with one child the name is not repeated)
});
test('the quick-assign button names the driver (two cars can leave at the same time), the places stand at the right', () => {
  const html = withFakeNow(NOW, () => { sampleCoordinatorState({ deviations: {} }); S.devOpen = {}; return renderDevDirection('Ma', 'heen'); });
  assert.match(html, /quickAssign__driver">Jan Jansen</); assert.ok(html.indexOf('quickAssign__time') < html.indexOf('quickAssign__driver') && html.indexOf('quickAssign__driver') < html.indexOf('quickAssign__room'));
});
test('the Dagbericht card can be drawn folded (title + share button) or full', () => {
  const full = conclusieCardHtml('Ma'), bar = conclusieCardHtml('Ma', { collapsed: true });
  assert.match(full, /class="card conclusieCard/); assert.match(full, /conclusiePreview/); assert.doesNotMatch(full, /conclusieToggle/);
  assert.match(bar, /conclusieCard--bar/); assert.match(bar, /conclusieToggle/); assert.match(bar, /id="conclusieBtn"/); assert.doesNotMatch(bar, /conclusiePreview/);
});
test('Monday: the standard cars are the starting point (Eline and Jahaimy with Jan)', () => {
  const s = text(renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' }));
  assert.match(s, /Heen · Aalsmeer → Alkmaar [\d:-]+ .*? Klaar Vertrek Chauffeur -- geen chauffeur -- Jan Jansen/);
  assert.match(s, /Eline[^]*Jahaimy/);
});
test('renderDevDirection returns the block for a single direction', () => {
  sampleCoordinatorState({ deviationDay: 'Ma' });
  const html = withFakeNow(NOW, () => renderDevDirection('Ma', 'terug'));
  assert.match(text(html), /Terug · Alkmaar → Aalsmeer/);
});

// The match carpools moved to the Wedstrijden tab: see ui-matches.test.js.

console.log('\n=== WhatsApp share button ===');
test('the day screen no longer has the generic "Deel update via WhatsApp" button (only the conclusie-appje)', () => {
  const html = render(sampleCoordinatorState, { deviationDay: 'Ma' });
  assert.doesNotMatch(html, /waUpdateBtn|Deel update via WhatsApp/); assert.match(html, /id="conclusieBtn"/);
});
test('sendWhatsAppUpdate opens wa.me with the composed message (URL-encoded), in a new tab', () => {
  sampleParentState(); dom.opened.length = 0;
  withFakeNow(NOW, () => sendWhatsAppUpdate(() => 'Hallo & welkom\nTweede regel'));
  assert.deepEqual(dom.opened[0], ['https://wa.me/?text=Hallo%20%26%20welkom%0ATweede%20regel', '_blank', 'noopener,noreferrer']);
});
test('sendWhatsAppUpdate encodes non-ASCII characters as UTF-8 (en dash, arrow, é)', () => {
  sampleParentState(); dom.opened.length = 0;
  withFakeNow(NOW, () => sendWhatsAppUpdate(() => 'MA – Aalsmeer → Alkmaar café'));
  assert.equal(dom.opened[0][0], 'https://wa.me/?text=MA%20%E2%80%93%20Aalsmeer%20%E2%86%92%20Alkmaar%20caf%C3%A9');
});
test('wireWhatsAppButton hooks the click to sending that message', () => {
  sampleParentState(); dom.opened.length = 0;
  wireWhatsAppButton('wa-hero', () => 'Test');
  dom.el('wa-hero').onclick();
  assert.equal(dom.opened.length, 1); assert.equal(dom.opened[0][0], 'https://wa.me/?text=Test');
});

import { withFakeNowAsync } from './test-support.js';
import { backupHtml, conclusieCardHtml, flexSignupHtml } from '../ui-deviation.js';
import { shiftLabel } from '../locations.js';
import { locationsCfg } from '../ui-common.js';
import { sampleFamilies as _sampleFamilies } from './test-support.js';

console.log('\n=== conclusie-appje (US-03) ===');
test('the card shows the drafted text: "volgens schema" when nothing changed', () => {
  const s = text(render(sampleFlexParentState, { deviationDay: 'Vr' }));
  assert.match(s, /Dagbericht Vrijdag De dagcoördinator deelt dit om 20:00 in de groep\. Vrijdag: volgens schema\. Deel in de groep/);
});
test('with a deviation there is one line per change from Wijzigen', () => {
  const html = render(sampleFlexParentState, { deviationDay: 'Di' });
  assert.match(html, /id="conclusieCard"/);
  assert.match(text(html), /Gewijzigde chauffeur\/tijd: heen Kees de Vries 09:15 Rijdt ook mee heen: Eline, Evi Aangepast schema dinsdag 29 sep Heen · Aalsmeer → Alkmaar \(aangepast\): • 09:15 – Kees de Vries: Eline, Evi/);
});
test('the day coordinator sees the card highlighted, other parents do not', () => {
  sampleParentState({ dayCoordinators: { Di: 'f2' } });
  const yes = conclusieCardHtml('Di');
  assert.match(yes, /class="card conclusieCard forYou"/); assert.match(text(yes), /Jij bent dagcoördinator op dinsdag\. Deel het besluit met de groep\./);
  assert.match(yes, /id="conclusieBtn"/); assert.doesNotMatch(yes, /id="conclusieBtn"[^>]*secondary/);
  sampleParentState({ dayCoordinators: { Di: 'f3' } });
  const no = conclusieCardHtml('Di');
  assert.doesNotMatch(no, /conclusieCard forYou/); assert.match(no, /id="conclusieBtn"/, 'others can use the card too');
  sampleParentState({ dayCoordinators: { Di: 'f2' } });
  const other = conclusieCardHtml('Wo');
  assert.doesNotMatch(other, /conclusieCard forYou/, 'being coordinator on Tuesday does not highlight Wednesday');
});
test('the button opens WhatsApp with the text filled in and sends nothing itself', () => {
  render(sampleFlexParentState, { deviationDay: 'Di' }); dom.opened.length = 0;
  withFakeNow(NOW, () => dom.el('conclusieBtn').onclick());
  assert.equal(dom.opened.length, 1);
  const [url, target] = dom.opened[0];
  assert.match(url, /^https:\/\/wa\.me\/\?text=/); assert.equal(target, '_blank');
  assert.match(decodeURIComponent(url.split('text=')[1]), /^Gewijzigde chauffeur\/tijd: heen Kees de Vries 09:15\nRijdt ook mee heen: Eline, Evi\n\nAangepast schema dinsdag 29 sep\n/);
});
test('the card follows the open day', () => {
  sampleParentState({ deviationDay: 'Ma' });
  assert.match(withFakeNow(NOW, () => conclusieCardHtml('Ma')), /Dagbericht Maandag/);
});

console.log('\n=== no 1-op-1 WhatsApp buttons any more (design v2) ===');
test('Wijzigen has no direct WhatsApp buttons per driver; contact goes through the name (contact sheet)', () => {
  const html = render(sampleFlexParentState, { deviationDay: 'Di' });
  assert.doesNotMatch(html, /oneOnOne|Stem af met chauffeur|Stem 1-op-1 af/);
  assert.match(html, /data-contact="f4"/);
});

console.log('\n=== Back-up (reserves op Wijzigen) ===');
test('Back-up lists the reserves of the shift and leaves out the driver of the car', () => {
  sampleCoordinatorState({});
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }];
  const s = text(withFakeNow(NOW, () => backupHtml('Ma', 'heen', cars))).replace(/ ,/g, ',');
  assert.equal(s, 'Back-up: Piet Pieters, Kees de Vries, Tom Visser');
});
test('a driver of another car in the same shift is not a Back-up', () => {
  sampleCoordinatorState({});
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1'], departureTime: '07:30' }, { driverFamilyId: 'f2', girlIds: ['f2'], departureTime: '07:30' }];
  const s = text(withFakeNow(NOW, () => backupHtml('Ma', 'heen', cars))).replace(/ ,/g, ',');
  assert.equal(s, 'Back-up: Kees de Vries, Tom Visser');
});
test('each Back-up name opens the contact sheet with the ask for the time of the ride; your own name is plain text', () => {
  sampleParentState({ links: { p1: { familyId: 'f2' } } });   // Piet is a reserve himself
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }];
  const html = withFakeNow(NOW, () => backupHtml('Ma', 'heen', cars));
  assert.match(html, /data-contact="f3" data-contact-text="Hi! Zou jij de rit heen van maandag 28 september om 07:30 kunnen doen\?"/);
  assert.doesNotMatch(html, /data-contact="f2"/);      // no button for yourself
  assert.doesNotMatch(html, /wa\.me/);
  assert.match(text(html).replace(/ ,/g, ','), /Back-up: Piet Pieters, Kees de Vries, Tom Visser/);
});
test('no Back-up line when nobody is left, or when there is no ride', () => {
  sampleCoordinatorState({});
  assert.equal(backupHtml('Ma', 'heen', []), '');
  const all = [{ driverFamilyId: 'f1', girlIds: ['f1'] }, { driverFamilyId: 'f2', girlIds: ['f2'] }, { driverFamilyId: 'f3', girlIds: ['f3'] }, { driverFamilyId: 'f6', girlIds: ['f6'] }];
  assert.equal(backupHtml('Ma', 'heen', all), '');
});
test('Wijzigen shows the Back-up line for a direction', () => {
  const s = text(render(sampleCoordinatorState, { deviationDay: 'Di' }));
  assert.match(s, /Back-up: Piet Pieters ?, Mo Bakker/);
});

console.log('\n=== Flex aanmelden (US-05) ===');
const flexFamily = { parentName: 'Lotte Flex', girlName: 'Lotte', familyType: 'flex', capacity: 3, parentPhone1: '0677777777', parentPhone2: '', phoneKeys: ['0677777777'], schedule: {}, availability: {} };
function flexParent(patch = {}) { return sampleFlexParentState({ me: 'p9', links: { p9: { familyId: 'f9' } }, families: { ..._sampleFamilies(), f9: flexFamily }, ...patch }); }
test('a Flex parent sees a signup block per direction, with time, car choice, ride-along and drive-yourself', () => {
  const html = render(flexParent, { deviationDay: 'Ma' });
  assert.equal((html.match(/class="fold group flexSignup"/g) || []).length, 2);
  assert.doesNotMatch(html, /<details[^>]*flexSignup[^>]* open/); // collapsed by default
  const s = text(html);
  assert.match(s, /Flex: aanmelden voor deze dag Flex-leden rijden alleen mee op dagen dat ze zich aanmelden\. Lotte Flex Aankomst in Alkmaar/);
  assert.match(s, /Klaar om op te halen/); assert.match(s, /Rij mee/); assert.match(s, /Ik rijd zelf/);
  assert.match(html, /<option value="0">Auto: Jan Jansen<\/option>/);
});
test('a fixed parent does not see the block; the coordinator sees every Flex family', () => {
  const fams = { ..._sampleFamilies(), f9: flexFamily };
  assert.doesNotMatch(render(sampleParentState, { deviationDay: 'Ma', families: fams }), /flexSignup/);
  assert.match(render(sampleCoordinatorState, { deviationDay: 'Ma', families: fams }), /class="fold group flexSignup"/);
});
test('without a Flex family there is no block at all', () => {
  assert.doesNotMatch(render(sampleCoordinatorState, { deviationDay: 'Ma' }), /flexSignup/);
});
test('no free seat: only "ik rijd zelf" is offered; no car of her own: only ride-along', () => {
  flexParent();
  const full = [{ driverFamilyId: 'f5', girlIds: ['f5', 'f6', 'f1'] }];   // f5: capacity 4 = 3 passenger seats, all taken
  const noSeat = withFakeNow(NOW, () => flexSignupHtml('Ma', 'heen', full));
  assert.match(text(noSeat), /Geen auto met een vrije plek\./); assert.match(noSeat, /data-flexdrive/); assert.doesNotMatch(noSeat, /data-flexpass/);
  S.families.f9 = { ...flexFamily, capacity: 1 };
  const noCar = withFakeNow(NOW, () => flexSignupHtml('Ma', 'heen', [{ driverFamilyId: 'f1', girlIds: ['f1'] }]));
  assert.match(text(noCar), /Geen auto beschikbaar om zelf te rijden\./); assert.match(noCar, /data-flexpass/); assert.doesNotMatch(noCar, /data-flexdrive/);
});
test('the Flex arrival label names the arrival place of the rides of that shift', () => {
  flexParent();
  const label = cars => text(withFakeNow(NOW, () => flexSignupHtml('Ma', 'heen', cars)));
  assert.match(label([{ driverFamilyId: 'f1', girlIds: ['f1'] }]), /Aankomst in Alkmaar/);
  assert.match(label([{ driverFamilyId: 'f1', girlIds: ['f1'], destination: 'ATC' }]), /Aankomst in Wijdewormer/);
  assert.match(label([{ driverFamilyId: 'f1', girlIds: ['f1'] }, { driverFamilyId: 'f2', girlIds: ['f2'], destination: 'ATC' }]), /Aankomst in Alkmaar \/ Wijdewormer/);
});
test('a Flex girl who is signed up sees "Aangemeld" and a sign-off button instead of the form', () => {
  flexParent();
  const html = withFakeNow(NOW, () => flexSignupHtml('Ma', 'heen', [{ driverFamilyId: 'f1', girlIds: ['f1', 'f9'] }]));
  assert.match(text(html), /Lotte Flex · Aangemeld Afmelden/); assert.match(html, /data-flexoff="Ma\|heen\|f9"/); assert.doesNotMatch(html, /data-flexpass/);
});
test('a Flex driver is in the driver dropdown by name only (no pill) and gets no availability warning', () => {
  const dev = { Ma_heen: { day: 'Ma', direction: 'heen', weekKey: '2026-W40', expiresAt: 1791500000000, cars: [{ driverFamilyId: 'f9', girlIds: ['f9'], departureTime: '08:00' }] } };
  const html = renderOpen(flexParent, { deviationDay: 'Ma', deviations: dev });
  assert.match(html, /<option value="f9" selected>Lotte Flex<\/option>/);
  assert.doesNotMatch(html, /Deze ouder heeft voor dit moment geen beschikbaarheid/);
});

// Runs a signup button handler: the fake page hands out one button for the given selector.
async function clickFlex(selector, key, { time, car } = {}) {
  const btn = { dataset: { [selector.replace(/^\[data-|\]$/g, '')]: key } };
  if (time != null) dom.el('flexTime_' + key).value = time;
  if (car != null) dom.el('flexCar_' + key).value = car;
  const all = dom.doc.querySelectorAll; dom.doc.querySelectorAll = sel => sel === selector ? [btn] : all(sel);
  try { await withFakeNowAsync(NOW, async () => { renderDeviationTab(); await btn.onclick(); }); } finally { dom.doc.querySelectorAll = all; }
}
await testAsync('ride along: she is added to the chosen car in a deviation, and the departure moves earlier when needed', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily });
  flexParent({ deviationDay: 'Ma' }); S.settings.travelLeadMinutes = 60;
  await clickFlex('[data-flexpass]', 'Ma|heen|f9', { time: '07:45', car: '0' });
  const doc = fake.get('deviations/Ma_heen');
  assert.deepEqual(doc.cars[0].girlIds, ['f1', 'f2', 'f9']); assert.equal(doc.cars[0].departureTime, '06:45');
  assert.equal(doc.weekKey, '2026-W40');
  assert.match(toastText(), /Lotte rijdt mee/);
});
await testAsync('drive yourself: a new car with her as driver is added, terug leaves at her ready time', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily });
  flexParent({ deviationDay: 'Ma' });
  await clickFlex('[data-flexdrive]', 'Ma|terug|f9', { time: '16:30' });
  const cars = fake.get('deviations/Ma_terug').cars;
  assert.equal(cars.length, 2);
  assert.deepEqual(cars[1], { driverFamilyId: 'f9', girlIds: ['f9'], reserveFamilyIds: [], departureTime: '16:30' });
  assert.equal('baseGroupId' in cars[0], false);
  assert.match(toastText(), /Lotte rijdt zelf/);
});
await testAsync('no time filled in: nothing is saved and she is asked for a time', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily });
  flexParent({ deviationDay: 'Ma' });
  await clickFlex('[data-flexdrive]', 'Ma|heen|f9', { time: '' });
  assert.equal(fake.get('deviations/Ma_heen'), undefined); assert.match(toastText(), /Vul eerst een tijd in\./);
});
await testAsync('ride along without choosing a car: nothing is saved', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily });
  flexParent({ deviationDay: 'Ma' });
  await clickFlex('[data-flexpass]', 'Ma|heen|f9', { time: '08:00', car: '' });
  assert.equal(fake.get('deviations/Ma_heen'), undefined); assert.match(toastText(), /Kies een auto/);
});
await testAsync('sign off: she leaves the car again; her own car disappears when she was alone in it', async () => {
  const dev = { Ma_terug: { day: 'Ma', direction: 'terug', weekKey: '2026-W40', expiresAt: 1791500000000, cars: [{ driverFamilyId: 'f2', girlIds: ['f1', 'f2', 'f6'], departureTime: '17:30' }, { driverFamilyId: 'f9', girlIds: ['f9'], departureTime: '16:30' }] } };
  const fake = useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily, 'deviations/Ma_terug': dev.Ma_terug });
  flexParent({ deviationDay: 'Ma', deviations: dev });
  await clickFlex('[data-flexoff]', 'Ma|terug|f9');
  assert.deepEqual(fake.get('deviations/Ma_terug').cars.map(c => c.driverFamilyId), ['f2']);
  assert.match(toastText(), /Lotte is afgemeld/);
});
await testAsync('a Flex signup shows up in the conclusie-appje as "Rijdt ook mee"', async () => {
  useFakeDb({ ...sampleDbSeed(), 'families/f9': flexFamily });
  flexParent({ deviationDay: 'Ma' });
  await clickFlex('[data-flexpass]', 'Ma|heen|f9', { time: '08:30', car: '0' });
  S.deviations = { Ma_heen: { day: 'Ma', direction: 'heen', weekKey: '2026-W40', expiresAt: 1791500000000, cars: [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2', 'f9'], departureTime: '07:30' }] } };
  assert.match(withFakeNow(NOW, () => conclusieCardHtml('Ma')), /Rijdt ook mee heen: Lotte\n/);
});

console.log('\n=== one-off pickup / drop-off place per ride (US-15) ===');
test('every car has a "Plek (eenmalig)" choice with the default first and the three places', () => {
  const html = renderOpen(sampleFlexParentState, { deviationDay: 'Ma' });
  assert.match(html, /<select class="devLocSel devInput"[^>]*data-day="Ma" data-direction="heen" data-caridx="0"><option value="" selected>Standaard: Busstation<\/option><option value="busstation" >Busstation<\/option><option value="a4-de-hoek" >A4-De Hoek<\/option><option value="de-parel" >De Parel<\/option>/);
});
test('the saved choice is preselected; the default of the direction follows Beheer', () => {
  const dev = { Ma_heen: { day: 'Ma', direction: 'heen', weekKey: '2026-W40', expiresAt: 1791500000000, cars: [{ driverFamilyId: 'f1', girlIds: ['f1'], departureTime: '07:30', locationId: 'de-parel' }] } };
  const html = renderOpen(sampleFlexParentState, { deviationDay: 'Ma', deviations: dev, locationsDoc: { defaults: { heen: 'a4-de-hoek', terug: 'busstation' } } });
  assert.match(html, /<option value="" >Standaard: A4-De Hoek<\/option>/); assert.match(html, /<option value="de-parel" selected>De Parel<\/option>/);
});
async function pickPlace(value) {
  const sel = { dataset: { day: 'Ma', direction: 'heen', caridx: '0' }, value };
  const all = dom.doc.querySelectorAll; dom.doc.querySelectorAll = s => s === '.devLocSel' ? [sel] : all(s);
  try { await withFakeNowAsync(NOW, async () => { renderDeviationTab(); await sel.onchange(); }); } finally { dom.doc.querySelectorAll = all; }
}
await testAsync('choosing a place stores it on that car of the deviation only; choosing the default removes it again', async () => {
  const fake = useFakeDb(sampleDbSeed()); sampleFlexParentState({ deviationDay: 'Ma' });
  await pickPlace('a4-de-hoek');
  assert.equal(fake.get('deviations/Ma_heen').cars[0].locationId, 'a4-de-hoek');
  assert.equal(fake.get('deviations/Ma_terug'), undefined, 'the other direction is untouched');
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  await pickPlace('');
  assert.ok(!('locationId' in fake.get('deviations/Ma_heen').cars[0]));
});

console.log('\n=== during a period with a temporary rooster ===');
test('Wijzigen starts from the temporary rooster on a date where it applies: its car, its departure time, the handed-in times', () => {
  const html = withFakeNow(NOW, () => { sampleParentState({ periods: oneP({ name: 'Startweek', firstDay: '2026-09-28', lastDay: '2026-10-02', opensOn: '2026-09-20', deadlineDate: '2026-09-25', deadlineTime: '12:00' }), deviations: {},
    periodCars: { '2026-09-28_2026-09-29_terug': { periodFirstDay: '2026-09-28', date: '2026-09-29', direction: 'terug', madeAt: 1, by: 'x', cars: [{ driverFamilyId: 'f3', girlIds: ['f2'], departureTime: '12:00' }] } },
    periodEntries: { '2026-09-28_f2': { familyId: 'f2', periodFirstDay: '2026-09-28', days: { '2026-09-29': { heen: '09:00', terug: '12:00' } } } } }); S.devOpen = { 'Di|terug|0': true }; return renderDevDirection('Di', 'terug'); });
  assert.match(html, /type="time"[^>]*value="12:00"|value="12:00"[^>]*type="time"/); assert.match(html, /<option value="f3" selected/);
  assert.doesNotMatch(text(html), /Geen ritten gepland in het standaard Rooster/);
});
test('without a temporary rooster nothing changes for Wijzigen', () => {
  const a = withFakeNow(NOW, () => { sampleParentState({ deviations: {} }); return renderDevDirection('Ma', 'heen'); });
  const b = withFakeNow(NOW, () => { sampleParentState({ deviations: {}, periods: oneP({ name: 'x', firstDay: '2026-09-28', lastDay: '2026-10-02', opensOn: '2026-09-20', deadlineDate: '2026-09-25', deadlineTime: '12:00' }), periodCars: {}, periodEntries: {} }); return renderDevDirection('Ma', 'heen'); });
  assert.equal(a, b);
});

test('the "+ Passagier toevoegen" list is A-Z by daughter name', () => {
  sampleCoordinatorState({ deviationDay: 'Di' }); S.devOpen['Di|heen|0'] = true; S.devPick['Di|heen|0'] = true;
  withFakeNow(NOW, () => renderDeviationTab());
  const names = [...dom.html('tab-deviation').matchAll(/devPickRow__name">([^<·]+?)(?: · flex)?<\/span>/g)].map(m => m[1]);
  assert.ok(names.length > 1); assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'nl')));
  S.devPick = {};
});

console.log('\n=== compact ride card (Ritkaart): one line closed, "Wijzig" unfolds the form ===');
// Runs the handlers of the rendered page for one selector with the given fake elements.
async function fire(selector, el, ev = 'onclick') {
  const all = dom.doc.querySelectorAll; dom.doc.querySelectorAll = s => s === selector ? [el] : all(s);
  try { await withFakeNowAsync(NOW, async () => { renderDeviationTab(); await el[ev](); }); } finally { dom.doc.querySelectorAll = all; }
}
// The live listener of the app brings a saved change back into S.deviations; the fake db does not, so the tests do it by hand.
const syncDev = fake => { S.deviations = Object.fromEntries(['Ma_heen', 'Ma_terug'].filter(k => fake.get('deviations/' + k)).map(k => [k, fake.get('deviations/' + k)])); withFakeNow(NOW, () => renderDeviationTab()); };
const dev1 = (cars, dir = 'heen') => ({ Ma_heen: { day: 'Ma', direction: 'heen', weekKey: '2026-W40', expiresAt: 1791500000000, cars: [] }, ['Ma_' + dir]: { day: 'Ma', direction: dir, weekKey: '2026-W40', expiresAt: 1791500000000, cars } });
test('closed: one line with time, driver and route, then the passengers; no form fields', () => {
  const html = render(sampleCoordinatorState, { deviationDay: 'Ma' });
  assert.match(text(html), /Heen · Aalsmeer → Alkmaar 0\d:\d\d Jan Jansen Busstation → AFC (?:'|&#39;)34 Wijzig Eline Jahaimy/);
  assert.match(html, /class="devRideHead" data-devtoggle="Ma\|heen\|0" aria-expanded="false"/);
  assert.doesNotMatch(html, /devDriverSel|devLocSel|devDeptimeInp|data-devdest|devKidMore/);
});
test('open: the button says Klaar and shows time, driver, pickup, arrival (AFC \'34 / ATC) and the children', () => {
  const html = renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' });
  const s = text(html);
  assert.match(s, /Jan Jansen Busstation → AFC (?:'|&#39;)34 Klaar/);
  assert.match(s, /Vertrek Chauffeur .* Ophalen \(alleen deze rit\) .* Aankomst AFC (?:'|&#39;)34 Alkmaar ATC Wijdewormer Kinderen Eline \d\d:\d\d Jahaimy \d\d:\d\d/);
  assert.doesNotMatch(s, /AZ Trainingscomplex/);              // the arrival button says ATC
  assert.match(html, /data-devdest="AFC"[^>]*aria-pressed="true"/); assert.match(html, /data-devdest="ATC"[^>]*aria-pressed="false"/);
  assert.match(html, /<option value="__free" >Ander adres…<\/option>/);
  assert.doesNotMatch(html, /devLocText/);                    // the free input only appears after "Ander adres…" (or when it holds a value)
});
await testAsync('"Wijzig" opens one ride, "Klaar" closes it again', async () => {
  render(sampleCoordinatorState, { deviationDay: 'Ma' });
  await fire('[data-devtoggle]', { dataset: { devtoggle: 'Ma|heen|0' } });
  assert.equal(S.devOpen['Ma|heen|0'], true);
  assert.match(text(dom.html('tab-deviation')), /Klaar Vertrek Chauffeur/);
  await fire('[data-devtoggle]', { dataset: { devtoggle: 'Ma|heen|0' } });
  assert.ok(!S.devOpen['Ma|heen|0']); assert.doesNotMatch(dom.html('tab-deviation'), /devDriverSel/);
});
await testAsync('"Ander adres…" opens the free input without saving anything; a typed address shows on the closed line', async () => {
  const fake = useFakeDb(sampleDbSeed()); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' });
  await fire('.devLocSel', { dataset: { day: 'Ma', direction: 'heen', caridx: '0' }, value: '__free' }, 'onchange');
  assert.equal(fake.get('deviations/Ma_heen'), undefined);
  assert.match(dom.html('tab-deviation'), /<input type="text" class="devLocText devInput"/);
});
await testAsync('arrival: choosing ATC stores it on that car only; the header and the route follow; AFC \'34 is the standard again', async () => {
  const fake = useFakeDb(sampleDbSeed()); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' });
  await fire('[data-devdest]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', devdest: 'ATC' } });
  assert.equal(fake.get('deviations/Ma_heen').cars[0].destination, 'ATC');
  assert.equal(fake.get('deviations/Ma_terug'), undefined, 'the other direction is untouched');
  S.deviations = Object.fromEntries(fake.collection('deviations'));
  const s = text(render(sampleCoordinatorState, { deviationDay: 'Ma', deviations: S.deviations }));
  assert.match(s, /Heen · Aalsmeer → Wijdewormer \d\d:\d\d Jan Jansen Busstation → ATC Wijzig/);
  assert.match(s, /Terug · Alkmaar → Aalsmeer/);
  assert.match(withFakeNow(NOW, () => shiftLabel({ departureTime: '08:00', destination: 'ATC' }, 'terug', locationsCfg(), 'Ma')), /^08:00 ATC → Busstation$/);
  await fire('[data-devdest]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', devdest: 'AFC' } });
  assert.ok(!('destination' in fake.get('deviations/Ma_heen').cars[0]));
});
await testAsync('arrival: when the standard rooster car has ATC as standard, choosing AFC is stored as the one-off change and ATC is not', async () => {
  const seed = sampleDbSeed(); seed['groups/Ma_heen_1'] = { ...seed['groups/Ma_heen_1'], stdDestination: 'ATC' };
  const fake = useFakeDb(seed); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', groups: Object.fromEntries(Object.entries(seed).filter(([k]) => k.startsWith('groups/')).map(([k, v]) => [k.slice(7), v])) });
  await fire('[data-devdest]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', devdest: 'AFC' } });
  assert.equal(fake.get('deviations/Ma_heen').cars[0].destination, 'AFC');
  await fire('[data-devdest]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', devdest: 'ATC' } });
  assert.ok(!('destination' in fake.get('deviations/Ma_heen').cars[0]) || fake.get('deviations/Ma_heen').cars[0].destination === undefined);
});
await testAsync('removing a child shows the result with "Ongedaan" in the card; Ongedaan puts her back', async () => {
  const fake = useFakeDb(sampleDbSeed()); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' });
  // One car: no ··· menu, the trash is in the line at once.
  assert.doesNotMatch(dom.html('tab-deviation'), /devKidMore/);
  assert.match(dom.html('tab-deviation'), /data-devremove="1"[^>]*data-girl="f1"|data-girl="f1"[^>]*data-devremove="1"/);
  const before = fake.get('deviations/Ma_heen');
  await fire('.devRemoveBtn', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', girl: 'f1' } });
  assert.ok(!fake.get('deviations/Ma_heen').cars[0].girlIds.includes('f1'));
  assert.match(text(dom.html('tab-deviation')), /verwijderd uit deze auto\. Ongedaan/);
  assert.equal(S.devKid, null);
  await fire('[data-devundo]', { dataset: { devundo: '1' } });
  assert.ok(fake.get('deviations/Ma_heen').cars[0].girlIds.includes('f1'));
  assert.equal(S.devUndo, null); assert.doesNotMatch(dom.html('tab-deviation'), /devToast/);
});
const delBtn = idx => ({ dataset: { day: 'Ma', direction: 'heen', caridx: String(idx) }, innerHTML: 'Verwijder auto', textContent: '', classList: { add() {}, remove() {} } });
const twoCars = () => [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }, { driverFamilyId: 'f3', girlIds: [], departureTime: '' }];
await testAsync('delete car: an empty car is removed at once, with a toast', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(twoCars()).Ma_heen }); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(twoCars()) });
  assert.match(dom.html('tab-deviation'), /data-devdelcar="1"/);
  await fire('.devDeleteCar', delBtn(1));
  const saved = fake.get('deviations/Ma_heen').cars;
  assert.equal(saved.length, 1); assert.equal(saved[0].driverFamilyId, 'f1');
  assert.match(toastText(), /Auto van .* verwijderd/);
});
await testAsync('delete car: a car with passengers asks to tap again first and names who becomes unassigned', async () => {
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(twoCars()).Ma_heen }); renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(twoCars()) });
  const b = delBtn(0);
  await fire('.devDeleteCar', b);
  assert.equal(fake.get('deviations/Ma_heen').cars.length, 2);   // nothing deleted yet
  assert.match(b.textContent, /Met passagiers: .* worden niet ingedeeld\. Tik nogmaals/);
  await fire('.devDeleteCar', b);
  const saved = fake.get('deviations/Ma_heen').cars;
  assert.equal(saved.length, 1); assert.equal(saved[0].driverFamilyId, 'f3');
});
test('delete car: no button when it is the only car of the shift (an empty list would mean "back to standard")', () => {
  const one = dev1([{ driverFamilyId: 'f1', girlIds: [], departureTime: '07:30' }]);
  useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': one.Ma_heen });
  assert.doesNotMatch(renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: one }), /devdelcar/);
});
await testAsync('moving a child offers one button per other car and shows "Ongedaan" in the card she left', async () => {
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }, { driverFamilyId: 'f3', girlIds: ['f6'], departureTime: '07:30' }];
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(cars).Ma_heen }); const d = { ...dev1(cars) };
  renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: d });
  assert.match(dom.html('tab-deviation'), /devKidMoveBtn[^>]*title="Naar Kees de Vries"/);   // one other car: the move icon sits in the line
  assert.match(dom.html('tab-deviation'), /class="devKidBtn danger devRemoveBtn"[^>]*>\s*<svg[^>]*>[^]*?<\/svg>\s*<\/button>/);   // trash icon only, no text
  await fire('[data-devmove]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', girl: 'f2', devmove: '1' } });
  const saved = fake.get('deviations/Ma_heen').cars;
  assert.ok(!saved[0].girlIds.includes('f2')); assert.ok(saved[1].girlIds.includes('f2'));
  assert.match(text(dom.html('tab-deviation')), /verplaatst\. Ongedaan/);
});

await testAsync('a time set by hand stays when a speelster is moved or removed afterwards (user feedback: time jumped back)', async () => {
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }, { driverFamilyId: 'f3', girlIds: ['f6'], departureTime: '07:30' }];
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(cars).Ma_heen });
  renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars) });
  await fire('.devDeptimeInp', { dataset: { day: 'Ma', direction: 'heen', caridx: '0' }, value: '06:45' }, 'onchange');
  assert.equal(fake.get('deviations/Ma_heen').cars[0].departureTime, '06:45');
  syncDev(fake);
  await fire('[data-devmove]', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', girl: 'f2', devmove: '1' } });
  assert.equal(fake.get('deviations/Ma_heen').cars[0].departureTime, '06:45', 'the car she left keeps the time set by hand');
  syncDev(fake);
  await fire('.devRemoveBtn', { dataset: { day: 'Ma', direction: 'heen', caridx: '0', girl: 'f1' } });
  assert.equal(fake.get('deviations/Ma_heen').cars[0].departureTime, '06:45', 'removing keeps it too');
});
test('Ritbeurs: only while the switch is on is the tab Vervanger; off leaves the pointer to Tijden wijzigen (weekrooster family)', () => {
  const off = render(sampleParentState, { ritbeurs: { on: false } });
  assert.doesNotMatch(off, /data-rbview|Zoekt een vervanger/); assert.match(off, /id="wrOpenFlow"/);
  const on = render(sampleParentState, { ritbeurs: { on: true } });
  assert.doesNotMatch(on, /data-rbview|class="segmented"|id="wrForm"|id="wrOpenFlow"/);
  assert.match(text(on), /Zoekt een vervanger/);
});

test('design v2: ui-deviation.js only uses variables from tokens.css in its inline styles', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../ui-deviation.js', import.meta.url), 'utf8');
  const tokens = fs.readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');
  const unknown = [...src.matchAll(/var\((--[\w-]+)\)/g)].map(x => x[1]).filter(v => !tokens.includes(v + ':'));
  assert.deepEqual(unknown, []);
});

import { assertNoUnusedImports } from './test-support.js';
await testAsync('Wijzigen: moving the daughter away from her driving parent on a terug ride saves, then asks the choice in a sheet ("Eigen ouder rijdt mee")', () => withSheets(async () => {
  const cars = [{ driverFamilyId: 'f2', girlIds: ['f2', 'f6'], departureTime: '17:30' }, { driverFamilyId: 'f3', girlIds: ['f1'], departureTime: '17:00' }];
  const rules = { rules: [{ type: 'ownCar', girlId: 'f2', direction: 'terug' }] };
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_terug': dev1(cars, 'terug').Ma_terug });
  renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars, 'terug'), prefs: rules });
  await fire('[data-devmove]', { dataset: { day: 'Ma', direction: 'terug', caridx: '0', girl: 'f2', devmove: '1' } });
  assert.ok(fake.get('deviations/Ma_terug').cars[1].girlIds.includes('f2'), 'saved anyway');
  assert.ok(lastSheet, 'a sheet asks the choice at once'); const sheet = text(lastSheet.innerHTML);
  assert.match(sheet, /Past niet bij de regel/); assert.match(sheet, /Let op: de eigen ouder rijdt, maar Jahaimy zit in een andere auto/); assert.match(sheet, /Zet terug/); assert.match(sheet, /Toch doorgaan/); assert.doesNotMatch(lastSheet.innerHTML, /sheet__handle/, 'no handle: it cannot be dragged away');
  assert.ok(S.devOwn['Ma|terug'], 'the warning waits for a choice');
  // Toch doorgaan: the plan stays, a quiet line says it was on purpose
  choice('go').onclick(); syncDev(fake);
  assert.equal(S.devOwn['Ma|terug'].kept, true); assert.match(text(dom.html('tab-deviation')), /Bewust ingedeeld tegen de regel: Jahaimy zit niet bij haar eigen ouder/);
  assert.ok(fake.get('deviations/Ma_terug').cars[1].girlIds.includes('f2'), 'nothing changed in the data');
}));
await testAsync('Wijzigen: Zet terug puts the cars back as they were', () => withSheets(async () => {
  const cars = [{ driverFamilyId: 'f2', girlIds: ['f2', 'f6'], departureTime: '17:30' }, { driverFamilyId: 'f3', girlIds: ['f1'], departureTime: '17:00' }];
  const rules = { rules: [{ type: 'ownCar', girlId: 'f2', direction: 'terug' }] };
  const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_terug': dev1(cars, 'terug').Ma_terug });
  renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars, 'terug'), prefs: rules });
  await fire('[data-devmove]', { dataset: { day: 'Ma', direction: 'terug', caridx: '0', girl: 'f2', devmove: '1' } });
  assert.ok(S.devOwn['Ma|terug']);
  await choice('back').onclick(); syncDev(fake);
  assert.deepEqual(fake.get('deviations/Ma_terug').cars.map(c => c.girlIds), [['f2', 'f6'], ['f1']], 'back as before');
  assert.equal(S.devOwn['Ma|terug'], undefined); assert.doesNotMatch(dom.html('tab-deviation'), /Bewust ingedeeld/);
}));
await testAsync('Wijzigen: choosing another driver that breaks the rule asks the choice and keeps the "Ongedaan" button; the same change without the rule asks nothing', () => withSheets(async () => {
  const cars = [{ driverFamilyId: 'f3', girlIds: ['f2'], departureTime: '17:00' }, { driverFamilyId: 'f1', girlIds: ['f6'], departureTime: '17:30' }];
  const run = async prefs => {
    const fake = useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_terug': dev1(cars, 'terug').Ma_terug });
    renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars, 'terug'), prefs });
    await fire('.devDriverSel', { value: 'f2', dataset: { day: 'Ma', direction: 'terug', caridx: '1' } }, 'onchange');
    const toast = toastText(); syncDev(fake);
    return { toast, sheet: lastSheet ? text(lastSheet.innerHTML) : '' };
  };
  const warned = await run({ rules: [{ type: 'ownCar', girlId: 'f2', direction: 'terug' }] });
  assert.match(warned.sheet, /Let op: de eigen ouder rijdt, maar Jahaimy zit in een andere auto/); assert.match(warned.toast, /Ongedaan/); assert.match(warned.sheet, /Zet terug/);
  S.devOwn = {}; lastSheet = null;
  assert.equal((await run({ rules: [] })).sheet, '', 'without the rule no sheet');
}));
test('Wijzigen: for a Flex family (no week form) an open Rooster editor (S.wrEdit) changes nothing, the day editor of Wijzigen is drawn', () => {
  const html = render(sampleFlexParentState, { wrEdit: { day: 'Ma', override: true } }); assert.match(html, /devDir|daysection/); S.wrEdit = null;
});
test('ui-deviation.js imports nothing it does not use', () => assertNoUnusedImports('ui-deviation.js'));

test('Afwijkend weekrooster: a family with a daughter of their own has no form and no day editor in this tab (Tijden wijzigen is a screen of Mijn week); a Flex family keeps the day editor', () => {
  useFakeDb(sampleDbSeed());
  sampleParentState({}); withFakeNow(NOW, () => renderDeviationTab());
  assert.match(dom.html('tab-deviation'), /id="wrOpenFlow"/); assert.doesNotMatch(dom.html('tab-deviation'), /id="wrForm"|data-devday/);
  assert.match(text(dom.html('tab-deviation')), /Tijden wijzigen vind je nu in Mijn week/);
  withFakeNow(NOW, () => dom.el('wrOpenFlow').onclick()); assert.equal(S.wrFlow, true, 'the button opens the screen'); S.wrFlow = false; S.wrForm = null;
  sampleFlexParentState({}); withFakeNow(NOW, () => renderDeviationTab());
  assert.doesNotMatch(dom.html('tab-deviation'), /id="wrOpenFlow"/); assert.match(dom.html('tab-deviation'), /data-devday/);
});

test('Wijzigen shows the spinner while the data is loading', () => {
  assert.match(render(sampleParentState, { deviationsLoaded: false }), /class="spinner"/);
  assert.doesNotMatch(render(sampleParentState, {}), /class="spinner"/);
});

await testAsync('Wijzigen is not redrawn while a time field of the week form has the focus (the picker on a phone stays open)', async () => {
  const { holdFormRedraw } = await import('../ui-weekrooster-form.js');
  document.activeElement = null; assert.equal(holdFormRedraw(), false);
  document.activeElement = { classList: { contains: c => c === 'wrTime' } }; assert.equal(holdFormRedraw(), true);
  document.activeElement = { classList: { contains: c => c === 'rbSel' } }; assert.equal(holdFormRedraw(), true, 'also the time lists of Ritbeurs');
  document.activeElement = null;
});
test('no lightning icon in this screen (owner, 2026-10-31)', () => {
  assert.doesNotMatch(readSrcFile(new URL('../ui-deviation.js', import.meta.url), 'utf8'), /lightning/);
});


test('a child shows the time shownTime gives: an open request counts at once', () => {
  setAskedTimeOf(() => '08:08');
  try { assert.match(renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' }), /class="devKidTime"[^>]*>08:08</); }
  finally { setAskedTimeOf(null); }
});
test('a child shows her time: Heen = present at, Terug = ready at (title says which)', () => {
  const heen = renderOpen(sampleCoordinatorState, { deviationDay: 'Ma' });
  assert.match(heen, /class="devKidTime" title="Aanwezig om \d\d:\d\d">\d\d:\d\d</);
  assert.match(heen, /class="devKidTime" title="Klaar om \d\d:\d\d">\d\d:\d\d</);
});
test('with two cars (one other car) the move icon and the trash sit in the line, no ··· menu', () => {
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }, { driverFamilyId: 'f3', girlIds: ['f6'], departureTime: '07:30' }];
  useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(cars).Ma_heen });
  const html = renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars) });
  assert.doesNotMatch(html, /devKidMore/); assert.match(html, /devKidMoveBtn/); assert.match(html, /devRemoveBtn/);
});
test('with three cars the ··· menu stays (several cars to move to), with the time in the line', () => {
  const cars = [{ driverFamilyId: 'f1', girlIds: ['f1', 'f2'], departureTime: '07:30' }, { driverFamilyId: 'f3', girlIds: ['f6'], departureTime: '07:30' }, { driverFamilyId: '', girlIds: [], departureTime: '07:30' }];
  useFakeDb({ ...sampleDbSeed(), 'deviations/Ma_heen': dev1(cars).Ma_heen });
  const html = renderOpen(sampleCoordinatorState, { deviationDay: 'Ma', deviations: dev1(cars) });
  assert.match(html, /devKidMore/); assert.match(html, /devKidTime/);
});

test('Wijzigen saves straight away: the impact-preview gate (skipGate) is gone', async () => {
  const { readFileSync } = await import('node:fs');
  assert.doesNotMatch(readFileSync(new URL('../ui-deviation.js', import.meta.url), 'utf8'), /skipGate/);
});

test('ui-deviation.js: inline style="..." count is 0 (everything is a class from components.css); the last inline styles moved to components.css', () => {
  const src = readSrcInline(new URL('../ui-deviation.js', import.meta.url), 'utf8');
  assert.equal((src.match(/style="/g) || []).length, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

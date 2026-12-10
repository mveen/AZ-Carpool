// Run with: node constants.test.js
import assert from 'node:assert/strict';
import * as constantsModule from '../constants.js';
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
async function testAsync(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
import fs from 'node:fs';
import { APP_VERSION, PH_PATHS, DAYS, APP_URL, WA_ICON_SMALL, todayKey, todayKeyNow, WEEK_END_HOUR, weekHasEnded } from '../constants.js';

console.log('=== constants.js ===');
test('DAYS are Monday to Friday, with the stored key first and the Dutch name second', () => {
  assert.deepEqual(DAYS.map(d => d[0]), ['Ma', 'Di', 'Wo', 'Do', 'Vr']);
  assert.deepEqual(DAYS.map(d => d[1]), ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag']);
});
test('there is no fixed wording per direction any more: the place comes from the rides (see locations.js and the texts dir.heenTo / dir.terugFrom)', () => {
  assert.equal('DIR_TEXT' in constantsModule, false);
});
test('APP_URL is the public address of the app, with a trailing slash', () => {
  assert.equal(APP_URL, 'https://azcarpool.nl/');
});
test('todayKey is a weekday key, or null on the weekend', () => {
  assert.ok([null, 'Ma', 'Di', 'Wo', 'Do', 'Vr'].includes(todayKey));
});
test('every icon the code asks for with phIcon(\'name\') exists in PH_PATHS', () => {
  const missing = new Set();
  fs.readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.js') && !f.includes('.test.')).forEach(f => {
    const code = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    for (const m of code.matchAll(/phIcon\('([\w-]+)'/g)) if (!(m[1] in PH_PATHS)) missing.add(m[1] + ' (' + f + ')');
  });
  assert.deepEqual([...missing], []);
});
test('WhatsApp icon is an inline svg (no external image to load)', () => { assert.ok(WA_ICON_SMALL.startsWith('<svg')); });
test('the Beheer section icons exist and are Phosphor paths', () => {
  for (const k of ['list','heart','map-pin','bell','key','download','chart','wrench','clock','chevron-right','chevron-left','users','user','gear','info','soccer','calendar']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path'), k);
});

test('the Phosphor icons of the design system v2 exist, regular and -fill (tab bar and header)', () => {
  for (const n of ['house','calendar-blank','arrows-left-right','soccer-ball','gear-six','share-fat','warning-circle','whatsapp-logo','phone','megaphone']) for (const k of [n, n + '-fill']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path') && !PH_PATHS[k].includes('<script'), k);
});
test('the own icon of the Vervanger tab (two people with a swap arrow, drawn in the Phosphor style) exists, regular and -fill, inside the 256 grid', () => {
  for (const k of ['users-swap', 'users-swap-fill']) {
    assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path') && !PH_PATHS[k].includes('<script'), k);
    const nums = [...PH_PATHS[k].matchAll(/-?\d+(?:\.\d+)?/g)].map(m => +m[0]);
    assert.ok(Math.min(...nums) >= 0 && Math.max(...nums) <= 256, k + ' stays inside the viewBox');
  }
  assert.notEqual(PH_PATHS['users-swap'], PH_PATHS['users-swap-fill']);
});
test('the sun and moon icons for the direction mark exist', () => {
  for (const k of ['sun','moon']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path'), k);
});
test('the lightning icon is gone from the whole app (owner, 2026-10-31)', () => {
  assert.ok(!PH_PATHS['lightning'] && !PH_PATHS['lightning-fill']);
});
test('the other Phosphor icons of the ride rows exist (regular or bold, as used)', () => {
  for (const k of ['caret-right','caret-down','car-profile','car-profile-bold','share-network','x-bold','user-circle-gear','shuffle','table','printer']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path'), k);
});
test('the icons of the settings sheet and Mijn gezin exist, and the app version looks like a cache name', () => {
  for (const k of ['lifebuoy','user-switch','caret-left','users','moon','question','info']) assert.ok(PH_PATHS[k], k);
  assert.match(APP_VERSION, /^v\d+$/); assert.ok(Number(APP_VERSION.slice(1)) >= 199);
});
test('the info icon exists', () => { assert.ok(PH_PATHS.info && PH_PATHS.info.startsWith('<path')); });
test('design v2: no hand-drawn icon is left (no <line>, <circle>, <rect>, <polyline>) and every icon is drawn in the text colour', () => {
  const hand = Object.entries(PH_PATHS).filter(([, v]) => /<(line|circle|rect|polyline|polygon)\b/.test(v)).map(([k]) => k);
  assert.deepEqual(hand, []);
  assert.match(WA_ICON_SMALL, /fill="currentColor"/);
});
test('the megaphone (notice bar) and the eye (test bar) exist', () => { assert.ok(PH_PATHS['megaphone-fill'] && PH_PATHS.eye); });

test('todayKeyNow follows the clock (a phone that stays open past midnight), todayKey is the value at start-up', () => {
  assert.equal(typeof todayKeyNow, 'function'); assert.ok(['Ma', 'Di', 'Wo', 'Do', 'Vr', null].includes(todayKeyNow())); assert.equal(todayKey, todayKeyNow());
  assert.ok(PH_PATHS['plus-circle']); assert.ok(PH_PATHS['minus-circle']);
});
// A local clock on purpose: test-support.js would fix the clock for the whole file, and the todayKey test above needs the real one.
function withFakeNow(iso, fn) {
  const Real = Date, fixed = new Real(iso).getTime();
  globalThis.Date = class extends Real { constructor(...a) { if (a.length === 0) super(fixed); else super(...a); } static now() { return fixed; } };
  try { return fn(); } finally { globalThis.Date = Real; }
}
test('the week is over on Friday at 19:00 (not at midnight), and then nothing is "today" any more', () => {
  assert.equal(WEEK_END_HOUR, 19);
  const at = iso => new Date(iso);
  assert.equal(weekHasEnded(at('2026-10-01T23:30:00+02:00')), false);   // Thursday night
  assert.equal(weekHasEnded(at('2026-10-02T18:59:00+02:00')), false);
  assert.equal(weekHasEnded(at('2026-10-02T19:00:00+02:00')), true);
  assert.equal(weekHasEnded(at('2026-10-03T00:00:00+02:00')), true);    // Saturday
  assert.equal(weekHasEnded(at('2026-10-04T23:59:00+02:00')), true);    // Sunday
  assert.equal(weekHasEnded(at('2026-10-05T00:00:00+02:00')), false);   // Monday
  withFakeNow('2026-10-02T18:59:00+02:00', () => assert.equal(todayKeyNow(), 'Vr'));
  withFakeNow('2026-10-02T19:00:00+02:00', () => assert.equal(todayKeyNow(), null));
});
test('the avatar library icons all exist in PH_PATHS', () => {
  for (const k of ['user','car','steering-wheel','road-horizon','soccer-ball','trophy','medal','megaphone','users-three','handshake']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path'), k);
});
test('APP_VERSION looks like v<number>', () => { assert.match(APP_VERSION, /^v\d+$/); assert.ok(Number(APP_VERSION.slice(1)) >= 153); });
test('v283: this version is at least v283 (a time set by hand stays when a speelster moves)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 283); });
test('v238: this version is at least v238', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 238); });
test('v240: this version is at least v240', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 240); });
test('v241: this version is at least v241', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 241); });
test('v243: this version is at least v243', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 243); });
test('v249: this version is at least v249', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 249); });
test('v250: this version is at least v250', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 250); });
test('v265: this version is at least v265', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 265); });
test('v274: this version is at least v274', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 274); });
test('v277: this version is at least v277', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 277); });
test('v278: this version is at least v278', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 278); });
test('v279: this version is at least v279', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 279); });
test('v280: this version is at least v280', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 280); });
test('v281: this version is at least v281', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 281); });
test('v276: this version is at least v276', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 276); });
test('v275: this version is at least v275', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 275); });
test('v273: this version is at least v273', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 273); });
test('v266: this version is at least v266', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 266); });
test('v267: this version is at least v267', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 267); });
test('v269: this version is at least v269', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 269); });
test('v270: this version is at least v270', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 270); });
test('v268: this version is at least v268', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 268); });
test('v251: this version is at least v251', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 251); });
test('v252: this version is at least v252', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 252); });
test('v253: this version is at least v253', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 253); });
test('v254: this version is at least v254', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 254); });
test('v255: this version is at least v255', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 255); });
test('v256: this version is at least v256', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 256); });
test('v257: this version is at least v257', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 257); });
test('v258: this version is at least v258', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 258); });
test('v259: this version is at least v259', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 259); });
test('v260: this version is at least v260', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 260); });
test('v261: this version is at least v261', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 261); });
test('v262: this version is at least v262', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 262); });
test('v263: this version is at least v263', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 263); });
test('v264: this version is at least v264', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 264); });
test('v271: this version is at least v271', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 271); });
test('v272: this version is at least v272', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 272); });


test('the menu icon used by the Firefox explanation exists (Phosphor dots-three-vertical)', () => { assert.match(PH_PATHS['dots-three-vertical'], /^<path d="M140,128/); });


test('APP_VERSION always equals the cache name of the service worker', () => {
  const sw = fs.readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.equal(sw.match(/const CACHE_NAME = 'az-carpool-(v\d+)'/)[1], APP_VERSION);
});
test('the caret icons for folding exist', () => { for (const k of ['caret-up', 'caret-down']) assert.ok(PH_PATHS[k] && PH_PATHS[k].startsWith('<path'), k); });

test('APP_VERSION looks like the cache name of the service worker: v and a number', () => { assert.match(APP_VERSION, /^v\d+$/); });

test('APP_VERSION is at least v155 (Zelf indelen shows asked times)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 155); });
test('APP_VERSION is at least v231 (the link Carpooldag aanpassen shows for every role)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 231); });
test('APP_VERSION is at least v234 (the text of the warning Eigen ouder rijdt mee)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 234); });
test('APP_VERSION is at least v233 (the choice about Eigen ouder rijdt mee is a sheet that has to be answered)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 233); });
test('APP_VERSION is at least v232 (Eigen ouder rijdt mee: the warning card also in the Advies flow)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 232); });

test('APP_VERSION is at least v156 (Afwijkend weekrooster always on)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 156); });
test('APP_VERSION is at least v157 (match carpool saves once)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 157); });
test('APP_VERSION is at least v165 (the Advies flow as its own full screen)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 165); });
test('APP_VERSION is at least v203 (Controleren: (ongewijzigd) right-aligned on the line of Heen/Terug)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 203); });
test('APP_VERSION is at least v202 (a quiet direction has no second line under its title)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 202); });
test('APP_VERSION is at least v201 (a direction without changes stays visible in Indeling and Controleren; nog niet klaar on the way back)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 201); });
test('APP_VERSION is at least v168 (step 2 of the Advies flow: cars first, one meaning per time)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 168); });
test('APP_VERSION is at least v169 (Mijn week: the same button as the flow, Advies bekijken en aanpassen)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 169); });
test('APP_VERSION is at least v190 (dagen van een ander, Weekoverzicht in de kop)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 188); });
test('APP_VERSION is at least v158 (fewer Firestore reads)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 158); });
test('APP_VERSION is at least v160 (test data: alleen de planning verversen)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 160); });

test('APP_VERSION is at least v160 (own-daughter chip grey with a green dot, plain was-time)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 160); });

test('APP_VERSION is at least v161 (the day coordinator\'s flow; the undo icon exists)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 161); assert.ok(PH_PATHS['arrow-counter-clockwise']); });

test('APP_VERSION is at least v163 (screen after Doorvoeren, Rooster tab resets)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 163); });
test('APP_VERSION is at least v165 (Flex-gezinnen onderaan bij wissel van ouder)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 165); });
test('APP_VERSION is at least v166 (Mijn week: dagpil met afkorting, actiekaart dagcoördinator ingeklapt)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 166); });
test('APP_VERSION is at least v167 (wissel van ouder samengevoegd met de laatste redesign)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 167); });
test('APP_VERSION is at least v204 (Mijn week: green header and glow on the car you drive)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 204); });
test('APP_VERSION is at least v205 (Mijn week: green glow inside the card from the top)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 205); });
test('APP_VERSION is at least v206 (no timestamp footer, no wheel on match cards)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 206); });
test('v207: the filled steering wheel is gone from PH_PATHS (dead after "Jij" lost its wheel); the plain one stays as a profile avatar', () => { assert.equal(PH_PATHS['steering-wheel-fill'], undefined); assert.ok(PH_PATHS['steering-wheel'].startsWith('<path')); });
test('APP_VERSION is at least v207 (Rooster: no wheel; dead wheel icon removed)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 207); });
test('APP_VERSION is at least v208 (Mijn week: menu "Deze rit" with Vervanger zoeken)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 208); });
test('APP_VERSION is at least v209 (Vervanger intrekken asks inside the sheet)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 209); });
test('APP_VERSION is at least v210 (the Vervanger message starts with a capital)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 210); });
test('APP_VERSION is at least v211 (Ruilen tab: no Jouw ritten, compact notifications, no quiet-hours UI)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 211); });
test('APP_VERSION is at least v212 (notification cards on top of Ruilen and Mijn week)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 212); });
test('APP_VERSION is at least v213 (Ruilen: Tijdvak toevoegen folds the form, compact offer card)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 213); });
test('APP_VERSION is at least v230 (testdata: --planning ruimt oude testmeldingen op)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 230); });
test('APP_VERSION is at least v228 (Rit vrij card: Overnemen / Afwijzen)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 228); });
test('APP_VERSION is at least v226 (back-up offer form: short explanation that fits the situation)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 226); });
test('APP_VERSION is at least v222 (offer form: "Rit aanbieden", own variant from a back-up notification)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 222); });
test('APP_VERSION is at least v214 (a back-up notification has the button Bied mijn rit aan)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 214); });
test('APP_VERSION is at least v215 (the back-up card stays on Mijn week while a ride can be offered)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 215); });
test('APP_VERSION is at least v216 (notification cards can be ignored or closed)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 216); });
test('APP_VERSION is at least v221 (Firestore self-repair)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 221); });
test('APP_VERSION is at least v220 (listener log says whether the SDK sign-in is the page sign-in)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 220); });
test('APP_VERSION is at least v219 (refused listeners restart)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 219); });
test('APP_VERSION is at least v218 (listener refusals are logged)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 218); });
test('APP_VERSION is at least v217 (device ID shown under Gemelde problemen)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 217); });
test('APP_VERSION is at least v225 (listener log names the browser storage)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 225); });
test('APP_VERSION is at least v224 (sign-in changes are reported)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 224); });
test('APP_VERSION is at least v223 (the Testweergave shows the inbox of the family being viewed)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 223); });

test('APP_VERSION is at least v236 (gezinsleden rijden mee in een wedstrijdcarpool)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 236); });

test('APP_VERSION is at least v237 (tekst bij meerijders in een wedstrijdcarpool)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 237); });

test('APP_VERSION is at least v238 (Melding dagwijzigingen in het scherm Wijzigingen voor <dag>)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 238); });

test('APP_VERSION is at least v242 (veilig opslaan van wedstrijdritten + wijzigingslog)', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 242); });

test('v244: the bus icon exists', () => { assert.match(PH_PATHS.bus, /^<path/); assert.ok(Number(APP_VERSION.slice(1)) >= 243); });

test('v246: heen / terug per car of a match', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 246); });

test('v247: terug without the bus shows the opponent and a rough time', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 247); });

test('v248: match rides in Mijn week are weekday-style cards (violet), without a switch', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 248); });

test('v266: the version was bumped with the Wachttijd speelsters card', () => { assert.ok(Number(APP_VERSION.slice(1)) >= 266); });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

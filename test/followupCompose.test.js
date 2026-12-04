import assert from 'node:assert/strict';
import test from 'node:test';
import { upsertLeadMemory } from '../src/leadMemory.js';
import { composeFollowup } from '../src/telegram/followupCompose.js';
import { properties } from './fixtures/properties.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

process.env.QUIET_LOGS = '1';
const ID = 'telegram:7';
const CONFIG = { propertiesTable: 'properties', businessTimeZone: 'Asia/Kolkata', businessHours: 'Mon to Sat, 10am to 7pm IST' };
const NOON = new Date('2026-10-07T06:30:00.000Z'); // Wednesday noon in India
const OLD = '2026-09-16T10:24:05.290Z';

// Every listing is old, unless a test says one is new.
const listings = ({ fresh = [] } = {}) => properties.map((p) => ({ ...p, created_at: fresh.includes(p.property_id) ? '2026-10-06T05:00:00.000Z' : OLD }));

// A lead who was looking at 2 BHK homes in OMR under 70 lakh.
async function setup({ lead = {}, fresh = [], followups = [], availability = [], rows } = {}) {
  const supabase = createFakeSupabase({ properties: rows ?? listings({ fresh }), visit_availability: availability, lead_followups: followups });
  await upsertLeadMemory(supabase, { customerId: ID, displayName: 'Asha', preferredLocations: ['OMR'], propertyCategories: ['residential'], bedrooms: 2, budgetMax: 7000000, ...lead }, { actor: 'system' });
  const row = supabase.tables.customer_leads.find((r) => r.customer_id === ID);
  row.lead_stage = 'interested';
  row.created_at = '2026-10-01T05:00:00.000Z';
  return { supabase, compose: (followup = { id: 50, customer_id: ID, attempt_number: 1 }, now = NOON) => composeFollowup({ supabase, config: CONFIG, followup, now }) };
}
const buttons = (message) => message.replyMarkup.inline_keyboard.flat().map((b) => b.callback_data);

test('a listing added since the last contact that matches what they asked for becomes the follow-up', async () => {
  const s = await setup({ fresh: ['p04'] });
  const message = await s.compose();

  assert.equal(message.angle, 'new_inventory');
  assert.equal(message.propertyId, 'p04');
  const [leadIn, hook, cta, ...rest] = message.text.split('\n\n');
  assert.equal(rest.length, 0, 'three parts');
  assert.match(leadIn, /2 BHK homes in OMR under ₹70 L/, 'their own criteria, in the first sentence');
  assert.match(hook, /High-Rise 2BHK Apartment near Tech Parks/);
  assert.match(hook, /₹62 L/, 'the price comes from the listing');
  assert.match(hook, /under construction/i, 'a listing under construction is labelled');
  assert.match(cta, /\?$/, 'a closed question');
  assert.deepEqual(buttons(message), ['action:visit:p04', 'action:fu_later', 'action:fu_stop']);
});

const sentBefore = (angle, propertyId, content = 'earlier message', hoursAgo = 24) => ({ id: 1, customer_id: ID, status: 'dispatched', executed_at: new Date(NOON.getTime() - hoursAgo * 3600000).toISOString(), angle, property_id: propertyId, content });
const SATURDAY_MORNING = { property_id: 'p04', mode: 'open', rules: [{ days: [6], from: '10:00', to: '13:00' }], note: null };
const PLOT_LEAD = { propertyCategories: ['plot'], preferredLocations: ['Medavakkam'], bedrooms: null, budgetMax: 9000000 };

test('with nothing new, open visit windows for a matching property are the hook, taken from what the owner set', async () => {
  const s = await setup({ availability: [SATURDAY_MORNING] });
  const message = await s.compose();
  assert.equal(message.angle, 'site_visit_prompt');
  assert.equal(message.propertyId, 'p04');
  const hook = message.text.split('\n\n')[1];
  assert.match(hook, /High-Rise 2BHK Apartment near Tech Parks/);
  assert.match(hook, /Sat 10 Oct: 10 am to 1 pm/);
  assert.match(message.text.split('\n\n')[2], /\?$/);
  assert.deepEqual(buttons(message), ['action:visit:p04', 'action:fu_later', 'action:fu_stop']);
});

test('with no visit windows, a RERA ID on the listing is the hook', async () => {
  const s = await setup();
  const message = await s.compose();
  assert.equal(message.angle, 'documents');
  assert.match(message.text.split('\n\n')[1], /RERA ID TN\/01\/Building\/0001\/2026/);
  assert.equal(message.propertyId, 'p04');
});

test('with nothing at all new to share, the fallback names a match we have not mentioned lately, and when the team shows properties', async () => {
  const s = await setup({ lead: PLOT_LEAD });
  const message = await s.compose();
  assert.equal(message.angle, 'price');
  assert.equal(message.propertyId, 'p11');
  const [leadIn, hook, cta] = message.text.split('\n\n');
  assert.match(leadIn, /plots in Medavakkam under ₹90 L/);
  assert.match(hook, /CMDA & RERA Approved Residential Villa Plot, Medavakkam, Chennai: ₹84 L\./);
  assert.match(cta, /\?$/);
  assert.deepEqual(buttons(message), ['action:visit:p11', 'action:fu_later', 'action:fu_stop']);
});

test('once every fact about their properties has been told within 14 days, there is nothing new to say, so nothing is sent', async () => {
  const s = await setup({ lead: PLOT_LEAD, followups: [sentBefore('price', 'p11')] });
  assert.deepEqual(await s.compose({ id: 51, customer_id: ID, attempt_number: 2 }), { skip: 'nothing_new' });
  // after the 14 days the same fact may be told again
  const later = await setup({ lead: PLOT_LEAD, followups: [sentBefore('price', 'p11', 'x', 15 * 24)] });
  assert.equal((await later.compose({ id: 51, customer_id: ID, attempt_number: 2 })).angle, 'price');
});

test('when nothing matches, the fallback still says something true: the visit hours', async () => {
  const s = await setup({ lead: { ...PLOT_LEAD, budgetMax: 100000 } });
  const message = await s.compose();
  assert.equal(message.angle, 'fixed_template');
  assert.doesNotMatch(message.text, /matches this right now/);
  assert.match(message.text, /Mon to Sat, 10am to 7pm IST/);
});

const BROAD = { propertyCategories: ['residential'], preferredLocations: [], bedrooms: null, budgetMax: 100000000 };
const OPEN_RULES = (id) => ({ property_id: id, mode: 'open', rules: [{ days: [6], from: '10:00', to: '13:00' }], note: null });

test('facts rotate across the properties: after one property\'s visit windows comes another property\'s', async () => {
  const s = await setup({ lead: BROAD, followups: [sentBefore('site_visit_prompt', 'p03')], availability: [OPEN_RULES('p03'), OPEN_RULES('p04')] });
  const message = await s.compose({ id: 51, customer_id: ID, attempt_number: 2 });
  assert.notEqual(`${message.propertyId}:${message.angle}`, 'p03:site_visit_prompt', 'not the fact just told');
  assert.notEqual(message.propertyId, 'p03', 'the turn goes to another property');
});

test('a fact told in the last 14 days is never told again, but another fact about the same property is', async () => {
  const s = await setup({ followups: [sentBefore('site_visit_prompt', 'p04')], availability: [OPEN_RULES('p04')] });
  const message = await s.compose({ id: 51, customer_id: ID, attempt_number: 2 });
  assert.equal(message.propertyId, 'p04');
  assert.notEqual(message.angle, 'site_visit_prompt');
  assert.doesNotMatch(message.text, /Sat 10 Oct/);
});

test('the same sequence of facts is never repeated: every message for 10 days says something different', async () => {
  const s = await setup({ lead: BROAD, availability: [OPEN_RULES('p03'), OPEN_RULES('p04')] });
  const told = [];
  for (let day = 0; day < 14; day += 1) { // a fact may come round again once 14 days have passed
    const message = await s.compose({ id: 60 + day, customer_id: ID, attempt_number: day + 1 }, new Date(NOON.getTime() + day * 86400000));
    if (message.skip) break;
    const key = `${message.propertyId}:${message.angle}`;
    assert.ok(!told.includes(key), `${key} repeated at day ${day}: ${told.join(' ')}`);
    told.push(key);
    s.supabase.tables.lead_followups.push(sentBefore(message.angle, message.propertyId, message.text, 0));
    s.supabase.tables.lead_followups.at(-1).executed_at = new Date(NOON.getTime() + day * 86400000).toISOString();
  }
  assert.ok(told.length >= 6, `told ${told.length}`);
});

test('a new listing is still announced even right after another kind of message, and never one already announced', async () => {
  // the last follow-up went out two days ago, before p04 was added
  const s = await setup({ fresh: ['p04'], followups: [sentBefore('site_visit_prompt', 'p03', 'x', 48)] });
  assert.equal((await s.compose()).angle, 'new_inventory');
  const again = await setup({ fresh: ['p04'], followups: [sentBefore('new_inventory', 'p04', 'x', 48)] });
  assert.notEqual((await again.compose()).angle, 'new_inventory');
});

test('only listings added after the last follow-up count as new', async () => {
  // p04 was added on 6 Oct, but a follow-up went out on 7 Oct morning, so it is no longer new
  const s = await setup({ fresh: ['p04'], followups: [{ ...sentBefore('fixed_template', null, 'x', 1), executed_at: '2026-10-07T04:00:00.000Z' }] });
  assert.notEqual((await s.compose()).angle, 'new_inventory');
});

test('a reserved or sold listing is never offered, even with visit windows set', async () => {
  const s = await setup({ lead: { propertyCategories: ['commercial'], preferredLocations: ['T. Nagar'], bedrooms: null, budgetMax: 600000000 }, availability: [OPEN_RULES('p12')] });
  const message = await s.compose();
  assert.equal(message.propertyId, null);
  assert.doesNotMatch(message.text, /Showroom/);
});

test('a listing with no price is shown as Price on Request, never with a number', async () => {
  const s = await setup({ fresh: ['p05'], lead: { propertyCategories: ['residential'], preferredLocations: ['Alwarpet'], bedrooms: null, budgetMax: null } });
  const message = await s.compose();
  assert.equal(message.propertyId, 'p05');
  assert.match(message.text, /Price on Request \(POR\)/);
  assert.doesNotMatch(message.text.split('\n\n')[1], /₹/);
});

test('customer copy rules: three parts, their criteria first, a closed question, no dashes, no empty nudges, whatever the attempt', async () => {
  const scenarios = [
    await setup({ fresh: ['p04'] }),
    await setup({ availability: [OPEN_RULES('p04')] }),
    await setup(),
    await setup({ lead: PLOT_LEAD }),
    await setup({ lead: { ...PLOT_LEAD, budgetMax: 100000 } })
  ];
  for (const s of scenarios) {
    for (let attempt = 1; attempt <= 9; attempt += 1) {
      const message = await s.compose({ id: 50 + attempt, customer_id: ID, attempt_number: attempt });
      const parts = message.text.split('\n\n');
      assert.equal(parts.length, 3, message.text);
      assert.match(parts[0], /BHK|plots/, 'the lead-in restates what they asked for');
      assert.match(parts[2], /\?$/);
      assert.doesNotMatch(message.text, /[—–]/, 'no em or en dashes');
      assert.doesNotMatch(message.text, /just checking in|are you still interested|touching base|any update/i);
      assert.ok(message.replyMarkup.inline_keyboard.flat().length >= 2 && message.replyMarkup.inline_keyboard.flat().length <= 3);
    }
  }
});

test('consecutive follow-ups are worded differently, and wording used in the last messages is avoided', async () => {
  const s = await setup();
  const leadIns = [];
  for (const attempt of [1, 2, 3]) leadIns.push((await s.compose({ id: 50 + attempt, customer_id: ID, attempt_number: attempt })).text.split('\n\n')[0]);
  assert.equal(new Set(leadIns).size, 3);

  // the last message already used the first wording, so a restart at attempt 1 does not repeat it
  const used = (await s.compose()).text;
  const after = await setup({ followups: [sentBefore('documents', null, used)] });
  assert.notEqual((await after.compose()).text.split('\n\n')[0], used.split('\n\n')[0]);
});

test('a lead with no stated criteria is anchored on what they shortlisted', async () => {
  const s = await setup({ lead: { propertyCategories: [], preferredLocations: [], bedrooms: null, budgetMax: null } });
  const row = s.supabase.tables.customer_leads.find((r) => r.customer_id === ID);
  row.shortlisted_property_ids = ['p04'];
  row.property_categories = []; row.preferred_locations = []; row.bedrooms = null; row.budget_max = null;
  const message = await s.compose();
  assert.match(message.text.split('\n\n')[0], /High-Rise 2BHK Apartment near Tech Parks, which you shortlisted/);
});

test('a customer who no longer exists gets nothing', async () => {
  const s = await setup();
  s.supabase.tables.customer_leads.length = 0;
  assert.equal(await s.compose(), null);
});

test('a property with photos is followed up with its pictures, one a day, and a photo is not sent twice', async () => {
  const s = await setup({ availability: [] });
  s.supabase.tables.property_photos = [
    { id: 71, property_id: 'p04', path: 'p04/a.jpg', position: 0 },
    { id: 72, property_id: 'p04', path: 'p04/b.jpg', position: 1 }
  ];
  const first = await s.compose();
  assert.equal(first.angle, 'photo_71');
  assert.match(first.photo, /p04\/a\.jpg$/);
  assert.match(first.text.split('\n\n')[1], /High-Rise 2BHK Apartment near Tech Parks/);
  assert.deepEqual(buttons(first), ['action:visit:p04', 'action:gal:p04', 'action:fu_later', 'action:fu_stop'], 'a View gallery button when there is more to see');
  // two pictures, then a text fact
  s.supabase.tables.lead_followups.push(sentBefore(first.angle, first.propertyId, first.text, 24));
  const second = await s.compose({ id: 51, customer_id: ID, attempt_number: 2 });
  assert.equal(second.angle, 'photo_72', 'the next picture, not the same one');
  assert.match(second.photo, /p04\/b\.jpg$/);
  s.supabase.tables.lead_followups.push(sentBefore(second.angle, second.propertyId, second.text, 12));
  const third = await s.compose({ id: 52, customer_id: ID, attempt_number: 3 });
  assert.equal(third.photo, null, 'the third is a text fact');
  assert.ok(!third.angle.startsWith('photo_'));
});

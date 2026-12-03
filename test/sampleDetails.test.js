import assert from 'node:assert/strict';
import test from 'node:test';
import { AREA_NOTES, DETAILS, planAreaNotes, planMerge, planMove, planOverlay, planOverlayRemove, planRemove } from '../scripts/sample-data/details.js';
import { locateProperty } from '../src/microMarkets.js';
import { TOPICS } from '../src/telegram/facts.js';
import { properties } from './fixtures/properties.js';

const rowsFrom = (items = properties) => items.map((p, i) => ({ property_id: `id-${i}`, title: p.title, location: p.location, metadata: { ...p.metadata } }));

test('sample details are added to listings, never overwriting what is already there, and flagged as sample', () => {
  const rows = rowsFrom();
  const compact = rows.find((r) => r.title === 'Compact 1BHK Starter Flat');
  compact.metadata.balcony = 'Seller says: large balcony';
  const plan = planMerge(rows);

  const change = plan.find((c) => c.property_id === compact.property_id);
  assert.equal(change.metadata.balcony, 'Seller says: large balcony', 'an existing field is kept');
  assert.equal(change.metadata.bedrooms, 1, 'the original fields are all still there');
  assert.ok(change.metadata.living_room_size, 'a new field is added');
  assert.equal(change.metadata.details_source, 'sample');
  assert.ok(!change.added.includes('balcony'));
});

test('running it a second time changes nothing', () => {
  const rows = rowsFrom();
  for (const change of planMerge(rows)) rows.find((r) => r.property_id === change.property_id).metadata = change.metadata;
  assert.deepEqual(planMerge(rows), []);
});

test('a listing with no sample details, and one that does not exist, are left alone', () => {
  const rows = rowsFrom().filter((r) => !/Penthouse/.test(r.title));
  const touched = new Set(planMerge(rows).map((c) => c.property_id));
  assert.ok(![...touched].some((id) => /Penthouse/.test(rows.find((r) => r.property_id === id)?.title ?? '')));
  assert.ok(planMerge([{ property_id: 'x', title: 'A listing we know nothing about', metadata: {} }]).length === 0);
});

test('removing takes back only what was added, and keeps what the seller gave', () => {
  const rows = rowsFrom();
  const original = structuredClone(rows.map((r) => r.metadata));
  for (const change of planMerge(rows)) rows.find((r) => r.property_id === change.property_id).metadata = change.metadata;
  // the seller later gives their own value for one of the sample fields
  const villa = rows.find((r) => r.title === 'Sea-Facing 5BHK Independent Villa');
  villa.metadata.living_room_size = 'seller: 40 x 25 ft';

  for (const change of planRemove(rows)) rows.find((r) => r.property_id === change.property_id).metadata = change.metadata;
  rows.forEach((r, i) => {
    const expected = r.title === 'Sea-Facing 5BHK Independent Villa' ? { ...original[i], living_room_size: 'seller: 40 x 25 ft' } : original[i];
    assert.deepEqual(r.metadata, expected, r.title);
  });
});

test('every detail added is one the assistant can answer from, so nothing is stored that no question reaches', () => {
  const answerable = new Set(TOPICS.flatMap((t) => t.fields ?? []));
  const orphans = [];
  for (const [title, fields] of Object.entries(DETAILS)) for (const key of Object.keys(fields)) if (!answerable.has(key)) orphans.push(`${title}: ${key}`);
  assert.deepEqual(orphans, []);
});

test('every title matches a real listing, and customer-facing text has no em or en dashes', () => {
  const titles = new Set(properties.map((p) => p.title));
  for (const title of Object.keys(DETAILS)) assert.ok(titles.has(title), `unknown listing: ${title}`);
  const strings = [...Object.values(DETAILS).flatMap((f) => Object.values(f).filter((v) => typeof v === 'string')), ...AREA_NOTES.map((a) => a.answer)];
  for (const text of strings) assert.doesNotMatch(text, /[—–]/, text);
});

test('some details are deliberately missing, so the missing-detail flow has something to show', () => {
  const live = properties.filter((p) => ['available', 'under_construction'].includes(p.status));
  const lacking = (key) => live.filter((p) => !(key in p.metadata) && !(key in (DETAILS[p.title] ?? {}))).length;
  assert.ok(lacking('pets_allowed') >= 8, 'pets');
  assert.ok(lacking('garden') >= 8, 'garden');
  assert.ok(lacking('kitchen_size') >= 3, 'kitchen size');
  // and the 2BHK people look at most has no garden or pet detail, so the gap flow can be tried on it
  assert.ok(!('garden' in DETAILS['High-Rise 2BHK Apartment near Tech Parks']));
  assert.ok(!('pets_allowed' in DETAILS['High-Rise 2BHK Apartment near Tech Parks']));
});

test('locality notes cover the areas the listings are in, each in a known locality, and are saved once', () => {
  const localities = new Set(properties.filter((p) => ['available', 'under_construction'].includes(p.status)).map((p) => locateProperty(p.location).locality?.name));
  const covered = new Set(AREA_NOTES.map((a) => a.area));
  for (const name of localities) assert.ok(covered.has(name), `no note for ${name}`);
  for (const note of AREA_NOTES) assert.equal(locateProperty(note.area).locality?.name, note.area, `${note.area} is not a known locality name`);

  const plan = planAreaNotes([]);
  assert.equal(plan.length, AREA_NOTES.length * 2, 'one entry for "what is nearby" and one for "what is the area like", per area');
  assert.ok(plan.every((e) => e.scope === 'area' && e.created_by === 'sample-data' && e.active === true));
  assert.deepEqual(planAreaNotes(plan), [], 'a second run adds nothing');
});

// ---- sample details kept in the details table, not in the listing ----------------------------------------------------

const overlayOf = (plan) => new Map(plan.map((c) => [c.property_id, { details: c.details, sample_fields: c.sample_fields }]));
const apply = (overlays, plan) => { for (const c of plan) overlays.set(c.property_id, { details: c.details, sample_fields: c.sample_fields }); return overlays; };

test('sample details go into the details table, leaving the listing as it was, and are recorded as sample', () => {
  const rows = rowsFrom();
  const plan = planOverlay(rows, new Map());
  assert.ok(plan.length >= 15);
  const high = plan.find((c) => c.title === 'High-Rise 2BHK Apartment near Tech Parks');
  assert.ok(high.details.living_room_size);
  assert.deepEqual([...high.sample_fields].sort(), Object.keys(high.details).sort(), 'every field added is recorded as sample');
  assert.deepEqual(rows.map((r) => r.metadata), rowsFrom().map((r) => r.metadata), 'no listing was changed');
});

test('a field the listing already has, or staff already set, is not added again; running twice changes nothing', () => {
  const rows = rowsFrom();
  const compact = rows.find((r) => r.title === 'Compact 1BHK Starter Flat');
  compact.metadata.balcony = 'Seller: large balcony';
  const overlays = new Map([[compact.property_id, { details: { kitchen_size: 'Staff: 9 x 8 ft' }, sample_fields: [] }]]);
  const change = planOverlay(rows, overlays).find((c) => c.property_id === compact.property_id);
  assert.ok(!('balcony' in change.details), 'the listing already says it');
  assert.equal(change.details.kitchen_size, 'Staff: 9 x 8 ft', 'staff value kept');
  assert.ok(!change.sample_fields.includes('kitchen_size'));

  const done = apply(new Map(), planOverlay(rowsFrom(), new Map()));
  assert.deepEqual(planOverlay(rowsFrom(), done), []);
});

test('taking sample details back removes only sample fields that are unchanged, and the row if nothing is left', () => {
  const rows = rowsFrom();
  const overlays = apply(new Map(), planOverlay(rows, new Map()));
  const villa = rows.find((r) => r.title === 'Sea-Facing 5BHK Independent Villa');
  // staff change one sample value, and add a detail of their own
  const entry = overlays.get(villa.property_id);
  entry.details.garden = 'Staff: formal gardens';
  entry.sample_fields = entry.sample_fields.filter((k) => k !== 'garden');
  entry.details.gym = 'Staff: private gym';

  const plan = planOverlayRemove(rows, overlays);
  const villaPlan = plan.find((c) => c.property_id === villa.property_id);
  assert.deepEqual(villaPlan.details, { garden: 'Staff: formal gardens', gym: 'Staff: private gym' });
  const other = plan.find((c) => c.title === 'Compact 1BHK Starter Flat');
  assert.deepEqual(other.details, {}, 'nothing of staff is left, so the row goes');
});

test('sample details that were written into the listing are moved to the details table, and the listing is put back as it was', () => {
  const rows = rowsFrom();
  const original = rows.map((r) => structuredClone(r.metadata));
  for (const change of planMerge(rows)) rows.find((r) => r.property_id === change.property_id).metadata = change.metadata;

  const plan = planMove(rows, new Map());
  assert.ok(plan.length >= 15);
  const high = plan.find((c) => c.title === 'High-Rise 2BHK Apartment near Tech Parks');
  assert.ok(high.details.living_room_size);
  const index = rows.findIndex((r) => r.title === 'High-Rise 2BHK Apartment near Tech Parks');
  assert.deepEqual(high.metadata, original[index], 'the listing is exactly as it was before the sample');
  assert.deepEqual([...high.sample_fields].sort(), Object.keys(high.details).sort());
  for (const c of plan) rows.find((r) => r.property_id === c.property_id).metadata = c.metadata;
  assert.deepEqual(planMove(rows, new Map()), [], 'nothing left to move');
});

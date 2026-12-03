import assert from 'node:assert/strict';
import test from 'node:test';
import { FIELD_GROUPS, FIELDS, validateDetails, validateHidden } from '../src/propertyFields.js';
import { getDetails, listAllDetails, mergeDetails, saveDetails, withDetails } from '../src/propertyDetails.js';
import { getProperty, searchProperties } from '../src/propertySearch.js';
import { TOPICS } from '../src/telegram/facts.js';
import { properties } from './fixtures/properties.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

process.env.QUIET_LOGS = '1';

// ---- the list of fields staff can set ----------------------------------------------------------

test('every field staff can set is one the assistant can answer from, and the list has no duplicates', () => {
  const answerable = new Set(TOPICS.flatMap((t) => t.fields ?? []));
  assert.deepEqual(FIELDS.filter((f) => !answerable.has(f.key)).map((f) => f.key), [], 'a field no question reads would be stored for nothing');
  assert.equal(new Set(FIELDS.map((f) => f.key)).size, FIELDS.length);
  assert.ok(FIELD_GROUPS.every((g) => g.label && g.fields.length));
  assert.ok(FIELDS.every((f) => ['text', 'yesno', 'number'].includes(f.type) && f.label));
});

test('what staff type is checked: known fields only, the right kind of value, a sensible length', () => {
  const ok = validateDetails({ living_room_size: '  16 x 12 ft ', cctv: true, terrace_sqft: '600', garden: 'Yes, lawn' });
  assert.deepEqual(ok.value, { living_room_size: '16 x 12 ft', cctv: true, terrace_sqft: 600, garden: 'Yes, lawn' });

  assert.match(validateDetails({ nonsense: 'x' }).error, /nonsense/);
  assert.match(validateDetails({ cctv: 'maybe' }).error, /CCTV/);
  assert.match(validateDetails({ terrace_sqft: -5 }).error, /Terrace/);
  assert.match(validateDetails({ terrace_sqft: 'big' }).error, /Terrace/);
  assert.match(validateDetails({ garden: 'x'.repeat(201) }).error, /Garden/);
  assert.match(validateDetails(null).error, /details/i);
  assert.match(validateDetails([]).error, /details/i);
});

test('clearing a field is allowed, and em or en dashes typed by staff become plain hyphens', () => {
  const cleared = validateDetails({ garden: null, balcony: '' });
  assert.deepEqual(cleared.value, { garden: null, balcony: null });
  assert.equal(validateDetails({ garden: 'Yes — lawn and trees' }).value.garden, 'Yes - lawn and trees');
});

// ---- the table -------------------------------------------------------------------------------------

test('details are saved per listing, merged into what is already there, and a cleared field is removed', async () => {
  const db = createFakeSupabase();
  await saveDetails(db, 'p04', { garden: 'Yes, podium garden', pets_allowed: true }, 'admin@x.com');
  assert.deepEqual((await getDetails(db, 'p04')).details, { garden: 'Yes, podium garden', pets_allowed: true });
  assert.equal((await getDetails(db, 'p04')).updatedBy, 'admin@x.com');

  await saveDetails(db, 'p04', { pets_allowed: null, balcony: 'Two balconies' }, 'admin@x.com');
  assert.deepEqual((await getDetails(db, 'p04')).details, { garden: 'Yes, podium garden', balcony: 'Two balconies' });
  assert.equal(db.tables.property_details.length, 1, 'one row per listing');

  await saveDetails(db, 'p04', { garden: null, balcony: null }, 'admin@x.com');
  assert.equal(db.tables.property_details.length, 0, 'nothing left, so no row');
  assert.equal(await getDetails(db, 'p04'), null);
});

test('without the table (before sql/010 is run) nothing breaks: there are simply no staff details', async () => {
  const broken = { then: (resolve) => resolve({ data: null, error: { code: '42P01', message: 'relation "property_details" does not exist' } }) };
  for (const m of ['select', 'upsert', 'delete', 'eq', 'in', 'limit', 'maybeSingle', 'order']) broken[m] = () => broken;
  const db = { from: (name) => (name === 'property_details' ? broken : createFakeSupabase().from(name)) };
  assert.equal(await getDetails(db, 'p04'), null);
  assert.equal((await listAllDetails(db)).size, 0);
  const rows = [{ property_id: 'p04', metadata: { bedrooms: 2 } }];
  assert.deepEqual(await withDetails(db, rows), rows);
});

test('staff details win over what the listing says, and the listing itself is not changed', async () => {
  const db = createFakeSupabase();
  await saveDetails(db, 'p04', { balcony: 'Staff: two balconies', garden: 'No' }, 'a@x.com');
  const row = { property_id: 'p04', metadata: { bedrooms: 2, balcony: 'Seller: one balcony' } };
  const [merged] = await withDetails(db, [row]);
  assert.deepEqual(merged.metadata, { bedrooms: 2, balcony: 'Staff: two balconies', garden: 'No' });
  assert.deepEqual(row.metadata, { bedrooms: 2, balcony: 'Seller: one balcony' }, 'the original row is untouched');
  assert.deepEqual(mergeDetails(row, null), row);
});

test('a listing read for the assistant carries its staff details, in search results and when opened', async () => {
  const db = createFakeSupabase({ properties });
  await saveDetails(db, 'p04', { car_parks: 2, garden: 'Yes, podium garden' }, 'a@x.com');

  const opened = await getProperty(db, 'p04');
  assert.equal(opened.row.metadata.garden, 'Yes, podium garden');
  assert.equal(opened.row.metadata.rera_id, 'TN/01/Building/0001/2026', 'what the listing had is still there');

  const found = await searchProperties(db, { location: 'Navalur', category: 'residential', limit: 5, offset: 0 });
  const view = [...found.results, ...found.recommendations].find((v) => v.id === 'p04');
  assert.ok(view.highlights.some((h) => h.label === 'Car parks' && h.value === '2'), 'it shows on the card too');
});

// ---- hiding what the listing says --------------------------------------------------------------------

test('a field can be hidden: the listing says it, but the assistant treats it as missing', async () => {
  const db = createFakeSupabase();
  await saveDetails(db, 'p04', { garden: 'Staff: podium garden' }, 'a@x.com', { hidden: ['balcony'] });
  assert.deepEqual((await getDetails(db, 'p04')).hidden, ['balcony']);

  const row = { property_id: 'p04', metadata: { bedrooms: 2, balcony: 'Seller: wrongly extracted balcony', cctv: true } };
  const [merged] = await withDetails(db, [row]);
  assert.deepEqual(merged.metadata, { bedrooms: 2, cctv: true, garden: 'Staff: podium garden' }, 'balcony is gone, the rest is intact');
  assert.equal(row.metadata.balcony, 'Seller: wrongly extracted balcony', 'the listing itself is not changed');
});

test('hiding and giving a value are opposites: setting a value shows the field again, and hiding removes the staff value', async () => {
  const db = createFakeSupabase();
  await saveDetails(db, 'p04', { garden: 'Staff: lawn' }, 'a@x.com');
  await saveDetails(db, 'p04', {}, 'a@x.com', { hidden: ['garden'] });
  assert.deepEqual(await getDetails(db, 'p04').then((r) => [r.details, r.hidden]), [{}, ['garden']], 'hiding removed the staff value');

  await saveDetails(db, 'p04', { garden: 'Staff: lawn again' }, 'a@x.com');
  assert.deepEqual(await getDetails(db, 'p04').then((r) => [r.details, r.hidden]), [{ garden: 'Staff: lawn again' }, []], 'a value un-hides it');
});

test('the row stays while anything is hidden, and goes when there is nothing left at all', async () => {
  const db = createFakeSupabase();
  await saveDetails(db, 'p04', {}, 'a@x.com', { hidden: ['balcony'] });
  assert.equal(db.tables.property_details.length, 1, 'only a hidden field: the row is kept');
  await saveDetails(db, 'p04', {}, 'a@x.com', { hidden: [] });
  assert.equal(db.tables.property_details.length, 0);
});

test('a hidden list is checked: known fields only', () => {
  assert.deepEqual(validateHidden(['balcony', 'garden', 'balcony']).value, ['balcony', 'garden']);
  assert.deepEqual(validateHidden([]).value, []);
  assert.match(validateHidden(['nonsense']).error, /nonsense/);
  assert.match(validateHidden('balcony').error, /list/i);
});

test('a listing read for the assistant leaves out a hidden field', async () => {
  const db = createFakeSupabase({ properties });
  await saveDetails(db, 'p16', {}, 'a@x.com', { hidden: ['balcony'] });
  const opened = await getProperty(db, 'p16');
  assert.equal('balcony' in opened.row.metadata, false);
  assert.equal(opened.row.metadata.living_room_size, '11 x 10 ft');
});

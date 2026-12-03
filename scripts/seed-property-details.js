// Sample listing details (room sizes, garden, utilities, security, pets, ...) and a note about what is nearby each area.
// See scripts/sample-data/details.js. Nothing is written unless you say --apply. Needs sql/010_property_details.sql run first.
//
//   node scripts/seed-property-details.js                      add the sample to the details table (dry run)
//   node scripts/seed-property-details.js --move               move sample details that were written into the listings' metadata
//                                                              to the details table, and put the listings back as they were (dry run)
//   node scripts/seed-property-details.js --remove             take the sample back out (dry run)
//   ... add --apply to any of them to write it, after saving a backup in backups/
//
// The sample goes in the details table, not in `properties`, so re-running whatever fills `properties` cannot erase it.
// A field a listing already has, or that staff set on the board, is never replaced. The details are invented for demos: have the
// owner check them (and the area notes, in the board's Knowledge tab) before real customers see them.
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { AREA_NOTES, DETAILS, planAreaNotes, planMove, planOverlay, planOverlayRemove, planRemove } from './sample-data/details.js';

const flags = process.argv.slice(2);
const move = flags.includes('--move');
const remove = flags.includes('--remove');
const apply = flags.includes('--apply');
const fail = (message) => { console.error(message); process.exit(1); };

if (move && remove) fail('Use --move or --remove, not both.');
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) fail('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.');
const table = process.env.PROPERTIES_TABLE || 'properties';
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: rows, error } = await supabase.from(table).select('property_id,title,metadata');
if (error) fail(`Could not read the listings: ${error.message}`);
const { data: entries, error: entriesError } = await supabase.from('knowledge_entries').select('*');
if (entriesError) fail(`Could not read the knowledge entries (has sql/004_knowledge.sql been run?): ${entriesError.message}`);
const { data: stored, error: storedError } = await supabase.from('property_details').select('*');
if (storedError) fail(`The property_details table is not usable (${storedError.message}). Run sql/010_property_details.sql in the Supabase SQL editor, then try again.`);
const overlays = new Map(stored.map((r) => [r.property_id, { details: r.details ?? {}, sample_fields: r.sample_fields ?? [] }]));

// What to do, as three lists: details-table rows to write, listings to change, area notes to add or remove.
let detailPlan = [];
let listingPlan = [];
let notePlan = [];
if (move) {
  detailPlan = planMove(rows, overlays);
  listingPlan = detailPlan;
} else if (remove) {
  detailPlan = planOverlayRemove(rows, overlays);
  listingPlan = planRemove(rows); // older sample data written into the listings themselves
  notePlan = entries.filter((e) => e.created_by === 'sample-data');
} else {
  detailPlan = planOverlay(rows, overlays);
  notePlan = planAreaNotes(entries);
}

const verb = move ? 'Moving' : remove ? 'Taking back' : 'Adding';
console.log(`${verb} sample details for ${detailPlan.length} listing(s) in the details table:`);
for (const c of detailPlan) console.log(`  ${c.title}: ${(c.added ?? c.moved ?? c.removed).length} field(s)  ${(c.added ?? c.moved ?? c.removed).join(', ')}`);
if (!move && listingPlan.length) {
  console.log(`And taking back sample details written into the listings themselves, on ${listingPlan.length} listing(s):`);
  for (const c of listingPlan) console.log(`  ${c.title}: ${c.removed.join(', ')}`);
}
if (move) console.log(`The listings in "${table}" will be put back as they were before the sample (${listingPlan.length} changed).`);
if (!move) console.log(`${remove ? 'Removing' : 'Adding'} ${notePlan.length} area note(s)${remove ? '' : ` (${AREA_NOTES.length} areas, two questions each)`}`);
const known = new Set(rows.map((r) => r.title));
const missing = Object.keys(DETAILS).filter((t) => !known.has(t));
if (missing.length) console.log(`Not in the database, skipped: ${missing.join('; ')}`);

if (!detailPlan.length && !listingPlan.length && !notePlan.length) { console.log('Nothing to do.'); process.exit(0); }
if (!apply) { console.log('\nDry run: nothing was written. Add --apply to write it.'); process.exit(0); }

// A copy of what is about to change, so it can be put back by hand if needed.
mkdirSync('backups', { recursive: true });
const file = `backups/sample-details-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
const touched = new Set([...detailPlan, ...listingPlan].map((c) => c.property_id));
writeFileSync(file, JSON.stringify({
  at: new Date().toISOString(), mode: move ? 'move' : remove ? 'remove' : 'add',
  listings: rows.filter((r) => touched.has(r.property_id)),
  property_details: stored.filter((r) => touched.has(r.property_id)),
  knowledge_entries: remove ? notePlan : []
}, null, 2));
console.log(`\nBackup written to ${file}`);

// The details table first, then the listings, so there is never a moment when a detail exists nowhere.
for (const c of detailPlan) {
  const hidesFields = (stored.find((r) => r.property_id === c.property_id)?.hidden_fields ?? []).length > 0;
  const query = Object.keys(c.details).length || hidesFields
    ? supabase.from('property_details').upsert({ property_id: c.property_id, details: c.details, sample_fields: c.sample_fields, updated_by: 'sample-data', updated_at: new Date().toISOString() }, { onConflict: 'property_id' })
    : supabase.from('property_details').delete().eq('property_id', c.property_id);
  const { error: writeError } = await query;
  if (writeError) fail(`Could not write the details for ${c.title}: ${writeError.message}`);
}
for (const c of listingPlan) {
  const { error: updateError } = await supabase.from(table).update({ metadata: c.metadata }).eq('property_id', c.property_id);
  if (updateError) fail(`Could not update ${c.title}: ${updateError.message}`);
}
if (remove) {
  const { error: deleteError } = await supabase.from('knowledge_entries').delete().eq('created_by', 'sample-data');
  if (deleteError) fail(`Could not remove the area notes: ${deleteError.message}`);
} else if (notePlan.length) {
  const { error: insertError } = await supabase.from('knowledge_entries').insert(notePlan);
  if (insertError) fail(`Could not add the area notes: ${insertError.message}`);
}
console.log(`Done: ${detailPlan.length} listing(s) in the details table, ${listingPlan.length} listing(s) changed in "${table}", ${notePlan.length} area note(s) ${remove ? 'removed' : 'added'}.`);

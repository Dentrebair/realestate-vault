// Details staff add to a listing (room sizes, garden, pets, ...), kept in their own table so that whatever fills the
// `properties` table can be re-run without erasing them. They are laid over the listing's own metadata when it is read:
// where both give a value, staff win. See sql/010_property_details.sql and src/propertyFields.js.
//
// Before sql/010 is run, or if the table cannot be read, there are simply no staff details and everything works as before.

const tableMissing = (error) => ['42P01', 'PGRST205'].includes(error?.code) || /does not exist|schema cache/i.test(error?.message ?? '');

function check(error, what) {
  if (!error) return;
  if (tableMissing(error)) return;
  throw Object.assign(new Error(`${what}: ${error.message}`), { statusCode: 502 });
}

export async function getDetails(supabase, propertyId) {
  const { data, error } = await supabase.from('property_details').select('*').eq('property_id', propertyId).maybeSingle();
  check(error, 'read details');
  if (error || !data) return null;
  return { details: data.details ?? {}, hidden: data.hidden_fields ?? [], sampleFields: data.sample_fields ?? [], updatedBy: data.updated_by ?? null, updatedAt: data.updated_at ?? null };
}

// Every listing's staff details at once, as { details, hidden } by listing id. The table is small (one row per listing),
// and a filter on thousands of ids would not fit in a request.
export async function listAllDetails(supabase) {
  const { data, error } = await supabase.from('property_details').select('property_id,details,hidden_fields').limit(5000);
  check(error, 'list details');
  return new Map(error || !data ? [] : data.map((r) => [r.property_id, { details: r.details ?? {}, hidden: r.hidden_fields ?? [] }]));
}

// `changes` sets fields, and a null value clears one; whatever is not mentioned stays. `hidden`, when given, is the full list of
// fields to treat as missing even though the listing gives them; when left out, hiding stays as it was.
// Giving a field a value shows it again, and hiding a field removes any value staff gave it. A field staff set is theirs from then
// on, so it is no longer counted as sample data. Nothing left, no row.
export async function saveDetails(supabase, propertyId, changes, by = null, { hidden } = {}) {
  const existing = await getDetails(supabase, propertyId);
  const details = { ...(existing?.details ?? {}) };
  const hiding = new Set(hidden ?? existing?.hidden ?? []);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === undefined) delete details[key];
    else { details[key] = value; hiding.delete(key); }
  }
  for (const key of hiding) delete details[key];
  const sampleFields = (existing?.sampleFields ?? []).filter((key) => !(key in changes) && key in details);

  if (!Object.keys(details).length && !hiding.size) {
    const { error } = await supabase.from('property_details').delete().eq('property_id', propertyId);
    check(error, 'clear details');
    return { details: {}, hidden: [] };
  }
  const { error } = await supabase.from('property_details').upsert(
    { property_id: propertyId, details, hidden_fields: [...hiding], sample_fields: sampleFields, updated_by: by, updated_at: new Date().toISOString() },
    { onConflict: 'property_id' }
  );
  if (error) throw Object.assign(new Error(`save details: ${error.message}`), { statusCode: 502 });
  return { details, hidden: [...hiding] };
}

// The listing with its staff details laid over its metadata, and hidden fields taken out. The listing passed in is not changed.
export function mergeDetails(row, details, hidden = []) {
  if (!row || (!Object.keys(details ?? {}).length && !hidden.length)) return row;
  const metadata = { ...(row.metadata ?? {}), ...(details ?? {}) };
  for (const key of hidden) delete metadata[key];
  return { ...row, metadata };
}

export async function withDetails(supabase, rows) {
  if (!rows.length) return rows;
  const all = await listAllDetails(supabase);
  if (!all.size) return rows;
  return rows.map((row) => {
    const staff = all.get(row.property_id);
    return staff ? mergeDetails(row, staff.details, staff.hidden) : row;
  });
}

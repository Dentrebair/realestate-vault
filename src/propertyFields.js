// The details staff can set on a listing from the board, and the only ones the assistant can answer from.
//
// This list is the agreement between whatever fills a listing's details (the board editor, an ingestion step) and the bot:
// the bot reads exactly these names. A detail stored under any other name is never found, so it would look missing.
// Each key is also read by a question topic in src/telegram/facts.js (a test checks that none is stored for nothing).
// Anything left blank is "missing", and asking about it starts the missing-detail flow (the question is saved for an owner).

const text = (key, label, hint) => ({ key, label, type: 'text', hint });
const yesno = (key, label) => ({ key, label, type: 'yesno' });
const number = (key, label, unit, hint) => ({ key, label, type: 'number', unit, hint });

export const FIELD_GROUPS = [
  {
    key: 'rooms', label: 'Room sizes',
    fields: [
      text('living_room_size', 'Living room', 'for example 16 x 12 ft'),
      text('dining_area_size', 'Dining area', 'for example 12 x 10 ft'),
      text('kitchen_size', 'Kitchen', 'for example 10 x 8 ft'),
      text('master_bedroom_size', 'Master bedroom', 'for example 14 x 12 ft'),
      text('bedroom_2_size', 'Second bedroom'),
      text('bedroom_3_size', 'Third bedroom'),
      text('bedroom_4_size', 'Fourth bedroom')
    ]
  },
  {
    key: 'outdoor', label: 'Garden, terrace and balcony',
    fields: [
      text('garden', 'Garden', 'for example: Yes, landscaped lawn, or: No'),
      number('terrace_sqft', 'Terrace', 'sq ft'),
      text('balcony', 'Balcony', 'for example: Two balconies')
    ]
  },
  {
    key: 'utilities', label: 'Water, power and drainage',
    fields: [
      text('water_supply', 'Water supply', 'for example: Corporation water and a borewell'),
      text('power_supply', 'Power supply'),
      text('sewage', 'Drainage'),
      text('gas_connection', 'Gas connection')
    ]
  },
  {
    key: 'security', label: 'Security',
    fields: [
      yesno('gated_community', 'Gated community'),
      text('security_staff', 'Security staff', 'for example: 24 hour security'),
      yesno('cctv', 'CCTV'),
      yesno('intercom', 'Intercom')
    ]
  },
  { key: 'rules', label: 'Rules', fields: [yesno('pets_allowed', 'Pets allowed')] },
  {
    key: 'amenities', label: 'Amenities',
    fields: [
      text('clubhouse', 'Clubhouse'),
      text('gym', 'Gym'),
      text('play_area', 'Play area'),
      text('power_backup', 'Power backup'),
      text('layout_amenities', 'Layout amenities', 'for example: Park and street lights')
    ]
  },
  {
    key: 'other', label: 'Other',
    fields: [
      number('car_parks', 'Car parks', null),
      text('flooring', 'Flooring'),
      text('furnishing', 'Furnishing'),
      number('age_years', 'Age of the building', 'years'),
      number('maintenance_per_sqft', 'Maintenance', 'per sq ft')
    ]
  }
];

export const FIELDS = FIELD_GROUPS.flatMap((g) => g.fields);
const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));
const MAX_TEXT = 200;
const MAX_NUMBER = 10_000_000;

// A cleaned set of details, or an error that names the field. A null or blank value means "clear this field".
export function validateDetails(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Send the details as an object of field names and values.' };
  const value = {};
  for (const [key, raw] of Object.entries(input)) {
    const field = BY_KEY.get(key);
    if (!field) return { error: `"${key}" is not a detail the assistant can use.` };
    if (raw === null || raw === undefined || (typeof raw === 'string' && !raw.trim())) { value[key] = null; continue; }

    if (field.type === 'yesno') {
      if (typeof raw !== 'boolean') return { error: `${field.label} must be Yes or No.` };
      value[key] = raw;
    } else if (field.type === 'number') {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n) || n < 0 || n > MAX_NUMBER) return { error: `${field.label} must be a number, 0 or more.` };
      value[key] = n;
    } else {
      if (typeof raw !== 'string') return { error: `${field.label} must be text.` };
      // Em and en dashes never appear in what customers read.
      const clean = raw.trim().replace(/[—–]/g, '-');
      if (clean.length > MAX_TEXT) return { error: `${field.label} must be ${MAX_TEXT} characters or fewer.` };
      value[key] = clean;
    }
  }
  return { value };
}

// The fields staff have marked "treat as missing": a list of known field names.
export function validateHidden(input) {
  if (!Array.isArray(input)) return { error: 'Send the hidden fields as a list of field names.' };
  for (const key of input) if (typeof key !== 'string' || !BY_KEY.has(key)) return { error: `"${key}" is not a detail the assistant can use.` };
  return { value: [...new Set(input)] };
}

export const labelOf = (key) => BY_KEY.get(key)?.label ?? key;

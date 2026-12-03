-- Details staff add to a listing from the lead board's Listings tab: room sizes, garden, pets, water, security and so on.
-- Run once in the Supabase SQL editor.
--
-- One row per listing, with the details as JSON, laid over the listing's own `metadata` when the assistant reads it (staff win).
-- They live here, not in `properties`, so whatever fills that table can be re-run without erasing them. Which fields exist is
-- listed in src/propertyFields.js. No foreign key: `properties` is not ours to alter, and a detail for a removed listing is harmless.
create table if not exists property_details (
  property_id text primary key,
  details jsonb not null default '{}'::jsonb,
  hidden_fields text[] not null default '{}',   -- fields to treat as missing even though the listing gives them (the listing's value was wrong or unknown)
  sample_fields text[] not null default '{}',   -- fields that came from the demo sample data, so it can be taken back; a field staff set is removed from here
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table property_details enable row level security;

-- If you ran an earlier copy of this file, this adds the column it was missing.
alter table property_details add column if not exists hidden_fields text[] not null default '{}';

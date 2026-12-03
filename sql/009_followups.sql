-- Follow-ups: scheduled, context-aware messages to leads who have gone quiet. Run once in the Supabase SQL editor.
--
-- One row per scheduled attempt. The worker claims a row by changing its status from 'pending' to 'claimed' in a single
-- update, so two copies of the bot can never send the same one. Every attempt, its text and why it was cancelled or
-- suppressed stay on the row for audit. Rows belong to the customer and are deleted with them (/forget, retention).

create table if not exists lead_followups (
  id bigint generated always as identity primary key,
  customer_id text not null references customer_leads(customer_id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'claimed', 'dispatched', 'cancelled_by_interaction', 'suppressed', 'failed')),
  scheduled_for timestamptz not null,
  executed_at timestamptz,
  attempt_number integer not null default 1,
  stage_at_schedule text,     -- the lead's stage when this was scheduled; if it has moved by send time, the follow-up is cancelled
  angle text check (angle in ('new_inventory', 'site_visit_prompt', 'documents', 'fixed_template')),
  property_id text,
  content text,               -- the exact text sent, kept for audit
  reason text,                -- why it was cancelled, suppressed or failed, in a few words
  requested_by_customer boolean not null default false,  -- the customer asked for this time (a same-day callback)
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lead_followups_due_idx on lead_followups (status, scheduled_for);
create index if not exists lead_followups_customer_idx on lead_followups (customer_id, created_at desc);

alter table lead_followups enable row level security;

-- Follow-up state on the lead. The lead stage is untouched: a nudge never moves a stage.
alter table customer_leads add column if not exists followup_state text not null default 'active'
  check (followup_state in ('active', 'awaiting_time', 'dormant', 'closed_unresponsive', 'opted_out'));
alter table customer_leads add column if not exists followup_paused boolean not null default false;        -- a person has taken over
alter table customer_leads add column if not exists followup_unanswered integer not null default 0;        -- nudges since the customer last wrote
alter table customer_leads add column if not exists followup_last_angle text;
alter table customer_leads add column if not exists followup_blocked_at timestamptz;                       -- Telegram said the customer blocked the bot
alter table customer_leads add column if not exists followup_consent_version text;                         -- which version of the follow-up terms they said yes to
alter table customer_leads add column if not exists followup_consent_at timestamptz;                        -- when they said yes

-- If you ran an earlier copy of this file, this adds the column it was missing.
alter table lead_followups add column if not exists stage_at_schedule text;

-- If you ran an earlier copy, this brings the list of angles in line with what the bot actually writes.
alter table lead_followups drop constraint if exists lead_followups_angle_check;
alter table lead_followups add constraint lead_followups_angle_check check (angle in ('new_inventory', 'site_visit_prompt', 'documents', 'fixed_template'));

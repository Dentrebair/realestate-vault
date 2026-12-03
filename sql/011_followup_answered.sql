-- Which follow-up the customer replied to, so the board can show "sent" against "answered". Run once in the Supabase SQL editor.
-- Set when the customer writes after a follow-up: only the latest one sent is credited, and only once.
-- Before this is run the board and the bot work as before; "answered" simply shows 0.
alter table lead_followups add column if not exists answered_at timestamptz;

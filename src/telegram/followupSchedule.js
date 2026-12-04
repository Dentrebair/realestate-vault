// Decides when the next follow-up for a lead is due. See sql/009_followups.sql; the worker (followups.js) sends them.
//
//   recordCustomerTurn   the customer wrote: cancel what was waiting, start the count again, schedule the next one
//   scheduleAfterNudge   a follow-up went out and nobody answered: schedule the next one, or slow down, or stop
import { nextOpening } from '../businessHours.js';
import { FOLLOWUP_STAGES } from '../followupState.js';
import { recordEvent } from '../leadMemory.js';

const HOUR = 3600000;

async function loadLead(supabase, customerId) {
  const { data, error } = await supabase.from('customer_leads').select('*').eq('customer_id', customerId).maybeSingle();
  if (error) throw error;
  return data;
}

// The customer wrote: the latest follow-up sent is the one they replied to. Only that one is credited, and only once.
// Failures (the column is added by sql/011) never matter to the customer's turn.
async function markAnswered(supabase, customerId, nowIso) {
  try {
    const { data, error } = await supabase.from('lead_followups').select('id,answered_at').eq('customer_id', customerId).eq('status', 'dispatched').order('executed_at', { ascending: false }).limit(1);
    if (error || !data?.length || data[0].answered_at) return;
    await supabase.from('lead_followups').update({ answered_at: nowIso }).eq('id', data[0].id);
  } catch {
    // not important enough to interrupt a conversation
  }
}

async function schedule(supabase, lead, { at, attempt, requestedByCustomer = false, now, config }) {
  const { data, error } = await supabase
    .from('lead_followups')
    .insert({
      customer_id: lead.customer_id,
      status: 'pending',
      scheduled_for: nextOpening(new Date(at), config).toISOString(),
      stage_at_schedule: lead.lead_stage,
      attempt_number: attempt,
      requested_by_customer: requestedByCustomer,
      is_test: lead.is_test ?? false
    })
    .select('*');
  if (error) throw error;
  return data[0];
}

// Why this lead cannot be followed up, or null if they can. Anyone who is interested, negotiating or ready for a visit, who has
// agreed to follow-ups and whom nobody has stopped, is followed up. The reason lets the bot say so, instead of answering something unrelated:
//   team        a person on the team paused follow-ups for them
//   stopped     the customer stopped follow-ups, or the sequence ended after many with no reply
//   not_agreed  they have not said yes to follow-ups
//   new         they have not said what they are looking for yet
//   stage       they have left, or are at a stage that is not followed up
export function whyBlocked(lead, config) {
  if (['opted_out', 'closed_unresponsive'].includes(lead.followup_state)) return 'stopped';
  if (lead.followup_paused) return 'team';
  if (!config.followupConsentVersion || lead.followup_consent_version !== config.followupConsentVersion) return 'not_agreed';
  if (lead.lead_stage === 'initiated') return 'new';
  if (!FOLLOWUP_STAGES.includes(lead.lead_stage) || lead.followup_blocked_at) return 'stage';
  return null;
}
const eligible = (lead, config) => whyBlocked(lead, config) === null;

// intent says what the customer asked for about timing: { type: 'none' }, { type: 'time', at }, { type: 'ambiguous' } or { type: 'opt_out' }.
// Returns what the bot must do next: `clarify` means ask what time suits, `optedOut` means confirm that messages have stopped.
// `engaged` is false for Remind me later: that is postponing, not taking an interest, so it moves the next follow-up and changes
// nothing else (the count of unanswered follow-ups, a slow lead's state, which follow-up counts as answered).
export async function recordCustomerTurn({ supabase, customerId, intent = { type: 'none' }, now, config, engaged = true }) {
  const lead = await loadLead(supabase, customerId);
  const result = { scheduled: null, clarify: false, optedOut: false, blocked: null };
  if (!lead) return result;
  const nowIso = now.toISOString();
  if (engaged) await markAnswered(supabase, customerId, nowIso);

  if (intent.type === 'opt_out') {
    await supabase.from('lead_followups').update({ status: 'suppressed', reason: 'opted_out', updated_at: nowIso }).eq('customer_id', customerId).eq('status', 'pending');
    await supabase.from('customer_leads').update({ followup_state: 'opted_out', followup_unanswered: 0 }).eq('customer_id', customerId);
    return { ...result, optedOut: true };
  }

  // Whatever was waiting is out of date the moment the customer writes. One that a worker is already sending is left to its own checks.
  await supabase.from('lead_followups').update({ status: 'cancelled_by_interaction', reason: engaged ? 'customer_wrote' : 'postponed', updated_at: nowIso }).eq('customer_id', customerId).eq('status', 'pending');

  // Writing again ends being quiet: a lead who was slow, waiting for a time, or whose sequence ended after many follow-ups with
  // no reply, starts afresh. A stop is different: only the customer can undo it, with /followups.
  const wasQuiet = engaged && ['dormant', 'awaiting_time', 'closed_unresponsive'].includes(lead.followup_state);
  const current = wasQuiet ? { ...lead, followup_state: 'active' } : lead;
  const blocked = whyBlocked(current, config);
  const ambiguous = intent.type === 'ambiguous' && !blocked;
  const state = ambiguous ? 'awaiting_time' : wasQuiet ? 'active' : null;
  if (engaged) await supabase.from('customer_leads').update({ followup_unanswered: 0, ...(state ? { followup_state: state } : {}) }).eq('customer_id', customerId);

  if (blocked) return { ...result, blocked };
  if (ambiguous) return { ...result, clarify: true };

  // A time that has already passed cannot be honoured, so the normal interval applies.
  const asked = intent.type === 'time' ? Date.parse(intent.at) : NaN;
  const theirs = asked > now.getTime();
  const at = theirs ? asked : now.getTime() + config.followupIntervalHours * HOUR;
  return { ...result, scheduled: await schedule(supabase, lead, { at, attempt: engaged ? 1 : (lead.followup_unanswered ?? 0) + 1, requestedByCustomer: theirs, now, config }) };
}

// A follow-up has just gone out (and the lead's unanswered count includes it). Plan what comes next: another soon, a slow
// cadence after a few go unanswered, or nothing once the cap is reached. `becameDormant` tells the caller to alert the team.
export async function scheduleAfterNudge({ supabase, customerId, now, config }) {
  const lead = await loadLead(supabase, customerId);
  const result = { scheduled: null, becameDormant: false, closed: false };
  if (!lead || !eligible(lead, config)) return result;

  const unanswered = lead.followup_unanswered ?? 0;
  if (unanswered >= config.followupCloseAfter) {
    await supabase.from('customer_leads').update({ followup_state: 'closed_unresponsive' }).eq('customer_id', customerId);
    return { ...result, closed: true };
  }

  const { data: waiting, error } = await supabase.from('lead_followups').select('id').eq('customer_id', customerId).eq('status', 'pending').limit(1);
  if (error) throw error;
  if (waiting.length) return result;

  const dormant = unanswered >= config.followupDormantAfter;
  const becameDormant = dormant && lead.followup_state !== 'dormant';
  if (becameDormant) await supabase.from('customer_leads').update({ followup_state: 'dormant' }).eq('customer_id', customerId);

  const gap = dormant ? config.followupDormantDays * 24 * HOUR : config.followupIntervalHours * HOUR;
  return { ...result, becameDormant, scheduled: await schedule(supabase, lead, { at: now.getTime() + gap, attempt: unanswered + 1, now, config }) };
}

// A person on the team stops follow-ups for this lead: what is waiting is stopped, and none is sent until they resume.
export async function pauseFollowups({ supabase, customerId, by = null, now }) {
  const nowIso = now.toISOString();
  const { error } = await supabase.from('customer_leads').update({ followup_paused: true }).eq('customer_id', customerId);
  if (error) throw error;
  await supabase.from('lead_followups').update({ status: 'suppressed', reason: 'paused_by_team', updated_at: nowIso }).eq('customer_id', customerId).eq('status', 'pending');
  await recordEvent(supabase, customerId, 'followups_paused', { note: by ? `Follow-ups paused by ${by}` : 'Follow-ups paused', payload: { by } });
}

// They resume: if the lead is eligible and nothing is waiting, the next follow-up is scheduled a normal interval from now.
export async function resumeFollowups({ supabase, customerId, by = null, now, config }) {
  const { error } = await supabase.from('customer_leads').update({ followup_paused: false }).eq('customer_id', customerId);
  if (error) throw error;
  const lead = await loadLead(supabase, customerId);
  let scheduled = null;
  if (lead && eligible(lead, config)) {
    const { data: waiting, error: waitingError } = await supabase.from('lead_followups').select('id').eq('customer_id', customerId).eq('status', 'pending').limit(1);
    if (waitingError) throw waitingError;
    if (!waiting.length) scheduled = await schedule(supabase, lead, { at: now.getTime() + config.followupIntervalHours * HOUR, attempt: (lead.followup_unanswered ?? 0) + 1, now, config });
  }
  await recordEvent(supabase, customerId, 'followups_resumed', { note: by ? `Follow-ups resumed by ${by}` : 'Follow-ups resumed', payload: { by } });
  return { scheduled };
}

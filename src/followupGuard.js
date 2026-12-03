import { nextOpening } from './businessHours.js';
import { FOLLOWUP_STAGES } from './followupState.js';

// The one place that decides whether a due follow-up goes out. Pure: the worker gathers the facts and acts on the answer.
//
//   { action: 'send' }
//   { action: 'defer', until, reason }  not now: try again at `until` (an ISO time inside business hours)
//     (an open request, the team having just replied, the daily limit, or outside business hours)
//   { action: 'cancel', reason }     this one is out of date (the customer wrote or the stage moved)
//   { action: 'suppress', reason }   never send this one (the customer, the team or consent says no)

const IDEMPOTENCY_SECONDS = 60;
// While a request is open the follow-up is looked at again this often, and goes once nothing is open.
const REQUEST_RECHECK_HOURS = 1;
// An ordinary follow-up this far overdue (the bot was down) is not sent late: it waits one normal interval from now instead,
// so a restart does not message everyone it missed at once. The wait is `config.followupIntervalHours`.
const DEFAULT_STALE_HOURS = 72;
// A time the customer asked for is no use days later: past this, it is dropped.
const REQUESTED_TIME_STALE_HOURS = 12;

export function decideDispatch({ lead, followup, facts, now, config }) {
  // Test leads are never sent a real message, unless the owner allows the ones with a real Telegram chat (their own account).
  if (lead.is_test && !(config.followupAllowTestLeads && /^telegram:\d+$/.test(lead.customer_id ?? ''))) return suppress('test_lead');
  if (lead.followup_blocked_at) return suppress('blocked_bot');
  if (lead.followup_paused) return suppress('paused_by_team');
  if (['opted_out', 'closed_unresponsive', 'awaiting_time'].includes(lead.followup_state)) return suppress(lead.followup_state);
  if (!config.followupConsentVersion || lead.followup_consent_version !== config.followupConsentVersion) return suppress('no_followup_consent');
  // Moving between the stages that are followed up changes nothing. Leaving them (or a deal closing) ends it.
  if (!FOLLOWUP_STAGES.includes(lead.lead_stage)) return cancel(lead.lead_stage !== followup.stage_at_schedule ? 'stage_changed' : 'stage_not_eligible');
  if (facts.lastInboundAt && now.getTime() - Date.parse(facts.lastInboundAt) < IDEMPOTENCY_SECONDS * 1000) return cancel('customer_just_wrote');
  if (followup.requested_by_customer && followup.scheduled_for && now.getTime() - Date.parse(followup.scheduled_for) > REQUESTED_TIME_STALE_HOURS * 3600000) return cancel('too_late');
  if (!followup.requested_by_customer && followup.scheduled_for && now.getTime() - Date.parse(followup.scheduled_for) > (config.followupStaleHours ?? DEFAULT_STALE_HOURS) * 3600000) {
    return defer(nextOpening(new Date(now.getTime() + (config.followupIntervalHours ?? 24) * 3600000), config), 'overdue');
  }
  // The team owes this customer an answer, so an ordinary follow-up does not pile on top of it. Not for good: it is checked again soon.
  // A time the customer asked for is different: they asked, and it cannot contradict a team that has not replied.
  if (facts.openRequest && !followup.requested_by_customer) return defer(nextOpening(new Date(now.getTime() + REQUEST_RECHECK_HOURS * 3600000), config), 'request_open');

  // Everything that holds the message back is a time it may not go before. It waits for the latest of them, then for an opening.
  const holds = [];
  if (facts.lastTeamReplyAt) holds.push({ at: Date.parse(facts.lastTeamReplyAt) + config.followupTeamQuietHours * 3600000, reason: 'team_replied_recently' });
  if (facts.lastNudgeAt && !followup.requested_by_customer && sameDay(Date.parse(facts.lastNudgeAt), now.getTime(), config.businessTimeZone)) {
    holds.push({ at: startOfNextDay(now.getTime(), config.businessTimeZone), reason: 'daily_cap' });
  }
  const hold = holds.filter((h) => h.at > now.getTime()).sort((a, b) => b.at - a.at)[0];
  const earliest = hold ? new Date(hold.at) : now;
  const opening = nextOpening(earliest, config);
  if (hold || opening.getTime() !== now.getTime()) return defer(opening, hold?.reason ?? 'outside_business_hours');
  return { action: 'send' };
}

const defer = (until, reason) => ({ action: 'defer', until: until.toISOString(), reason });
const cancel = (reason) => ({ action: 'cancel', reason });
const suppress = (reason) => ({ action: 'suppress', reason });

const day = (ms, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const sameDay = (a, b, timeZone) => day(a, timeZone) === day(b, timeZone);

// The first moment of the next calendar day in the business time zone, found in half-hour steps so any zone offset works.
function startOfNextDay(ms, timeZone) {
  let probe = ms;
  while (sameDay(probe, ms, timeZone)) probe += 30 * 60000;
  return probe;
}

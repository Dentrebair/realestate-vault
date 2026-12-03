import assert from 'node:assert/strict';
import test from 'node:test';
import { nextOpening } from '../src/businessHours.js';

const HOURS = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
const at = (iso) => new Date(iso);

test('inside business hours, the opening is right now', () => {
  const noon = at('2026-10-07T06:30:00Z'); // Wednesday noon in India
  assert.equal(nextOpening(noon, HOURS).toISOString(), noon.toISOString());
});

test('before opening, the opening is 10am the same day', () => {
  assert.equal(nextOpening(at('2026-10-07T04:00:00Z'), HOURS).toISOString(), '2026-10-07T04:30:00.000Z'); // Wed 9:30am -> Wed 10:00am
});

test('after closing, the opening is 10am the next business day', () => {
  assert.equal(nextOpening(at('2026-10-07T13:30:00Z'), HOURS).toISOString(), '2026-10-08T04:30:00.000Z'); // Wed 7pm -> Thu 10am
  assert.equal(nextOpening(at('2026-10-07T17:00:00Z'), HOURS).toISOString(), '2026-10-08T04:30:00.000Z'); // Wed 10:30pm -> Thu 10am
});

test('the weekend rolls to Monday: Saturday evening and all of Sunday', () => {
  assert.equal(nextOpening(at('2026-10-03T14:30:00Z'), HOURS).toISOString(), '2026-10-05T04:30:00.000Z'); // Sat 8pm -> Mon 10am
  assert.equal(nextOpening(at('2026-10-04T06:30:00Z'), HOURS).toISOString(), '2026-10-05T04:30:00.000Z'); // Sun noon -> Mon 10am
});

// ---- the dispatch guard: one place that decides whether a due follow-up goes out ----
import { decideDispatch } from '../src/followupGuard.js';

const CONFIG = { ...HOURS, followupConsentVersion: 'followups-1', followupTeamQuietHours: 24, followupIntervalHours: 24, followupStaleHours: 72 };
const NOON = at('2026-10-07T06:30:00Z'); // Wednesday noon in India
const lead = (extra = {}) => ({
  lead_stage: 'interested', is_test: false, followup_state: 'active', followup_paused: false,
  followup_blocked_at: null, followup_consent_version: 'followups-1', ...extra
});
const followup = (extra = {}) => ({ stage_at_schedule: 'interested', requested_by_customer: false, ...extra });
const facts = (extra = {}) => ({ openRequest: false, lastInboundAt: null, lastTeamReplyAt: null, lastNudgeAt: null, ...extra });
const decide = (over = {}) => decideDispatch({ lead: lead(over.lead), followup: followup(over.followup), facts: facts(over.facts), now: over.now ?? NOON, config: CONFIG });

test('an interested, consenting lead who has been quiet gets the follow-up', () => {
  assert.deepEqual(decide(), { action: 'send' });
});

test('a follow-up is never sent to someone who opted out, is paused, blocked the bot, or is closed or waiting on a time', () => {
  const cases = [
    [{ followup_state: 'opted_out' }, 'opted_out'],
    [{ followup_state: 'closed_unresponsive' }, 'closed_unresponsive'],
    [{ followup_state: 'awaiting_time' }, 'awaiting_time'],
    [{ followup_paused: true }, 'paused_by_team'],
    [{ followup_blocked_at: '2026-10-01T00:00:00Z' }, 'blocked_bot']
  ];
  for (const [lead, reason] of cases) assert.deepEqual(decide({ lead }), { action: 'suppress', reason }, reason);
});

test('without consent to follow-ups (or consent to an older notice) nothing is sent', () => {
  assert.deepEqual(decide({ lead: { followup_consent_version: null } }), { action: 'suppress', reason: 'no_followup_consent' });
  assert.deepEqual(decide({ lead: { followup_consent_version: 'followups-0' } }), { action: 'suppress', reason: 'no_followup_consent' });
});

test('test leads are never sent a real message', () => {
  assert.deepEqual(decide({ lead: { is_test: true } }), { action: 'suppress', reason: 'test_lead' });
});

test('the owner can allow test leads that have a real Telegram chat (their own account), never the made-up test: ones', () => {
  const allow = (customer_id, allowed = true) => decideDispatch({ lead: lead({ is_test: true, customer_id }), followup: followup(), facts: facts(), now: NOON, config: { ...CONFIG, followupAllowTestLeads: allowed } });
  assert.deepEqual(allow('telegram:7'), { action: 'send' });
  assert.deepEqual(allow('test:043'), { action: 'suppress', reason: 'test_lead' });
  assert.deepEqual(allow('telegram:7', false), { action: 'suppress', reason: 'test_lead' });
  // the switch does not let anything else through
  assert.deepEqual(decideDispatch({ lead: lead({ is_test: true, customer_id: 'telegram:7', followup_paused: true }), followup: followup(), facts: facts(), now: NOON, config: { ...CONFIG, followupAllowTestLeads: true } }), { action: 'suppress', reason: 'paused_by_team' });
});

test('a follow-up goes on while the lead is interested, negotiating or ready for a visit, and is cancelled when they leave those stages', () => {
  // moving between the stages that are followed up changes nothing
  for (const stage of ['interested', 'negotiating', 'site_visit_ready']) assert.deepEqual(decide({ lead: { lead_stage: stage } }), { action: 'send' }, stage);
  // leaving them, or having a deal closed, ends it
  assert.deepEqual(decide({ lead: { lead_stage: 'not_interested' } }), { action: 'cancel', reason: 'stage_changed' });
  assert.deepEqual(decide({ lead: { lead_stage: 'closed' } }), { action: 'cancel', reason: 'stage_changed' });
  // one scheduled while they were at a stage that is not followed up
  assert.deepEqual(decide({ lead: { lead_stage: 'initiated' }, followup: { stage_at_schedule: 'initiated' } }), { action: 'cancel', reason: 'stage_not_eligible' });
});

test('a follow-up is cancelled when the customer wrote in the last 60 seconds, not when it was a minute ago', () => {
  const ago = (seconds) => new Date(NOON.getTime() - seconds * 1000).toISOString();
  assert.deepEqual(decide({ facts: { lastInboundAt: ago(30) } }), { action: 'cancel', reason: 'customer_just_wrote' });
  assert.deepEqual(decide({ facts: { lastInboundAt: ago(61) } }), { action: 'send' });
});

test('while a request is open the team owns the conversation, so nothing goes out now, but it is checked again in an hour and goes once the request is closed', () => {
  assert.deepEqual(decide({ facts: { openRequest: true } }), { action: 'defer', until: '2026-10-07T07:30:00.000Z', reason: 'request_open' }, '1pm, inside business hours');
  // near closing time the recheck waits for the next opening
  assert.deepEqual(decide({ facts: { openRequest: true }, now: at('2026-10-07T13:00:00Z') }), { action: 'defer', until: '2026-10-08T04:30:00.000Z', reason: 'request_open' }, '6:30pm, so tomorrow 10am');
});

test('a time the customer asked for is not held back by an open request: they asked, and it cannot contradict a team that has not replied', () => {
  assert.deepEqual(decide({ facts: { openRequest: true }, followup: { requested_by_customer: true } }), { action: 'send' });
  // but the other protections still hold for it: the team having just replied
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  assert.equal(decide({ facts: { openRequest: true, lastTeamReplyAt: hoursAgo(5) }, followup: { requested_by_customer: true } }).action, 'defer');
  assert.equal(decide({ facts: { openRequest: true }, followup: { requested_by_customer: true }, lead: { followup_paused: true } }).action, 'suppress');
});

test('a time the customer asked for is dropped if it is more than 12 hours late, so it never arrives days after they wanted it', () => {
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  assert.deepEqual(decide({ followup: { requested_by_customer: true, scheduled_for: hoursAgo(13) } }), { action: 'cancel', reason: 'too_late' });
  assert.deepEqual(decide({ followup: { requested_by_customer: true, scheduled_for: hoursAgo(11) } }), { action: 'send' });
  // an ordinary follow-up is not dropped for being late: it is still a good message
  assert.deepEqual(decide({ followup: { requested_by_customer: false, scheduled_for: hoursAgo(40) } }), { action: 'send' });
});

test('for 24 hours after the team replied, the follow-up waits; it never lands right after a human conversation', () => {
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  // replied 20h ago: free again 4h from now, 4:30pm Wednesday in India, which is inside business hours
  assert.deepEqual(decide({ facts: { lastTeamReplyAt: hoursAgo(20) } }), { action: 'defer', until: '2026-10-07T10:30:00.000Z', reason: 'team_replied_recently' });
  // replied 5h ago: free again at 7am Thursday, so it waits for the 10am opening
  assert.deepEqual(decide({ facts: { lastTeamReplyAt: hoursAgo(5) } }), { action: 'defer', until: '2026-10-08T04:30:00.000Z', reason: 'team_replied_recently' });
  assert.deepEqual(decide({ facts: { lastTeamReplyAt: hoursAgo(25) } }), { action: 'send' });
});

test('outside business hours the follow-up waits for the next opening, even a time the customer asked for', () => {
  const early = at('2026-10-07T04:00:00Z'); // Wednesday 9:30am in India
  assert.deepEqual(decide({ now: early }), { action: 'defer', until: '2026-10-07T04:30:00.000Z', reason: 'outside_business_hours' });
  const sunday = at('2026-10-04T06:30:00Z');
  assert.deepEqual(decide({ now: sunday }), { action: 'defer', until: '2026-10-05T04:30:00.000Z', reason: 'outside_business_hours' });
  const night = at('2026-10-07T16:30:00Z'); // 10pm
  assert.deepEqual(decide({ now: night, followup: { requested_by_customer: true } }), { action: 'defer', until: '2026-10-08T04:30:00.000Z', reason: 'outside_business_hours' });
});

test('at most one follow-up per calendar day, unless the customer asked for the time', () => {
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  // one went out at 10am today: the next opening tomorrow
  assert.deepEqual(decide({ facts: { lastNudgeAt: hoursAgo(2) } }), { action: 'defer', until: '2026-10-08T04:30:00.000Z', reason: 'daily_cap' });
  // one went out 17.5 hours ago, yesterday evening: a different calendar day, so it may go
  assert.deepEqual(decide({ facts: { lastNudgeAt: hoursAgo(17.5) } }), { action: 'send' });
  // the customer asked for a callback today: the cap does not apply
  assert.deepEqual(decide({ facts: { lastNudgeAt: hoursAgo(2) }, followup: { requested_by_customer: true } }), { action: 'send' });
});

test('when several things hold a follow-up back, it waits for the last of them', () => {
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  // the team replied 20h ago (free at 4:30pm today) and a nudge went out today (free at 10am tomorrow)
  assert.deepEqual(decide({ facts: { lastTeamReplyAt: hoursAgo(20), lastNudgeAt: hoursAgo(2) } }), { action: 'defer', until: '2026-10-08T04:30:00.000Z', reason: 'daily_cap' });
});

test('an ordinary follow-up that is more than 72 hours late (after the bot was down) is not sent late: the sequence resumes a normal interval from now', () => {
  const hoursAgo = (h) => new Date(NOON.getTime() - h * 3600000).toISOString();
  assert.deepEqual(decide({ followup: { scheduled_for: hoursAgo(80) } }), { action: 'defer', until: '2026-10-08T06:30:00.000Z', reason: 'overdue' }, 'a day on, Thursday noon');
  assert.deepEqual(decide({ followup: { scheduled_for: hoursAgo(71) } }), { action: 'send' }, 'a little late is still sent');
  // 6:30pm plus a day is Thursday 6:30pm, still inside business hours
  assert.deepEqual(decide({ followup: { scheduled_for: hoursAgo(80) }, now: at('2026-10-07T13:00:00Z') }), { action: 'defer', until: '2026-10-08T13:00:00.000Z', reason: 'overdue' });
});

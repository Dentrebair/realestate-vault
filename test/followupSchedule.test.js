import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/config.js';
import { recordCustomerTurn, scheduleAfterNudge } from '../src/telegram/followupSchedule.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

process.env.QUIET_LOGS = '1';
const HOURS = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
const CONFIG = { ...config, ...HOURS, followupConsentVersion: 'followups-1', followupIntervalHours: 24, followupDormantAfter: 2, followupDormantDays: 14, followupCloseAfter: 12 };
const NOON = Date.parse('2026-10-07T06:30:00.000Z'); // Wednesday noon in India
const iso = (ms) => new Date(ms).toISOString();

const LEAD = {
  customer_id: 'telegram:7', lead_stage: 'interested', is_test: false, followup_state: 'active', followup_paused: false,
  followup_unanswered: 0, followup_consent_version: 'followups-1'
};

function setup({ lead = {}, followups = [] } = {}) {
  const supabase = createFakeSupabase({ customer_leads: [{ ...LEAD, ...lead }], lead_followups: followups.map((f) => ({ ...f })) });
  return {
    supabase,
    turn: (intent, now = NOON, options = {}) => recordCustomerTurn({ supabase, customerId: 'telegram:7', intent, now: new Date(now), config: CONFIG, ...options }),
    after: (now = NOON) => scheduleAfterNudge({ supabase, customerId: 'telegram:7', now: new Date(now), config: CONFIG }),
    rows: (status) => supabase.tables.lead_followups.filter((r) => !status || r.status === status),
    lead: () => supabase.tables.customer_leads[0]
  };
}

test('when an interested lead writes, one follow-up is scheduled 24 hours later and the unanswered count starts again', async () => {
  const s = setup({ lead: { followup_unanswered: 1 } });
  await s.turn({ type: 'none' });
  assert.equal(s.rows().length, 1);
  const row = s.rows('pending')[0];
  assert.equal(row.customer_id, 'telegram:7');
  assert.equal(row.scheduled_for, '2026-10-08T06:30:00.000Z', 'Thursday noon');
  assert.equal(row.stage_at_schedule, 'interested');
  assert.equal(row.attempt_number, 1);
  assert.equal(row.requested_by_customer, false);
  assert.equal(row.is_test, false);
  assert.equal(s.lead().followup_unanswered, 0);
});

test('a time that falls outside business hours is moved to the next opening', async () => {
  const s = setup();
  await s.turn({ type: 'none' }, Date.parse('2026-10-07T15:30:00.000Z')); // Wednesday 9pm in India
  assert.equal(s.rows('pending')[0].scheduled_for, '2026-10-09T04:30:00.000Z', 'Thursday 9pm rolls to Friday 10am');
});

const OLD = { id: 901, customer_id: 'telegram:7', status: 'pending', scheduled_for: iso(NOON + 20 * 3600000), stage_at_schedule: 'interested', attempt_number: 1, is_test: false };

test('a new message cancels the follow-up that was waiting, so there is only ever one', async () => {
  const s = setup({ followups: [OLD, { ...OLD, id: 902, status: 'dispatched' }, { ...OLD, id: 903, status: 'claimed' }] });
  await s.turn({ type: 'none' });
  assert.equal(s.rows().find((r) => r.id === 901).status, 'cancelled_by_interaction');
  assert.equal(s.rows().find((r) => r.id === 901).reason, 'customer_wrote');
  assert.equal(s.rows().find((r) => r.id === 902).status, 'dispatched', 'history is untouched');
  assert.equal(s.rows().find((r) => r.id === 903).status, 'claimed', 'one the worker is sending right now is left to its own checks');
  assert.equal(s.rows('pending').length, 1);

  // three quick messages in a row still leave one
  await s.turn({ type: 'none' }, NOON + 1000);
  await s.turn({ type: 'none' }, NOON + 2000);
  assert.equal(s.rows('pending').length, 1);
  assert.equal(s.rows('pending')[0].scheduled_for, iso(NOON + 2000 + 24 * 3600000), 'from the last message');
});

test('a lead who is not eligible gets nothing scheduled, and anything waiting is cancelled', async () => {
  const cases = {
    'not interested yet': { lead_stage: 'initiated' },
    'not interested': { lead_stage: 'not_interested' },
    closed: { lead_stage: 'closed' },
    'opted out': { followup_state: 'opted_out' },
    paused: { followup_paused: true },
    'blocked the bot': { followup_blocked_at: iso(NOON - 1000) },
    'no consent to follow-ups': { followup_consent_version: null }
  };
  for (const [name, lead] of Object.entries(cases)) {
    const s = setup({ lead, followups: [OLD] });
    await s.turn({ type: 'none' });
    assert.equal(s.rows('pending').length, 0, name);
    assert.equal(s.rows().find((r) => r.id === 901).status, 'cancelled_by_interaction', name);
  }
});

test('a lead who was dormant or waiting to give a time is active again once they write', async () => {
  for (const state of ['dormant', 'awaiting_time']) {
    const s = setup({ lead: { followup_state: state, followup_unanswered: 5 } });
    await s.turn({ type: 'none' });
    assert.equal(s.lead().followup_state, 'active', state);
    assert.equal(s.lead().followup_unanswered, 0, state);
    assert.equal(s.rows('pending').length, 1, state);
  }
});

test('a time the customer gave schedules exactly that moment, flagged as theirs, and replaces the waiting one', async () => {
  const s = setup({ followups: [OLD] });
  const at = Date.parse('2026-10-07T11:00:00.000Z'); // 4:30pm today in India
  const result = await s.turn({ type: 'time', at: iso(at) });
  assert.equal(s.rows('pending').length, 1);
  assert.equal(s.rows('pending')[0].scheduled_for, iso(at));
  assert.equal(s.rows('pending')[0].requested_by_customer, true);
  assert.equal(result.scheduled.requested_by_customer, true);

  // asked for 9pm: quiet hours win, so it goes at the next opening
  await s.turn({ type: 'time', at: iso(Date.parse('2026-10-07T15:30:00.000Z')) }, NOON + 1000);
  assert.equal(s.rows('pending')[0].scheduled_for, '2026-10-08T04:30:00.000Z');

  // a time that has already passed cannot be honoured: the normal 24 hours applies
  await s.turn({ type: 'time', at: iso(NOON - 3600000) }, NOON + 2000);
  assert.equal(s.rows('pending')[0].scheduled_for, iso(NOON + 2000 + 24 * 3600000));
  assert.equal(s.rows('pending')[0].requested_by_customer, false);
});

test('"later today" with no time pauses the timers until the customer says when', async () => {
  const s = setup({ followups: [OLD] });
  const result = await s.turn({ type: 'ambiguous' });
  assert.equal(result.clarify, true, 'the bot must ask what time');
  assert.equal(s.rows('pending').length, 0, 'the 24-hour timer is paused');
  assert.equal(s.lead().followup_state, 'awaiting_time');

  // they answer with a time
  const next = await s.turn({ type: 'time', at: iso(NOON + 3 * 3600000) }, NOON + 60000);
  assert.equal(next.clarify, false);
  assert.equal(s.lead().followup_state, 'active');
  assert.equal(s.rows('pending').length, 1);
});

test('opting out purges everything queued and stops all future follow-ups, whatever the stage', async () => {
  for (const lead of [{}, { lead_stage: 'initiated' }, { lead_stage: 'negotiating' }]) {
    const s = setup({ lead, followups: [OLD] });
    const result = await s.turn({ type: 'opt_out' });
    assert.equal(result.optedOut, true);
    assert.equal(s.lead().followup_state, 'opted_out');
    assert.equal(s.rows('pending').length, 0);
    assert.equal(s.rows().find((r) => r.id === 901).status, 'suppressed');
    assert.equal(s.rows().find((r) => r.id === 901).reason, 'opted_out');
    // and a later message does not bring them back
    await s.turn({ type: 'none' }, NOON + 60000);
    assert.equal(s.rows('pending').length, 0);
    assert.equal(s.lead().followup_state, 'opted_out');
  }
});

test('a time or "later today" from a lead who is not eligible does nothing', async () => {
  const s = setup({ lead: { lead_stage: 'initiated' } });
  assert.equal((await s.turn({ type: 'ambiguous' })).clarify, false);
  assert.equal(s.lead().followup_state, 'active');
  await s.turn({ type: 'time', at: iso(NOON + 3600000) });
  assert.equal(s.rows().length, 0);
});

test('after an unanswered follow-up the next one is scheduled 24 hours on', async () => {
  const s = setup({ lead: { followup_unanswered: 1 } });
  const result = await s.after();
  assert.equal(result.becameDormant, false);
  assert.equal(s.rows('pending').length, 1);
  assert.equal(s.rows('pending')[0].scheduled_for, iso(NOON + 24 * 3600000));
  assert.equal(s.rows('pending')[0].attempt_number, 2);
  assert.equal(s.rows('pending')[0].requested_by_customer, false);
  assert.equal(s.lead().followup_state, 'active');
});

test('after enough unanswered follow-ups in a row the lead goes dormant: one every 14 days, and the team is told once', async () => {
  const s = setup({ lead: { followup_unanswered: 2 } });
  const result = await s.after();
  assert.equal(result.becameDormant, true);
  assert.equal(s.lead().followup_state, 'dormant');
  assert.equal(s.rows('pending')[0].scheduled_for, iso(NOON + 14 * 24 * 3600000), 'Wednesday noon two weeks on');
  assert.equal(s.rows('pending')[0].attempt_number, 3);

  // the next unanswered one keeps the slow cadence and does not tell the team again
  s.rows('pending')[0].status = 'dispatched';
  s.lead().followup_unanswered = 3;
  const again = await s.after(NOON + 14 * 24 * 3600000);
  assert.equal(again.becameDormant, false);
  assert.equal(s.rows('pending')[0].scheduled_for, iso(NOON + 28 * 24 * 3600000));
});

test('after 12 unanswered follow-ups the sequence stops for good', async () => {
  const s = setup({ lead: { followup_unanswered: 12, followup_state: 'dormant' } });
  const result = await s.after();
  assert.equal(result.closed, true);
  assert.equal(s.lead().followup_state, 'closed_unresponsive');
  assert.equal(s.rows('pending').length, 0);
  // and the lead's stage is untouched
  assert.equal(s.lead().lead_stage, 'interested');
});

test('nothing is scheduled after a follow-up if the lead is no longer eligible, or one is already waiting', async () => {
  const moved = setup({ lead: { followup_unanswered: 1, lead_stage: 'not_interested' } });
  await moved.after();
  assert.equal(moved.rows('pending').length, 0);

  const waiting = setup({ lead: { followup_unanswered: 1 }, followups: [OLD] });
  await waiting.after();
  assert.equal(waiting.rows('pending').length, 1, 'no second one is added');
});

// ---- which follow-up the customer answered --------------------------------------------------------------------------

test('when the customer writes, the follow-up they replied to is marked answered, once', async () => {
  const sent = (id, hoursAgo) => ({ id, customer_id: 'telegram:7', status: 'dispatched', executed_at: iso(NOON - hoursAgo * 3600000), scheduled_for: iso(NOON - hoursAgo * 3600000), attempt_number: 1, answered_at: null });
  const s = setup({ followups: [sent(901, 48), sent(902, 24)] });

  await s.turn({ type: 'none' });
  const answered = (id) => s.rows().find((r) => r.id === id).answered_at;
  assert.equal(answered(902), iso(NOON), 'the latest follow-up is the one they replied to');
  assert.equal(answered(901), null, 'an earlier unanswered one is not credited');

  await s.turn({ type: 'none' }, NOON + 60000);
  assert.equal(answered(902), iso(NOON), 'a second message does not change it');
  assert.equal(answered(901), null);
});

test('a customer who writes before any follow-up was sent changes nothing there', async () => {
  const s = setup();
  await s.turn({ type: 'none' });
  assert.equal(s.rows().filter((r) => r.answered_at).length, 0);
});

// ---- why nothing was scheduled -----------------------------------------------------------------------------------

test('when a customer cannot be scheduled for follow-ups, the reason is returned, so the bot can say so', async () => {
  const cases = [
    ['the team paused them', { followup_paused: true }, 'team'],
    ['they stopped follow-ups', { followup_state: 'opted_out' }, 'stopped'],
    ['they have not agreed to follow-ups', { followup_consent_version: null }, 'not_agreed'],
    ['they have not said what they are looking for yet', { lead_stage: 'initiated' }, 'new'],
    ['they have left', { lead_stage: 'not_interested' }, 'stage']
  ];
  for (const [name, lead, why] of cases) {
    const s = setup({ lead });
    const result = await s.turn({ type: 'time', at: iso(NOON + 3600000) });
    assert.equal(result.scheduled, null, name);
    assert.equal(result.blocked, why, name);
  }
  const fine = setup();
  assert.equal((await fine.turn({ type: 'none' })).blocked, null, 'an eligible lead is not blocked');
});

test('a lead whose sequence ended after many follow-ups with no reply starts again when they write; one who said stop does not', async () => {
  const closed = setup({ lead: { followup_state: 'closed_unresponsive', followup_unanswered: 12 } });
  const result = await closed.turn({ type: 'none' });
  assert.equal(closed.lead().followup_state, 'active');
  assert.equal(closed.lead().followup_unanswered, 0);
  assert.equal(closed.rows('pending').length, 1, 'the next follow-up is scheduled, 24 hours on');
  assert.equal(closed.rows('pending')[0].scheduled_for, iso(NOON + 24 * 3600000));
  assert.equal(result.blocked, null);

  // a time they ask for is scheduled too
  const asks = setup({ lead: { followup_state: 'closed_unresponsive', followup_unanswered: 12 } });
  await asks.turn({ type: 'time', at: iso(NOON + 3 * 3600000) });
  assert.equal(asks.rows('pending')[0].requested_by_customer, true);

  // but writing never undoes a stop: only they can, with /followups
  const stopped = setup({ lead: { followup_state: 'opted_out' } });
  await stopped.turn({ type: 'none' });
  assert.equal(stopped.lead().followup_state, 'opted_out');
  assert.equal(stopped.rows('pending').length, 0);

  // and a lead the team owns, or who has not agreed, is not restarted either
  const owned = setup({ lead: { followup_state: 'closed_unresponsive', followup_paused: true } });
  await owned.turn({ type: 'none' });
  assert.equal(owned.rows('pending').length, 0);
});

// ---- postponing is not engaging ------------------------------------------------------------------------------------

test('postponing (Remind me later) moves the next follow-up but changes nothing else: the count, the slow state and "answered" are left alone', async () => {
  const sent = (id, hoursAgo) => ({ id, customer_id: 'telegram:7', status: 'dispatched', executed_at: iso(NOON - hoursAgo * 3600000), scheduled_for: iso(NOON - hoursAgo * 3600000), attempt_number: 1, answered_at: null });
  const s = setup({ lead: { followup_state: 'dormant', followup_unanswered: 4 }, followups: [sent(901, 24), { ...OLD, id: 902 }] });
  const result = await s.turn({ type: 'time', at: iso(NOON + 48 * 3600000) }, NOON, { engaged: false });

  assert.equal(s.lead().followup_unanswered, 4);
  assert.equal(s.lead().followup_state, 'dormant');
  assert.equal(s.rows().find((r) => r.id === 901).answered_at, null, 'the follow-up was not answered');
  assert.equal(s.rows().find((r) => r.id === 902).status, 'cancelled_by_interaction', 'the one waiting is replaced');
  assert.equal(s.rows().find((r) => r.id === 902).reason, 'postponed');
  const next = s.rows('pending')[0];
  assert.equal(next.scheduled_for, iso(NOON + 48 * 3600000));
  assert.equal(next.requested_by_customer, true);
  assert.equal(next.attempt_number, 5, 'it counts as the next attempt');
  assert.equal(result.blocked, null);

  // a real reply, by contrast, does all of those
  const replies = setup({ lead: { followup_state: 'dormant', followup_unanswered: 4 }, followups: [sent(901, 24)] });
  await replies.turn({ type: 'none' });
  assert.equal(replies.lead().followup_unanswered, 0);
  assert.equal(replies.lead().followup_state, 'active');
  assert.equal(replies.rows().find((r) => r.id === 901).answered_at, iso(NOON));
});

test('a lead whose sequence ended, or who stopped, cannot be restarted by postponing', async () => {
  for (const state of ['closed_unresponsive', 'opted_out']) {
    const s = setup({ lead: { followup_state: state, followup_unanswered: 12 } });
    const result = await s.turn({ type: 'time', at: iso(NOON + 48 * 3600000) }, NOON, { engaged: false });
    assert.equal(result.blocked, 'stopped', state);
    assert.equal(s.rows('pending').length, 0, state);
    assert.equal(s.lead().followup_state, state);
  }
});

test('leads who are negotiating or ready for a visit are followed up as well as interested ones', async () => {
  for (const stage of ['interested', 'negotiating', 'site_visit_ready']) {
    const s = setup({ lead: { lead_stage: stage } });
    const result = await s.turn({ type: 'none' });
    assert.equal(result.blocked, null, stage);
    assert.equal(s.rows('pending').length, 1, stage);
    assert.equal(s.rows('pending')[0].stage_at_schedule, stage);
  }
  for (const stage of ['initiated', 'not_interested', 'closed']) {
    assert.equal((await setup({ lead: { lead_stage: stage } }).turn({ type: 'none' })).scheduled, null, stage);
  }
});

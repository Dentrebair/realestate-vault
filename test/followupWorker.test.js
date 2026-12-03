import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/config.js';
import { runFollowups } from '../src/telegram/followups.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

process.env.QUIET_LOGS = '1';
const HOURS = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
const CONFIG = { ...config, ...HOURS, followupConsentVersion: 'followups-1', followupTeamQuietHours: 24, followupStaleHours: 72, followupIntervalHours: 24, followupDormantAfter: 2, followupDormantDays: 14, followupCloseAfter: 12, salesDeskChatId: 999 };
const NOON = Date.parse('2026-10-07T06:30:00.000Z'); // Wednesday noon in India
const iso = (ms) => new Date(ms).toISOString();

const LEAD = {
  customer_id: 'telegram:7', display_name: 'Asha', lead_stage: 'interested', is_test: false,
  followup_state: 'active', followup_paused: false, followup_unanswered: 0, followup_consent_version: 'followups-1'
};
const DUE = { id: 1, customer_id: 'telegram:7', status: 'pending', scheduled_for: iso(NOON - 60000), stage_at_schedule: 'interested', attempt_number: 1, requested_by_customer: false, is_test: false };

const SHOWN = { id: 'p1', title: 'Sea View Villa', location: 'ECR, Chennai', priceDisplay: '₹9.5 Cr', photoCount: 0 };
const COMPOSED = { text: 'Following up on the 3 BHK in OMR you were exploring: a new listing matches.', angle: 'new_inventory', propertyId: 'p1', shown: [SHOWN], replyMarkup: { inline_keyboard: [[{ text: '📅 Book Site Visit', callback_data: 'fu:visit' }]] } };

function setup({ lead = {}, followups = [DUE], messages = [], handoffs = [], events = [], compose = async () => COMPOSED, sendMessage } = {}) {
  const supabase = createFakeSupabase({
    customer_leads: [{ ...LEAD, ...lead }],
    lead_followups: followups.map((f) => ({ ...f })),
    chat_messages: messages,
    handoffs,
    lead_events: events
  });
  const sent = [];
  const api = { sendMessage: sendMessage ?? (async (chat, text, options) => { sent.push({ chat, text, options }); return { message_id: 100 + sent.length, chat: { id: chat } }; }) };
  const run = (now = NOON) => runFollowups({ supabase, api, config: CONFIG, now: new Date(now), compose });
  return { supabase, api, sent, run, row: (id = 1) => supabase.tables.lead_followups.find((r) => r.id === id), lead: () => supabase.tables.customer_leads[0] };
}

test('a due follow-up for an eligible lead is sent once, recorded, and not sent again', async () => {
  const s = setup();
  const result = await s.run();
  assert.equal(result.sent, 1);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].chat, 7);
  assert.equal(s.sent[0].text, COMPOSED.text);
  assert.deepEqual(s.sent[0].options.reply_markup, COMPOSED.replyMarkup);

  assert.equal(s.row().status, 'dispatched');
  assert.equal(s.row().executed_at, iso(NOON));
  assert.equal(s.row().content, COMPOSED.text, 'the exact text is kept for audit');
  assert.equal(s.row().angle, 'new_inventory');
  assert.equal(s.lead().followup_unanswered, 1);
  assert.equal(s.lead().followup_last_angle, 'new_inventory');
  assert.ok(s.supabase.tables.lead_events.some((e) => e.event_type === 'followup_sent' && e.customer_id === 'telegram:7'));
  assert.ok(s.supabase.tables.chat_messages.some((m) => m.role === 'assistant' && m.content === COMPOSED.text), 'the assistant remembers what it sent');

  assert.equal((await s.run(NOON + 60000)).sent, 0);
  assert.equal(s.sent.length, 1);
});

test('a follow-up the guard suppresses or cancels is closed with the reason, and nothing is sent', async () => {
  const paused = setup({ lead: { followup_paused: true } });
  assert.equal((await paused.run()).sent, 0);
  assert.equal(paused.sent.length, 0);
  assert.equal(paused.row().status, 'suppressed');
  assert.equal(paused.row().reason, 'paused_by_team');

  const moved = setup({ lead: { lead_stage: 'not_interested' } });
  await moved.run();
  assert.equal(moved.sent.length, 0);
  assert.equal(moved.row().status, 'cancelled_by_interaction');
  assert.equal(moved.row().reason, 'stage_changed');
  assert.equal(moved.lead().followup_unanswered, 0, 'nothing was sent, so nothing is counted');
});

test('the guard is given real facts: the team\'s last reply, an open request, the customer\'s last message, today\'s nudge', async () => {
  const hoursAgo = (h) => iso(NOON - h * 3600000);

  // The team replied 20 hours ago: the follow-up goes back to pending for 4:30pm today.
  const team = setup({ messages: [{ customer_id: 'telegram:7', role: 'assistant', content: 'Message from our team: Saturday works.', meta: { team: true }, created_at: hoursAgo(20) }] });
  await team.run();
  assert.equal(team.sent.length, 0);
  assert.equal(team.row().status, 'pending');
  assert.equal(team.row().scheduled_for, '2026-10-07T10:30:00.000Z');
  assert.equal(team.row().reason, 'team_replied_recently');
  assert.equal((await team.run(NOON + 3 * 3600000)).sent, 0, 'not before it is due');
  assert.equal((await team.run(Date.parse('2026-10-07T10:31:00.000Z'))).sent, 1, 'and it goes once it is');

  // An open request for this customer holds it back, but only for now: it is checked again in an hour. Someone else's request does not matter.
  const open = setup({ handoffs: [{ id: 5, customer_id: 'telegram:7', status: 'open', kind: 'offer', summary: 'x' }] });
  await open.run();
  assert.equal(open.sent.length, 0);
  assert.equal(open.row().status, 'pending');
  assert.equal(open.row().reason, 'request_open');
  assert.equal(open.row().scheduled_for, '2026-10-07T07:30:00.000Z');
  // a time the customer asked for is not held back by it
  const asked = setup({ followups: [{ ...DUE, requested_by_customer: true }], handoffs: [{ id: 5, customer_id: 'telegram:7', status: 'open', kind: 'visit', summary: 'x' }] });
  assert.equal((await asked.run()).sent, 1);
  // the team closes the request, and the next check sends it
  open.supabase.tables.handoffs[0].status = 'resolved';
  assert.equal((await open.run(Date.parse('2026-10-07T07:31:00.000Z'))).sent, 1);
  assert.equal(open.row().status, 'dispatched');
  const other = setup({ handoffs: [{ id: 6, customer_id: 'telegram:8', status: 'open', kind: 'offer', summary: 'x' }] });
  assert.equal((await other.run()).sent, 1);

  // The customer wrote 30 seconds ago.
  const typing = setup({ messages: [{ customer_id: 'telegram:7', role: 'user', content: 'wait', meta: {}, created_at: iso(NOON - 30000) }] });
  await typing.run();
  assert.equal(typing.sent.length, 0);
  assert.equal(typing.row().status, 'cancelled_by_interaction');
  assert.equal(typing.row().reason, 'customer_just_wrote');

  // A follow-up already went out today: this one waits for tomorrow's opening.
  const capped = setup({ followups: [DUE, { ...DUE, id: 2, status: 'dispatched', scheduled_for: hoursAgo(2), executed_at: hoursAgo(2) }].map((f, i) => (i === 0 ? { ...f, id: 3 } : f)) });
  await capped.run();
  assert.equal(capped.sent.length, 0);
  assert.equal(capped.row(3).status, 'pending');
  assert.equal(capped.row(3).scheduled_for, '2026-10-08T04:30:00.000Z');
  assert.equal(capped.row(3).reason, 'daily_cap');
});

test('a customer who blocked the bot is marked and never tried again; any other send failure is recorded and not counted', async () => {
  const blocked = setup({ sendMessage: async () => { throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { error_code: 403 }); } });
  assert.equal((await blocked.run()).sent, 0);
  assert.equal(blocked.row().status, 'failed');
  assert.equal(blocked.row().reason, 'blocked_bot');
  assert.equal(blocked.lead().followup_blocked_at, iso(NOON));
  assert.equal(blocked.lead().followup_unanswered, 0);

  // a later follow-up for the same customer is suppressed by the guard, without another send attempt
  blocked.supabase.tables.lead_followups.push({ ...DUE, id: 2, status: 'pending' });
  await blocked.run(NOON + 60000);
  assert.equal(blocked.row(2).status, 'suppressed');
  assert.equal(blocked.row(2).reason, 'blocked_bot');

  const broken = setup({ sendMessage: async () => { throw Object.assign(new Error('Bad Request: chat not found'), { error_code: 400 }); } });
  assert.equal((await broken.run()).sent, 0);
  assert.equal(broken.row().status, 'failed');
  assert.equal(broken.row().reason, 'send_failed');
  assert.equal(broken.lead().followup_blocked_at ?? null, null);
  assert.equal(broken.lead().followup_unanswered, 0);
});

test('if the message cannot be written, nothing broken is sent: it is tried again in 4 hours, inside business hours', async () => {
  const failing = setup({ compose: async () => { throw new Error('model timed out'); } });
  assert.equal((await failing.run()).sent, 0);
  assert.equal(failing.sent.length, 0);
  assert.equal(failing.row().status, 'pending');
  assert.equal(failing.row().scheduled_for, '2026-10-07T10:30:00.000Z');
  assert.equal(failing.row().reason, 'compose_failed');

  const empty = setup({ compose: async () => ({ text: '  ' }) });
  await empty.run();
  assert.equal(empty.sent.length, 0);
  assert.equal(empty.row().reason, 'compose_failed');

  // 3pm in India: four hours later is 7pm, closed, so it waits for 10am tomorrow
  const afternoon = setup({ compose: async () => { throw new Error('x'); } });
  await afternoon.run(Date.parse('2026-10-07T09:30:00.000Z'));
  assert.equal(afternoon.row().scheduled_for, '2026-10-08T04:30:00.000Z');
});

test('a follow-up left claimed by a crashed worker is closed as interrupted, never sent again', async () => {
  const stuck = setup({ followups: [{ ...DUE, status: 'claimed', updated_at: iso(NOON - 11 * 60000) }] });
  await stuck.run();
  assert.equal(stuck.sent.length, 0);
  assert.equal(stuck.row().status, 'failed');
  assert.equal(stuck.row().reason, 'interrupted');

  const recent = setup({ followups: [{ ...DUE, status: 'claimed', updated_at: iso(NOON - 2 * 60000) }] });
  await recent.run();
  assert.equal(recent.row().status, 'claimed', 'another copy may still be working on it');
});

test('two copies of the bot running at once send a due follow-up once', async () => {
  const s = setup();
  const [a, b] = await Promise.all([s.run(), s.run()]);
  assert.equal(a.sent + b.sent, 1);
  assert.equal(s.sent.length, 1);
});

test('a customer deleted while the worker runs does not stop the others', async () => {
  const s = setup({ followups: [DUE, { ...DUE, id: 2, customer_id: 'telegram:9', scheduled_for: iso(NOON - 30000) }] });
  s.supabase.tables.customer_leads.push({ ...LEAD, customer_id: 'telegram:9' });
  // telegram:7 asks to be forgotten between the worker finding its follow-up and sending it
  s.supabase.tables.customer_leads.shift();
  assert.equal((await s.run()).sent, 1);
  assert.equal(s.sent[0].chat, 9);
  assert.equal(s.row(1).status, 'suppressed');
  assert.equal(s.row(1).reason, 'lead_deleted');
});

test('after a send the next follow-up is scheduled; when the lead goes dormant the team is told once', async () => {
  const first = setup();
  await first.run();
  const next = first.supabase.tables.lead_followups.find((r) => r.status === 'pending');
  assert.equal(next.scheduled_for, iso(NOON + 24 * 3600000));
  assert.equal(next.attempt_number, 2);
  assert.equal(first.sent.filter((m) => m.chat === 999).length, 0, 'no alert for an ordinary follow-up');

  // this is the second unanswered one in a row: slow down, and tell the team
  const second = setup({ lead: { followup_unanswered: 1 } });
  await second.run();
  assert.equal(second.lead().followup_state, 'dormant');
  const alerts = second.sent.filter((m) => m.chat === 999);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].text, /Asha/);
  assert.match(alerts[0].text, /telegram:7/);
  assert.equal(second.supabase.tables.lead_followups.find((r) => r.status === 'pending').scheduled_for, iso(NOON + 14 * 24 * 3600000));
});

test('the property a follow-up is about is remembered as on screen, so "yes, book it" has something to refer to', async () => {
  const s = setup();
  await s.run();
  assert.deepEqual(s.lead().bot_state.shown, [{ id: 'p1', title: 'Sea View Villa', location: 'ECR, Chennai', priceDisplay: '₹9.5 Cr', photoCount: 0 }]);

  // a follow-up with no property leaves what was on screen alone
  const none = setup({ compose: async () => ({ ...COMPOSED, propertyId: null, shown: [] }) });
  none.lead().bot_state = { shown: [{ id: 'old' }] };
  await none.run();
  assert.deepEqual(none.lead().bot_state.shown, [{ id: 'old' }]);
});

test('after an outage, a follow-up that came due days ago is not sent in the first minute: it is pushed a normal interval on, then sent', async () => {
  const days = (d) => d * 24 * 3600000;
  const s = setup({ followups: [{ ...DUE, id: 901, scheduled_for: iso(NOON - days(5)) }, { ...DUE, id: 902, customer_id: 'telegram:8', scheduled_for: iso(NOON - days(2)) }] });
  s.supabase.tables.customer_leads.push({ ...LEAD, customer_id: 'telegram:8' });
  const result = await s.run();
  assert.equal(result.sent, 1, 'the one only 2 days late is sent');
  assert.equal(s.sent[0].chat, 8);
  assert.equal(s.row(901).status, 'pending', 'the one 5 days late waits');
  assert.equal(s.row(901).reason, 'overdue');
  assert.equal(s.row(901).scheduled_for, iso(NOON + 24 * 3600000));
  // a day on: the late one goes at its new time, and the other lead's own next follow-up is due as well
  assert.equal((await s.run(NOON + 24 * 3600000 + 60000)).sent, 2);
  assert.equal(s.row(901).status, 'dispatched');
  assert.deepEqual(s.sent.map((m) => m.chat).filter((chat) => chat !== 999).sort(), [7, 8, 8], 'three messages to customers (the sales desk alert is not one)');
});

test('an ordinary follow-up waits only while the team owes the customer an answer, not after the team has replied', async () => {
  const owes = setup({ handoffs: [{ id: 5, customer_id: 'telegram:7', status: 'open', kind: 'visit', summary: 'x' }] });
  assert.equal((await owes.run()).sent, 0, 'the team has not answered yet');
  assert.equal(owes.row().reason, 'request_open');

  const replied = setup({ handoffs: [{ id: 5, customer_id: 'telegram:7', status: 'waiting_customer', kind: 'visit', summary: 'x' }] });
  assert.equal((await replied.run()).sent, 1, 'the team has replied and is waiting for the customer: no reason to hold back');
});

test('a follow-up with a photo goes out as the photo with the text as its caption; if the photo cannot be sent, the text still goes', async () => {
  const photo = 'https://example.test/p1/a.jpg';
  const withPhoto = { ...COMPOSED, angle: 'photo_1', photo };

  const ok = setup({ compose: async () => withPhoto });
  const photos = [];
  ok.api.sendPhoto = async (chat, url, options) => { photos.push({ chat, url, options }); return { message_id: 5, chat: { id: chat } }; };
  await ok.run();
  assert.equal(photos.length, 1);
  assert.equal(photos[0].url, photo);
  assert.equal(photos[0].options.caption, COMPOSED.text);
  assert.deepEqual(photos[0].options.reply_markup, COMPOSED.replyMarkup);
  assert.equal(ok.sent.length, 0, 'not sent twice');

  const broken = setup({ compose: async () => withPhoto });
  broken.api.sendPhoto = async () => { throw Object.assign(new Error('wrong file identifier'), { error_code: 400 }); };
  await broken.run();
  assert.equal(broken.sent.length, 1, 'the text goes out instead');
  assert.equal(broken.row().status, 'dispatched');
});

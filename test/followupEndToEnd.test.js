import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { config } from '../src/config.js';
import { upsertLeadMemory } from '../src/leadMemory.js';
import { composerFor, runFollowups, startFollowups } from '../src/telegram/followups.js';
import { recordCustomerTurn } from '../src/telegram/followupSchedule.js';
import { properties } from './fixtures/properties.js';
import { createFakeSupabase } from './helpers/fakeSupabase.js';

process.env.QUIET_LOGS = '1';
const ID = 'telegram:7';
const HOURS = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
const CONFIG = { ...config, ...HOURS, propertiesTable: 'properties', followupConsentVersion: 'f1', followupTeamQuietHours: 24, salesDeskChatId: 999, businessHours: 'Mon to Sat, 10am to 7pm IST', followupIntervalHours: 24, followupDormantAfter: 2, followupDormantDays: 14, followupCloseAfter: 12, followupStaleHours: 72 };
const NOON = new Date('2026-10-07T06:30:00.000Z'); // Wednesday noon in India

async function setup() {
  const supabase = createFakeSupabase({
    properties: properties.map((p) => ({ ...p, created_at: '2026-09-16T10:24:05.290Z' })),
    visit_availability: [{ property_id: 'p04', mode: 'open', rules: [{ days: [6], from: '10:00', to: '13:00' }], note: null }],
    lead_followups: [{ id: 901, customer_id: ID, status: 'pending', scheduled_for: '2026-10-07T06:00:00.000Z', stage_at_schedule: 'interested', attempt_number: 1, is_test: false }]
  });
  await upsertLeadMemory(supabase, { customerId: ID, displayName: 'Asha', preferredLocations: ['OMR'], propertyCategories: ['residential'], bedrooms: 2, budgetMax: 7000000 }, { actor: 'system' });
  Object.assign(supabase.tables.customer_leads[0], { lead_stage: 'interested', followup_state: 'active', followup_consent_version: 'f1', followup_unanswered: 0, created_at: '2026-10-01T05:00:00.000Z' });
  const sent = [];
  const api = { sendMessage: async (chat, text, options) => { sent.push({ chat, text, options }); return { message_id: 1, chat: { id: chat } }; } };
  return { supabase, api, sent };
}

test('a due follow-up goes out written from the real inventory, with its buttons, and the next one is scheduled', async () => {
  const { supabase, api, sent } = await setup();
  const result = await runFollowups({ supabase, api, config: CONFIG, now: NOON, compose: composerFor({ supabase, config: CONFIG }) });

  assert.equal(result.sent, 1);
  const [message] = sent;
  assert.equal(message.chat, 7);
  const parts = message.text.split('\n\n');
  assert.equal(parts.length, 3);
  assert.match(parts[0], /2 BHK homes in OMR under ₹70 L/);
  assert.match(parts[1], /Sat 10 Oct: 10 am to 1 pm/);
  assert.deepEqual(message.options.reply_markup.inline_keyboard.flat().map((b) => b.callback_data), ['action:visit:p04', 'action:fu_later', 'action:fu_stop']);

  const row = supabase.tables.lead_followups.find((r) => r.id === 901);
  assert.equal(row.status, 'dispatched');
  assert.equal(row.content, message.text);
  assert.equal(row.angle, 'site_visit_prompt');
  assert.equal(row.property_id, 'p04');
  const next = supabase.tables.lead_followups.find((r) => r.status === 'pending');
  assert.equal(next.scheduled_for, '2026-10-08T06:30:00.000Z');
  assert.equal(supabase.tables.customer_leads[0].bot_state.shown[0].id, 'p04', '"yes, book it" has something to refer to');
});

test('the next follow-up about the same lead is a different kind, about a different thing', async () => {
  const { supabase, api, sent } = await setup();
  const compose = composerFor({ supabase, config: CONFIG });
  await runFollowups({ supabase, api, config: CONFIG, now: NOON, compose });
  const next = supabase.tables.lead_followups.find((r) => r.status === 'pending');
  // a day later, nobody has answered
  await runFollowups({ supabase, api, config: CONFIG, now: new Date(Date.parse(next.scheduled_for) + 60000), compose });
  const toCustomer = sent.filter((m) => m.chat === 7);
  assert.equal(toCustomer.length, 2);
  assert.notEqual(toCustomer[0].text.split('\n\n')[1], toCustomer[1].text.split('\n\n')[1]);
  assert.notEqual(toCustomer[0].text.split('\n\n')[0], toCustomer[1].text.split('\n\n')[0], 'worded differently');
  assert.doesNotMatch(toCustomer[1].text, /Sat 10 Oct/, 'the visit windows were just told, so a different fact comes next');
  assert.equal(supabase.tables.lead_followups.filter((r) => r.status === 'dispatched').map((r) => r.angle).length, 2);
  assert.equal(sent.filter((m) => m.chat === 999).length, 1, 'two unanswered in a row: the team is told once that the lead has gone quiet');
});

test('the timer is not started while follow-ups are off, and stops when told to', () => {
  const off = startFollowups({ supabase: createFakeSupabase(), api: {}, config: { ...CONFIG, followupConsentVersion: undefined } });
  assert.equal(off, null);
  const stop = startFollowups({ supabase: createFakeSupabase(), api: {}, config: CONFIG, everyMs: 1000000 });
  assert.equal(typeof stop, 'function');
  stop();
});

test('a customer who only ever taps Remind me later is not followed up for ever: the sequence still ends after 12', async () => {
  const supabase = createFakeSupabase({ properties: [], visit_availability: [], lead_followups: [] });
  await upsertLeadMemory(supabase, { customerId: ID, displayName: 'Asha', preferredLocations: ['OMR'], propertyCategories: ['residential'] }, { actor: 'system' });
  Object.assign(supabase.tables.customer_leads[0], { lead_stage: 'interested', followup_state: 'active', followup_consent_version: 'f1', followup_unanswered: 0, created_at: '2026-10-01T05:00:00.000Z' });
  const sentTo = [];
  const api = { sendMessage: async (chat, text) => { sentTo.push(chat); return { message_id: 1, chat: { id: chat } }; } };
  const compose = async () => ({ text: 'a follow-up', angle: 'fixed_template', propertyId: null, shown: [], replyMarkup: undefined });
  const config = { ...CONFIG, followupLaterHours: 48, followupCloseAfter: 12, followupDormantAfter: 2 };

  let now = NOON.getTime();
  await recordCustomerTurn({ supabase, customerId: ID, intent: { type: 'none' }, now: new Date(now), config });
  for (let i = 0; i < 40; i += 1) {
    const due = supabase.tables.lead_followups.filter((r) => r.status === 'pending').sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))[0];
    if (!due) break;
    now = Date.parse(due.scheduled_for) + 1000;
    const before = sentTo.length;
    await runFollowups({ supabase, api, config, now: new Date(now), compose });
    // each time one arrives, they tap Remind me later
    if (sentTo.length > before) {
      await recordCustomerTurn({ supabase, customerId: ID, intent: { type: 'time', at: new Date(now + 48 * 3600000).toISOString() }, now: new Date(now + 5000), config, engaged: false });
    }
  }
  assert.equal(sentTo.filter((chat) => chat === 7).length, 12, 'twelve follow-ups, then it stops');
  assert.equal(supabase.tables.customer_leads[0].followup_state, 'closed_unresponsive');
  assert.equal(supabase.tables.lead_followups.filter((r) => r.status === 'pending').length, 0);
});

test('the built-in cadence is daily for 14 days, then weekly, ending after 24 follow-ups (checked with no settings from anyone\'s .env)', async () => {
  const defaults = JSON.parse(execFileSync('node', ['-e', "import('./src/config.js').then((m) => console.log(JSON.stringify([m.config.followupIntervalHours, m.config.followupDormantAfter, m.config.followupDormantDays, m.config.followupCloseAfter])))"], {
    cwd: new URL('..', import.meta.url).pathname, env: { PATH: process.env.PATH, DOTENV_CONFIG_PATH: '/nonexistent' }, encoding: 'utf8'
  }));
  assert.deepEqual(defaults, [24, 14, 7, 24]);

  // and followed through, for a customer who never replies: day 1 to 14 daily, then every 7 days, 24 in all
  const [interval, dormantAfter, dormantDays, closeAfter] = defaults;
  const supabase = createFakeSupabase({ properties: [], visit_availability: [], lead_followups: [] });
  await upsertLeadMemory(supabase, { customerId: ID, displayName: 'Asha', preferredLocations: ['OMR'], propertyCategories: ['residential'] }, { actor: 'system' });
  Object.assign(supabase.tables.customer_leads[0], { lead_stage: 'interested', followup_state: 'active', followup_consent_version: 'f1', followup_unanswered: 0, created_at: '2026-10-01T05:00:00.000Z' });
  const days = [];
  const api = { sendMessage: async (chat) => { if (chat === 7) days.push(chat); return { message_id: 1, chat: { id: chat } }; } };
  const compose = async () => ({ text: 'a follow-up', angle: 'fixed_template', propertyId: null, shown: [], replyMarkup: undefined });
  const config = { ...CONFIG, followupIntervalHours: interval, followupDormantAfter: dormantAfter, followupDormantDays: dormantDays, followupCloseAfter: closeAfter, followupStaleHours: 100000 };
  const start = NOON.getTime();
  await recordCustomerTurn({ supabase, customerId: ID, intent: { type: 'none' }, now: new Date(start), config });
  const when = [];
  for (let i = 0; i < 60; i += 1) {
    const due = supabase.tables.lead_followups.filter((r) => r.status === 'pending').sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))[0];
    if (!due) break;
    const now = Date.parse(due.scheduled_for) + 1000;
    const before = days.length;
    await runFollowups({ supabase, api, config, now: new Date(now), compose });
    if (days.length > before) when.push(Math.round((now - start) / 86400000));
  }
  assert.equal(when.length, 24);
  // the business days are Monday to Saturday, so a send that falls on a Sunday moves to Monday: the first 14 are one a day
  // apart, or two across a Sunday, and never on a Sunday
  const gaps = when.slice(0, 14).map((d, i) => d - (i ? when[i - 1] : 0));
  assert.ok(gaps.every((g) => g === 1 || g === 2), `daily for the first 14: ${when.slice(0, 14)}`);
  assert.equal(gaps.filter((g) => g === 2).length, 2, 'only the two Sundays are skipped');
  const weekly = when.slice(14).map((d, i) => d - when[13 + i]);
  assert.ok(weekly.every((g) => g >= 7 && g <= 8), `then once a week: ${weekly}`);
  assert.equal(supabase.tables.customer_leads[0].followup_state, 'closed_unresponsive');
});

// Sends one follow-up now to a test lead (your own Telegram account), so you can see what a customer sees.
//
//   node scripts/try-followup.js <telegram id> --dry      write the message and print it; nothing is sent or saved
//   node scripts/try-followup.js <telegram id>            send it now
//   node scripts/try-followup.js <telegram id> --agree    also record that this account agreed to follow-ups
//
// Only test leads are accepted: this is a way to try the feature on yourself, never to message a customer. Business hours
// are ignored, as if the clock were inside them. Everything else is checked as usual: stage, consent, an open request.
// Needs FOLLOWUP_CONSENT_VERSION set and sql/009_followups.sql run.
import 'dotenv/config';
import { Api } from 'grammy';
import { nextOpening } from '../src/businessHours.js';
import { config } from '../src/config.js';
import { createSupabaseClient } from '../src/supabase.js';
import { composeFollowup } from '../src/telegram/followupCompose.js';
import { composerFor, runFollowups } from '../src/telegram/followups.js';

const [idArg, ...flags] = process.argv.slice(2);
const dry = flags.includes('--dry');
const agree = flags.includes('--agree');
const fail = (message) => { console.error(message); process.exit(1); };

if (!/^\d+$/.test(idArg ?? '')) fail('Usage: node scripts/try-followup.js <telegram id> [--dry] [--agree]');
if (!config.followupConsentVersion) fail('FOLLOWUP_CONSENT_VERSION is not set, so follow-ups are off. Set it in .env (for example followups-1) and run again.');
const supabase = createSupabaseClient();
if (!supabase) fail('Supabase is not configured.');

const customerId = `telegram:${idArg}`;
const { data: lead, error } = await supabase.from('customer_leads').select('*').eq('customer_id', customerId).maybeSingle();
if (error) fail(`Could not read the lead: ${error.message}`);
if (!lead) fail(`No lead ${customerId}. Message the bot from that account first.`);
if (!lead.is_test) fail(`${customerId} is a real lead. This script only sends to test leads.`);
if (lead.lead_stage !== 'interested') fail(`The lead is at "${lead.lead_stage}". Follow-ups go to "interested" leads: tell the bot what you are looking for first.`);

const tableCheck = await supabase.from('lead_followups').select('id').limit(1);
if (tableCheck.error) fail(`The lead_followups table is not usable (${tableCheck.error.message}). Run sql/009_followups.sql in the Supabase SQL editor.`);

if (lead.followup_consent_version !== config.followupConsentVersion) {
  if (!agree) fail('This account has not agreed to follow-ups. Reply Yes when the bot asks, or run again with --agree.');
  if (!dry) {
    await supabase.from('customer_leads').update({ followup_consent_version: config.followupConsentVersion, followup_consent_at: new Date().toISOString(), followup_state: 'active' }).eq('customer_id', customerId);
    console.log('Recorded agreement to follow-ups for this account.');
  }
}

const now = nextOpening(new Date(), config);
if (now.getTime() !== Math.ceil(Date.now() / 60000) * 60000 && now.getTime() > Date.now() + 1000) console.log(`The business is closed now; using ${now.toISOString()} as the clock.`);

if (dry) {
  const message = await composeFollowup({ supabase, config, followup: { customer_id: customerId, attempt_number: (lead.followup_unanswered ?? 0) + 1 }, now });
  if (!message) fail('Nothing to write for this lead.');
  console.log(`\n[${message.angle}${message.propertyId ? ` · ${message.propertyId}` : ''}]\n\n${message.text}\n\nButtons: ${message.replyMarkup.inline_keyboard.flat().map((b) => b.text).join('  |  ')}\n\n(dry run: nothing was sent or saved)`);
  process.exit(0);
}

const { data: rows, error: insertError } = await supabase
  .from('lead_followups')
  .insert({ customer_id: customerId, status: 'pending', scheduled_for: new Date(now.getTime() - 60000).toISOString(), stage_at_schedule: lead.lead_stage, attempt_number: (lead.followup_unanswered ?? 0) + 1, is_test: true })
  .select('*');
if (insertError) fail(`Could not schedule it: ${insertError.message}`);

// Test leads are suppressed unless allowed; this script is the owner allowing it for one run.
const runConfig = { ...config, followupAllowTestLeads: true };
const result = await runFollowups({ supabase, api: new Api(config.telegramBotToken), config: runConfig, now, compose: composerFor({ supabase, config: runConfig }) });

const { data: after } = await supabase.from('lead_followups').select('status,reason,content,angle').eq('id', rows[0].id).maybeSingle();
if (result.sent) console.log(`Sent (${after.angle}). Check Telegram.`);
else console.log(`Not sent: ${after?.status}${after?.reason ? ` (${after.reason})` : ''}. ${after?.reason === 'customer_just_wrote' ? 'You wrote in the last minute; try again shortly.' : after?.reason === 'request_open' ? 'A request for the team is open on this lead; resolve it first.' : ''}`);

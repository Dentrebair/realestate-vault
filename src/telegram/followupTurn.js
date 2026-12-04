// What a customer's message means for follow-ups. Used by the message pipeline; see followupSchedule.js and followupTiming.js.
//
// Off until FOLLOWUP_CONSENT_VERSION is set: the bot then behaves exactly as it did before follow-ups existed.
// Nothing here may break a customer's turn, so every failure is logged and swallowed (including a missing table before sql/009).
import { setBotState, setStage } from '../leadMemory.js';
import { followupConsentKeyboard } from './cards.js';
import { nowIn, prettyWhen } from '../visitSlots.js';
import { FOLLOWUP_AGREED, FOLLOWUP_ASK_WHEN, FOLLOWUP_CLARIFY, FOLLOWUP_NEED_REQUIREMENTS, FOLLOWUP_NOT_ON, FOLLOWUP_OPTED_OUT, FOLLOWUP_SWITCHED_OFF, NO_LONGER_AVAILABLE, followupPassedToTeam, followupAsk, followupNoted } from './copy.js';
import { recordCustomerTurn } from './followupSchedule.js';
import { readFollowupIntent } from './followupTiming.js';
import { FOLLOWUP_STAGES } from '../followupState.js';
import { saveMessage } from './history.js';
import { raiseHandoff } from './handoff.js';
import { log } from './log.js';

// A message that asks to see properties is more than a time, whatever number it contains ("5 PM" is not a budget).
const ASKS_FOR_PROPERTIES = /\b(show|find|search|looking for|look for|i need|i want|give me|suggest|bhk|bedrooms?|lakhs?|crores?|cr)\b/i;

export const followupsEnabled = (config) => Boolean(config.followupConsentVersion);

export function startFollowupTurn({ supabase, config, now = () => new Date(), customerId }) {
  const enabled = followupsEnabled(config);
  const turn = { enabled, intent: { type: 'none' }, recorded: false };
  const guarded = async (what, work, fallback) => {
    try { return await work(); } catch (error) { log('followup_turn_failed', { customerId, what, error: error.message }, 'error'); return fallback; }
  };

  // The line that confirms a time, with the time it will really go.
  const noted = async (followup) => followupNoted(whenText(followup, config));

  // The moment the customer writes, whatever was waiting to be sent is cancelled, so it cannot cross with this conversation.
  turn.begin = () => enabled
    ? guarded('cancel', async () => {
        const { error } = await supabase.from('lead_followups').update({ status: 'cancelled_by_interaction', reason: 'customer_wrote', updated_at: now().toISOString() }).eq('customer_id', customerId).eq('status', 'pending');
        if (error) throw error;
      })
    : undefined;

  turn.read = (text, deps) => (enabled ? guarded('read', () => readFollowupIntent({ text, now: now(), config, deps: deps.agent }), { type: 'none' }) : { type: 'none' });

  turn.record = (intent, options = {}) => {
    turn.recorded = true;
    return guarded('record', () => recordCustomerTurn({ supabase, customerId, intent, now: now(), config, ...options }), { scheduled: null, clarify: false, optedOut: false });
  };

  // Stopping and "later today" are answered here, with fixed wording. A time is confirmed here when the message was only that.
  // Returns true when the customer has been answered and the normal handling should not run.
  turn.handle = async (ctx, { text, intent, lead = null, deps = null }) => {
    if (!enabled) return false;
    const answer = async (reply) => {
      await saveMessage(supabase, customerId, 'user', text);
      await ctx.reply(reply);
      await saveMessage(supabase, customerId, 'assistant', reply);
      return true;
    };

    if (intent.type === 'opt_out') {
      const result = await turn.record(intent);
      if (!result.optedOut) return false;
      await setStage(supabase, customerId, 'not_interested', { actor: 'model', reason: 'asked us to stop messaging' }).catch((error) => log('stage_failed', { customerId, error: error.message }, 'error'));
      return answer(FOLLOWUP_OPTED_OUT);
    }
    if (intent.type === 'ambiguous') {
      const result = await turn.record(intent);
      // "Later today" gets the fixed question about today. A time we could not work out ("next month", "later") asks for a day and time.
      return result.clarify ? answer(intent.unparsed ? FOLLOWUP_ASK_WHEN : FOLLOWUP_CLARIFY) : false;
    }
    if (intent.type === 'time') {
      const plain = text.trim().split(/\s+/).length <= 12 && !text.includes('?') && !ASKS_FOR_PROPERTIES.test(text);
      if (!plain) { turn.intent = intent; return false; } // answered as usual; the time is confirmed after
      const result = await turn.record(intent);
      if (result.scheduled?.requested_by_customer) return answer(await noted(result.scheduled));
      return result.blocked ? blockedReply(result.blocked, { intent, lead, deps, answer }) : false;
    }
    return false;
  };

  // The Remind me later button: the next follow-up moves out by a fixed time, with no model involved.
  turn.later = async (ctx) => {
    if (!enabled) return { text: NO_LONGER_AVAILABLE };
    const at = new Date(now().getTime() + config.followupLaterHours * 3600000);
    // Postponing is not engaging: only the next follow-up moves, so a customer who only ever taps this still reaches the end of the sequence.
    const result = await turn.record({ type: 'time', at: at.toISOString() }, { engaged: false });
    if (!result.scheduled) {
      if (result.blocked === 'stopped') { await ctx.reply(FOLLOWUP_SWITCHED_OFF); return { text: 'Follow-ups are off' }; }
      return { text: 'Noted' };
    }
    const reply = await noted(result.scheduled);
    await ctx.reply(reply);
    await saveMessage(supabase, customerId, 'assistant', reply).catch(() => {});
    return { text: 'Reminder set' };
  };

  // The Not looking anymore button. It always works, even if follow-ups were switched off after the message was sent.
  turn.stop = async (ctx) => {
    const result = await turn.record({ type: 'opt_out' });
    if (!result.optedOut) return { text: 'Something went wrong. Please try again.' };
    await setStage(supabase, customerId, 'not_interested', { actor: 'button', reason: 'tapped Not looking anymore' }).catch((error) => log('stage_failed', { customerId, error: error.message }, 'error'));
    await ctx.reply(FOLLOWUP_OPTED_OUT);
    await saveMessage(supabase, customerId, 'assistant', FOLLOWUP_OPTED_OUT).catch(() => {});
    return { text: 'Follow-ups stopped' };
  };

  // Nothing is ever sent without a Yes. A customer who is interested, negotiating or ready for a visit is asked once, in plain words, with two buttons.
  turn.askConsent = async (ctx) => {
    if (!enabled) return;
    await guarded('ask', async () => {
      const { data: lead, error } = await supabase.from('customer_leads').select('*').eq('customer_id', customerId).maybeSingle();
      if (error) throw error;
      const state = lead?.bot_state ?? {};
      const shouldAsk = lead && FOLLOWUP_STAGES.includes(lead.lead_stage) && !lead.followup_consent_version && lead.followup_state !== 'opted_out' && !lead.followup_paused && !state.followupAsked && !state.pendingVisit;
      if (!shouldAsk) return;
      await setBotState(supabase, customerId, { followupAsked: now().toISOString() });
      await ctx.reply(followupAsk(config), { reply_markup: followupConsentKeyboard() });
    });
  };

  // They tapped Yes: their agreement is recorded with the version and the time, and the first follow-up is scheduled.
  turn.accept = async (ctx) => {
    if (!enabled) return { text: NO_LONGER_AVAILABLE };
    const { error } = await supabase.from('customer_leads').update({ followup_consent_version: config.followupConsentVersion, followup_consent_at: now().toISOString(), followup_state: 'active' }).eq('customer_id', customerId);
    if (error) throw error;
    await turn.record({ type: 'none' });
    await ctx.reply(FOLLOWUP_AGREED);
    await saveMessage(supabase, customerId, 'assistant', FOLLOWUP_AGREED).catch(() => {});
    return { text: 'Thank you' };
  };

  // They tapped No thanks: no follow-ups, ever, unless a person resets it. Their stage is left alone.
  turn.decline = async (ctx) => {
    const result = await turn.record({ type: 'opt_out' });
    if (!result.optedOut) return { text: 'Something went wrong. Please try again.' };
    await ctx.reply(FOLLOWUP_OPTED_OUT);
    await saveMessage(supabase, customerId, 'assistant', FOLLOWUP_OPTED_OUT).catch(() => {});
    return { text: 'Okay' };
  };

  // After the turn: schedule from the lead's final stage (the agent may only have made them interested just now).
  turn.end = async (ctx) => {
    if (!enabled || turn.recorded) return;
    const result = await turn.record(turn.intent);
    if (result.scheduled?.requested_by_customer) {
      await ctx.reply(await noted(result.scheduled)).catch((error) => log('followup_confirm_failed', { customerId, error: error.message }, 'error'));
    }
    await turn.askConsent(ctx);
  };

  return turn;
}

// They asked to be messaged at a time, and follow-ups cannot do that for them. Say why, and where the team owns the conversation,
// pass the time on: that is almost certainly what someone who has just asked to visit means. Never say it was passed on unless it was.
async function blockedReply(why, { intent, lead, deps, answer }) {
  if (why === 'not_agreed') return answer(FOLLOWUP_NOT_ON);
  if (why === 'stopped') return answer(FOLLOWUP_SWITCHED_OFF);
  if (why === 'new') return answer(FOLLOWUP_NEED_REQUIREMENTS);
  if (why !== 'team' || !lead || !deps) return false;

  const { date, time } = nowIn(new Date(intent.at), deps.config.businessTimeZone);
  const when = prettyWhen(date, time);
  const raised = await raiseHandoff({ deps, lead, kind: 'callback', summary: `Asked to be contacted on ${when}` })
    .catch((error) => { log('handoff_failed', { customerId: lead.customerId, error: error.message }, 'error'); return null; });
  return raised && (raised.handoff || raised.alerted) ? answer(followupPassedToTeam(when)) : false;
}

// The time promised is the time it will really go, which can be later than asked if that was outside business hours.
export function whenText(followup, config) {
  const { date, time } = nowIn(new Date(followup.scheduled_for), config.businessTimeZone);
  return prettyWhen(date, time);
}

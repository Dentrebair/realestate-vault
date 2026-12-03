// Sends the follow-ups that have come due. See sql/009_followups.sql and src/followupGuard.js.
//
// A row is claimed first, with one conditional update, so two copies of the bot never act on the same follow-up.
// Then the guard decides: send it, put it off, cancel it, or suppress it. Nothing here writes the message itself:
// `compose` does, and returns { text, angle, propertyId, replyMarkup }.
//
// A message that may have been sent is never sent twice: a row left claimed by a crashed worker is closed, not retried.
import { nextOpening } from '../businessHours.js';
import { decideDispatch } from '../followupGuard.js';
import { teamOwesAnswer } from '../handoff.js';
import { recordEvent, setBotState } from '../leadMemory.js';
import { composeFollowup } from './followupCompose.js';
import { followupsEnabled } from './followupTurn.js';
import { scheduleAfterNudge } from './followupSchedule.js';
import { escapeHtml as esc } from './html.js';
import { saveMessage } from './history.js';
import { log } from './log.js';
import { rememberShown } from './present.js';
import { notifySales } from './sales.js';

const BATCH = 50;
const CLAIM_TIMEOUT_MINUTES = 10;
const COMPOSE_RETRY_HOURS = 4;

export async function runFollowups({ supabase, api, config, now = new Date(), compose }) {
  const result = { sent: 0 };
  const nowIso = now.toISOString();
  const update = async (id, patch) => {
    const { error } = await supabase.from('lead_followups').update({ ...patch, updated_at: nowIso }).eq('id', id);
    if (error) throw error;
  };

  await supabase.from('lead_followups').update({ status: 'failed', reason: 'interrupted', updated_at: nowIso }).eq('status', 'claimed').lt('updated_at', new Date(now.getTime() - CLAIM_TIMEOUT_MINUTES * 60000).toISOString());

  const { data: due, error } = await supabase.from('lead_followups').select('*').eq('status', 'pending').lte('scheduled_for', nowIso).order('scheduled_for', { ascending: true }).limit(BATCH);
  if (error) throw error;

  for (const candidate of due) {
    const { data: claimed, error: claimError } = await supabase.from('lead_followups').update({ status: 'claimed', updated_at: nowIso }).eq('id', candidate.id).eq('status', 'pending').select('*');
    if (claimError) throw claimError;
    if (!claimed?.length) continue; // another copy took it
    const followup = claimed[0];

    const { data: lead, error: leadError } = await supabase.from('customer_leads').select('*').eq('customer_id', followup.customer_id).maybeSingle();
    if (leadError) throw leadError;
    if (!lead) { await update(followup.id, { status: 'suppressed', reason: 'lead_deleted' }); continue; } // forgotten while we worked

    const facts = await loadFacts(supabase, followup.customer_id);
    const decision = decideDispatch({ lead, followup, facts, now, config });
    if (decision.action === 'suppress') { await update(followup.id, { status: 'suppressed', reason: decision.reason }); continue; }
    if (decision.action === 'cancel') { await update(followup.id, { status: 'cancelled_by_interaction', reason: decision.reason }); continue; }
    if (decision.action === 'defer') { await update(followup.id, { status: 'pending', scheduled_for: decision.until, reason: decision.reason }); continue; }

    const message = await writeMessage(compose, { lead, followup, now });
    if (!message) {
      const retryAt = nextOpening(new Date(now.getTime() + COMPOSE_RETRY_HOURS * 3600000), config);
      await update(followup.id, { status: 'pending', scheduled_for: retryAt.toISOString(), reason: 'compose_failed' });
      continue;
    }

    if (message.skip) { // nothing new to say: wait a day, and this does not count as a follow-up
      const again = nextOpening(new Date(now.getTime() + (config.followupIntervalHours ?? 24) * 3600000), config);
      await update(followup.id, { status: 'pending', scheduled_for: again.toISOString(), reason: message.skip });
      continue;
    }

    const chatId = Number(/^telegram:(\d+)$/.exec(followup.customer_id)[1]);
    try {
      let sentPhoto = false;
      if (message.photo) {
        try { await api.sendPhoto(chatId, message.photo, { caption: message.text, reply_markup: message.replyMarkup }); sentPhoto = true; }
        catch (photoError) { if (photoError?.error_code === 403) throw photoError; log('followup_photo_failed', { followupId: followup.id, error: photoError?.description ?? photoError?.message }, 'error'); }
      }
      if (!sentPhoto) await api.sendMessage(chatId, message.text, { reply_markup: message.replyMarkup });
    } catch (error) {
      const blocked = error?.error_code === 403;
      log('followup_send_failed', { followupId: followup.id, blocked, error: error?.description ?? error?.message }, 'error');
      await update(followup.id, { status: 'failed', reason: blocked ? 'blocked_bot' : 'send_failed' });
      if (blocked) await supabase.from('customer_leads').update({ followup_blocked_at: nowIso }).eq('customer_id', followup.customer_id);
      continue;
    }

    await update(followup.id, { status: 'dispatched', executed_at: nowIso, content: message.text, angle: message.angle, property_id: message.propertyId ?? null });
    await supabase.from('customer_leads').update({ followup_unanswered: (lead.followup_unanswered ?? 0) + 1, followup_last_angle: message.angle }).eq('customer_id', followup.customer_id);
    await recordEvent(supabase, followup.customer_id, 'followup_sent', { propertyId: message.propertyId, note: `follow-up #${followup.attempt_number}`, payload: { followupId: followup.id, angle: message.angle } });
    await saveMessage(supabase, followup.customer_id, 'assistant', message.text, { followup: true, shown: (message.shown ?? []).map((v) => v.id) });
    // The property it was about is now on screen, so "yes, book it" or "the second one" has something to refer to.
    if (message.shown?.length) await setBotState(supabase, followup.customer_id, { shown: rememberShown(message.shown) }).catch((error) => log('followup_state_failed', { followupId: followup.id, error: error.message }, 'error'));
    result.sent++;

    const next = await scheduleAfterNudge({ supabase, customerId: followup.customer_id, now, config });
    if (next.becameDormant) {
      await notifySales(api, config.salesDeskChatId, `${lead.is_test ? '[TEST] ' : ''}😴 <b>Lead gone quiet</b>\n${esc(lead.display_name ?? 'Unknown')} · ${esc(lead.customer_id)}\n${config.followupDormantAfter} follow-ups in a row went unanswered. They now get one every ${config.followupDormantDays} days.`);
    }
  }
  return result;
}

// A message that could not be written, or came back empty, is not sent: broken text never reaches a customer.
async function writeMessage(compose, input) {
  try {
    const message = await compose(input);
    return typeof message?.text === 'string' && message.text.trim() ? message : null;
  } catch (error) {
    log('followup_compose_failed', { followupId: input.followup.id, error: error?.message }, 'error');
    return null;
  }
}

// What the guard needs to know about the customer right now.
async function loadFacts(supabase, customerId) {
  const { data: chat, error } = await supabase.from('chat_messages').select('role,meta,created_at').eq('customer_id', customerId).order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  const { data: nudges, error: nudgeError } = await supabase.from('lead_followups').select('executed_at').eq('customer_id', customerId).eq('status', 'dispatched').order('executed_at', { ascending: false }).limit(1);
  if (nudgeError) throw nudgeError;
  return {
    // Only while the team owes an answer: once it has replied and the customer goes quiet, following up is no longer piling on.
    openRequest: await teamOwesAnswer(supabase, customerId),
    lastInboundAt: chat.find((m) => m.role === 'user')?.created_at ?? null,
    lastTeamReplyAt: chat.find((m) => m.role === 'assistant' && m.meta?.team)?.created_at ?? null,
    lastNudgeAt: nudges[0]?.executed_at ?? null
  };
}

// The message writer the bot uses: each follow-up is written from the customer's saved criteria and the live inventory.
export const composerFor = ({ supabase, config }) => ({ followup, now }) => composeFollowup({ supabase, config, followup, now });

// Runs the worker every 15 seconds, so a follow-up goes out within about that long of its time. Off until FOLLOWUP_CONSENT_VERSION is set. Safe with more than one copy of the bot,
// because each follow-up is claimed before it is touched.
export function startFollowups({ supabase, api, config, everyMs = 15 * 1000 }) {
  if (!followupsEnabled(config)) return null;
  const compose = composerFor({ supabase, config });
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const result = await runFollowups({ supabase, api, config, compose });
      if (result.sent) log('followups_sent', result);
    } catch (error) {
      log('followups_failed', { error: error.message }, 'error');
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

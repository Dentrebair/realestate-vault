// Did the customer say when they want to hear from us again, or ask us to stop?
//
// Two jobs, kept apart on purpose:
//   the model reads what the message MEANS: a request to be contacted at some time, "later today" with no time, a request to
//   stop, or nothing about timing at all;
//   code works out WHEN (timeParser.js). Dates and times are arithmetic, and a model gave different answers to the same message.
// If the model says it is a request for a time but the code cannot work one out, the customer is asked. Nothing is guessed.
//
// The result is the intent the scheduler takes (see followupSchedule.js): { type: 'none' }, { type: 'time', at },
// { type: 'ambiguous', unparsed? } or { type: 'opt_out' }.
import { parseWhen } from './timeParser.js';

const TIMEOUT_MS = 4000;
const KINDS = ['none', 'time', 'ambiguous', 'opt_out'];

// Words that mean a message might be about timing or stopping. Anything else never costs a model call. Broad on purpose:
// a false alarm costs one cheap call, a miss costs a customer who asked to stop.
const TIMING_TALK = new RegExp(
  [
    "\\d{1,2}(:\\d\\d)?\\s*(a\\.?m|p\\.?m)\\b", "\\bo'?clock\\b", "\\bat\\s+\\d{1,2}\\b",
    '\\b(today|tonight|tomorrow|tmrw|later|morning|afternoon|evening|night|weekend|busy|meeting|driving)\\b',
    '\\bnext\\s+(week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b',
    '\\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b',
    '\\b(in|after|within)\\s+(an?|half an?|\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(minutes?|mins?|hours?|hrs?|days?|weeks?)\\b',
    '\\b(call|ping|message|text|contact|remind|reach)\\s+me\\b', '\\b(get|check)\\s+back\\b', '\\bfollow\\s*up\\b',
    '\\b(stop|unsubscribe|not interested|no longer|any more|anymore|leave me alone)\\b',
    "\\b(don'?t|do not|dont)\\s+(message|contact|text|call|send|disturb)\\b",
    '\\b(naalai\\w*|inniki|indru|apram|appuram|kaalai|maalai|sayangalam|vendam|venam)\\b'
  ].join('|'),
  'i'
);

// Unmistakable requests to stop are honoured without asking the model, so they work when it is down.
const PLAIN_STOP = /^\s*(stop|unsubscribe|stop it|stop messaging( me)?|stop texting( me)?|don'?t message( me)?( again)?|do not message( me)?( again)?)\s*[.!]*\s*$/i;

// Returns 'none', 'time', 'ambiguous' or 'opt_out', or null when the model cannot be reached or answers with something unusable.
async function classify({ text, deps }) {
  if (!deps?.generate || !deps?.model) return null;
  try {
    const result = await deps.generate({
      model: deps.model,
      providerOptions: deps.providerOptions,
      ...(deps.temperature !== undefined ? { temperature: deps.temperature } : {}),
      instructions:
        'A real-estate customer in Chennai is chatting with an assistant that follows up with them. Decide whether their message says WHEN to contact them again, or asks us to stop. ' +
        'They may write in English, Tamil, or Tamil in English letters.\n' +
        'Reply with JSON only: {"kind": "none"|"time"|"ambiguous"|"opt_out"}\n' +
        'kind "time": they ask to be messaged or called at a time, day or part of the day. "ambiguous": they ask to be contacted later TODAY, or say they are busy now, without giving a time. ' +
        '"opt_out": they want no more messages (stop, unsubscribe, do not message me, I am not looking any more). ' +
        'Otherwise "none". It is "none" when they say when THEY can visit or see a property (for example "I can visit on Saturday at 10 am"), when they dislike one property or ask for different ones, ' +
        'and when they ask a question that merely mentions a time or place (for example "how far is the bus stop", "does it have parking"). Only a request about when WE should contact THEM counts.',
      prompt: String(text).slice(0, 300),
      abortSignal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const raw = result.text ?? '';
    const kind = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)).kind;
    return KINDS.includes(kind) ? kind : null;
  } catch {
    return null;
  }
}

export async function readFollowupIntent({ text, now, config, deps }) {
  if (PLAIN_STOP.test(text)) return { type: 'opt_out' };
  if (!TIMING_TALK.test(text)) return { type: 'none' };

  const kind = await classify({ text, deps });
  if (kind === 'opt_out') return { type: 'opt_out' };
  if (kind === 'ambiguous') return { type: 'ambiguous' };
  if (kind === 'time') {
    const when = parseWhen(text, { now, config });
    return when ? { type: 'time', at: when.at.toISOString() } : { type: 'ambiguous', unparsed: true };
  }
  return { type: 'none' };
}

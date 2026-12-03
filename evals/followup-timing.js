// Does the model read "when to contact me, or stop" correctly? Real model, fixed clock: Thursday 8 Oct 2026, 11:00 in India.
//   npm run eval:followup-timing
import 'dotenv/config';
import { generateText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { config } from '../src/config.js';
import { readFollowupIntent } from '../src/telegram/followupTiming.js';

const NOW = new Date('2026-10-08T05:30:00.000Z');
// A second clock, 3:47 pm, for times that are still ahead later the same day (the model once dated these as tomorrow).
const AFTERNOON = new Date('2026-10-08T10:17:36.000Z');
const deps = { generate: generateText, model: createOpenAI({ apiKey: config.openaiApiKey })('gpt-5-mini'), providerOptions: { openai: { reasoningEffort: 'minimal' } } };

const time = (at) => ({ type: 'time', at });
const NONE = { type: 'none' };
const AMBIGUOUS = { type: 'ambiguous' };
const OPT_OUT = { type: 'opt_out' };

const cases = [
  ['message me at 5 PM', time('2026-10-08T11:30:00.000Z')],
  ['call me at 4:30 pm today', time('2026-10-08T11:00:00.000Z')],
  ['ping me tomorrow evening', time('2026-10-09T11:30:00.000Z')],
  ['message me in the morning', time('2026-10-09T04:30:00.000Z')],
  ['ping me at 10 am', time('2026-10-09T04:30:00.000Z')],
  ['check back next monday', time('2026-10-12T04:30:00.000Z')],
  ['call me saturday afternoon', time('2026-10-10T08:30:00.000Z')],
  ['inniki maalai 6 manikku call pannunga', time('2026-10-08T12:30:00.000Z')],
  ['naalaiku kaalai message pannunga', time('2026-10-09T04:30:00.000Z')],
  ['busy right now, check back later', AMBIGUOUS],
  ['I am in a meeting, talk later today', AMBIGUOUS],
  ['call me later', AMBIGUOUS],
  ['stop', OPT_OUT],
  ['please stop sending me messages', OPT_OUT],
  ["I'm not interested anymore", OPT_OUT],
  ["don't contact me", OPT_OUT],
  ['unsubscribe me', OPT_OUT],
  ['vendam, message pannadheenga', OPT_OUT],
  ['not interested in this one, show me something in ECR', NONE],
  ['I can visit on Saturday at 10 am', NONE],
  ['how far is the bus stop from this flat?', NONE],
  ['what time does your office open?', NONE],
  ['thanks, I will think about it', NONE],
  ['is it ready to move in by next month?', NONE],
  ['show me 3 BHK in OMR under 1.5 Cr', NONE],
  ['is the evening sun good in the living room?', NONE],
  ['call me in 30 minutes', time('2026-10-08T06:00:00.000Z')],
  ['message me after 5', time('2026-10-08T11:30:00.000Z')],
  ['ping me next friday evening', time('2026-10-09T11:30:00.000Z')],
  ['call me on 12 Oct at 4 pm', time('2026-10-12T10:30:00.000Z')],
  ['message me at 3:49 PM', time('2026-10-08T10:19:00.000Z'), AFTERNOON],
  ['message me at 3:49 PM', time('2026-10-08T10:19:00.000Z'), AFTERNOON],
  ['ping me at 5 pm', time('2026-10-08T11:30:00.000Z'), AFTERNOON],
  ['call me at 3 PM', time('2026-10-09T09:30:00.000Z'), AFTERNOON]
];

let ok = 0;
for (const [text, want, clock] of cases) {
  const got = await readFollowupIntent({ text, now: clock ?? NOW, config, deps });
  if (JSON.stringify(got) === JSON.stringify(want)) ok += 1;
  else console.log(`MISS "${text}": wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
console.log(`${ok} of ${cases.length}`);
process.exit(ok >= cases.length - 2 ? 0 : 1);

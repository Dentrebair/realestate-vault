import assert from 'node:assert/strict';
import test from 'node:test';
import { readFollowupIntent } from '../src/telegram/followupTiming.js';

const CONFIG = { businessDays: [1, 2, 3, 4, 5, 6], businessOpenHour: 10, businessCloseHour: 19, businessTimeZone: 'Asia/Kolkata' };
const WED_NOON = new Date('2026-10-07T06:30:00.000Z'); // Wednesday 12:00 in India
const WED_347PM = new Date('2026-10-07T10:17:36.000Z'); // 3:47 pm, when "at 3:49 PM" was once dated tomorrow

// A stand-in for the model. It is only asked what a message means, so it answers with a kind. Anything else it adds,
// such as a date it made up, must make no difference.
function model(answer) {
  const calls = [];
  const deps = {
    model: 'stub',
    generate: async (call) => {
      calls.push(call);
      if (answer instanceof Error) throw answer;
      return { text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
    }
  };
  return { deps, calls };
}
const read = (text, answer, now = WED_NOON) => {
  const m = model(answer);
  return readFollowupIntent({ text, now, config: CONFIG, deps: m.deps }).then((intent) => ({ intent, calls: m.calls }));
};
const intentOf = (text, answer, now) => read(text, answer, now).then((r) => r.intent);

test('a request for a time becomes exactly that moment, worked out by code from the words', async () => {
  assert.deepEqual(await intentOf('message me at 5 PM', { kind: 'time' }), { type: 'time', at: '2026-10-07T11:30:00.000Z' });
  assert.deepEqual(await intentOf('ping me tomorrow evening', { kind: 'time' }), { type: 'time', at: '2026-10-08T11:30:00.000Z' });
  assert.deepEqual(await intentOf('naalaiku kaalai message pannunga', { kind: 'time' }), { type: 'time', at: '2026-10-08T04:30:00.000Z' });
  assert.deepEqual(await intentOf('call me in 2 hours', { kind: 'time' }), { type: 'time', at: '2026-10-07T08:30:00.000Z' });
});

test('whatever the model adds beyond the kind is ignored: a date, a time or a part of the day it made up changes nothing', async () => {
  const invented = { kind: 'time', date: '2026-10-09', time: '03:00', part_of_day: 'evening' };
  assert.deepEqual(await intentOf('message me at 3:49 PM', invented, WED_347PM), { type: 'time', at: '2026-10-07T10:19:00.000Z' }, 'today, the very case that was once dated tomorrow');
  assert.deepEqual(await intentOf('message me at 3:49 PM', { kind: 'time', date: '2026-10-08' }, WED_347PM), { type: 'time', at: '2026-10-07T10:19:00.000Z' });
});

test('the same message gives the same answer every time', async () => {
  const answers = new Set();
  for (let i = 0; i < 50; i += 1) answers.add(JSON.stringify(await intentOf('message me at 3:49 PM', { kind: 'time', date: i % 2 ? '2026-10-08' : '2026-10-07' }, WED_347PM)));
  assert.equal(answers.size, 1);
});

test('"later today" and "I am busy" ask for a time, and an opt-out is passed on', async () => {
  assert.deepEqual(await intentOf('I am in a meeting, talk later today', { kind: 'ambiguous' }), { type: 'ambiguous' });
  assert.deepEqual(await intentOf('please do not message me again', { kind: 'opt_out' }), { type: 'opt_out' });
  assert.deepEqual(await intentOf('thanks, will check with my wife tomorrow', { kind: 'none' }), { type: 'none' });
});

test('if it is a request for a time but no time can be worked out, the customer is asked, not guessed at', async () => {
  for (const text of ['ping me later', 'call me sometime next month', 'message me whenever', 'yesterday 5pm']) {
    assert.deepEqual(await intentOf(text, { kind: 'time' }), { type: 'ambiguous', unparsed: true }, text);
  }
  // "today at 11 am" has already gone
  assert.deepEqual(await intentOf('call me today at 11 am', { kind: 'time' }), { type: 'ambiguous', unparsed: true });
});

test('a time the customer mentions that is not about when we should contact them is not scheduled', async () => {
  assert.deepEqual(await intentOf('I can visit on Saturday at 10 am', { kind: 'none' }), { type: 'none' });
});

test('an unmistakable stop works without the model, so it works when the model is down', async () => {
  for (const text of ['stop', 'STOP', 'Stop.', 'unsubscribe', 'stop messaging me', "don't message me", 'do not message me again']) {
    const { intent, calls } = await read(text, new Error('model down'));
    assert.deepEqual(intent, { type: 'opt_out' }, text);
    assert.equal(calls.length, 0, `${text}: no model call`);
  }
});

test('when the model fails or answers nonsense, the message is treated as having no timing', async () => {
  for (const answer of [new Error('timed out'), 'sorry I cannot help', { kind: 'banana' }, '{"kind":']) {
    assert.deepEqual(await intentOf('call me at 5 pm', answer), { type: 'none' });
  }
});

test('ordinary messages never cost a model call; ones that talk about time, or about stopping, do', async () => {
  for (const text of ['show me 3BHK in OMR under 1.5 Cr', 'what is the price of the Alwarpet bungalow?', 'is there parking?', 'yes please']) {
    const { intent, calls } = await read(text, { kind: 'time' });
    assert.deepEqual(intent, { type: 'none' }, text);
    assert.equal(calls.length, 0, text);
  }
  for (const text of ['message me at 5 PM', 'busy right now, check back later', 'ping me tomorrow evening', 'naalaiku kaalai pesalam', 'I am not interested any more', 'call me at 6', 'call me in 30 minutes', 'ping me in two hours', 'after 3 days please']) {
    const { calls } = await read(text, { kind: 'none' });
    assert.equal(calls.length, 1, text);
  }
});

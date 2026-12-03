// Everything the bot says without asking the model. Plain text unless noted.

export const MAX_MESSAGE_CHARS = 1000;
export const RATE_LIMIT_PER_HOUR = 20;

export const FALLBACK =
  'I am having trouble accessing live property records right now. Our property desk has been notified and will assist you shortly.';

export const OFF_TOPIC =
  'I can help with Chennai property: flats, villas, plots, shops, offices, hotels and more. Tell me what you are looking for.';

export const RATE_LIMITED = 'You are sending messages quickly. Please wait a little and try again.';

export const TOO_LONG = `That message is too long for me. Please keep it under ${MAX_MESSAGE_CHARS} characters.`;

export const NON_TEXT = 'I can read text messages for now. Please type what you are looking for.';

export const HELP =
  'Tell me what you are looking for, for example "3BHK in OMR under 1.5 crore" or "shop in Mylapore".\n\n' +
  '/saved shows your shortlist\n/followups turns follow-up messages on or off\n/reset starts everything again from the beginning\n\n' +
  'Listings are indicative and subject to verification by our team.';

export const RESET_DONE = 'Done. I have cleared our conversation and we are starting fresh. Your saved preferences and shortlist are kept.';

export const NO_SAVED = 'You have not shortlisted anything yet. Tap ⭐ Shortlist on a property to keep it here.';

export const STALE_PROPERTY = 'That property is no longer available.';

export function welcome(name) {
  const greeting = name ? `Hi ${name}!` : 'Hi!';
  return (
    `${greeting} I am the property assistant for Chennai real estate.\n\n` +
    'Tell me what you are looking for, for example "3BHK in OMR under 1.5 crore", or pick a category below.\n\n' +
    'Listings are indicative and subject to verification by our team.'
  );
}

export function visitRecorded(title, businessHours) {
  return (
    `✅ Site visit request noted for ${title}.\n` +
    `Our team will confirm a time shortly (${businessHours}).`
  );
}

export const VISIT_ALREADY = 'You have already asked to visit this property. Our team will confirm a time shortly.';

export const SHARE_NUMBER_PROMPT =
  'If you would like our team to call you, tap the button to share your number. This is optional.';

export const PHONE_THANKS = 'Thank you. Our team will use this number only to arrange your visit.';

export const PHOTOS_GENERAL =
  'Some of our listings have photos. On those cards you will see ◀ ▶ buttons under the picture to flip through them. ' +
  'Tell me what you are looking for and I will show you what we have.';

// What we really have for the properties just shown. Written by code from the database, never by the model.
export function photosAnswer(items) {
  const lines = items.map(({ title, count }) =>
    count > 0
      ? `• ${title}: ${count} photo${count === 1 ? '' : 's'}${count > 1 ? '. Use the ◀ ▶ buttons under its card to flip through them.' : ' on its card.'}`
      : `• ${title}: no photos yet.`
  );
  const anyMissing = items.some((i) => i.count === 0);
  const tail = anyMissing ? '\n\nThe best way to see a property without photos is a site visit. Tap Book Site Visit on its card.' : '';
  return `${lines.join('\n')}${tail}`;
}

// What the team wrote to a customer is kept in the conversation under this prefix, so the assistant knows what a later
// "yes, Saturday works" refers to, and may repeat what the team said.
export const TEAM_PREFIX = 'Message from our team: ';
export const TEAM_ACK = 'Thanks, I have passed that to our team. They will confirm here.';

// Follow-ups: fixed wording, because what we promise about timing and stopping must be exact.
export const FOLLOWUP_CLARIFY = 'Understood! What time today works best for you?';
export const FOLLOWUP_ASK_WHEN = 'Sure. What day and time would you like me to message you?';
// A time asked for by someone the team is already working with is passed to the team, and the customer is told so.
export const followupPassedToTeam = (when) => `Noted. Our team is already in touch about your request, so I have passed on that you would like to hear from them on ${when}. They will contact you here.`;
export const FOLLOWUP_NOT_ON = 'I can message you at a time you choose once follow-ups are on. Send /followups to turn them on, and then tell me the time again.';
export const FOLLOWUP_NEED_REQUIREMENTS = 'Happy to follow up. First tell me what you are looking for, such as "3BHK in OMR under 1.5 crore", and then tell me the time again.';
export const FOLLOWUP_SWITCHED_OFF = 'Follow-ups are switched off for you, so I will not send messages at a set time. Send /followups if you would like to turn them back on.';
export const FOLLOWUP_OPTED_OUT = 'Understood. I will not send you any more follow-up messages. If you want to look at properties again, just message me.';
export const followupNoted = (when) => `Noted. I will message you on ${when}.`;
export const NO_LONGER_AVAILABLE = 'That is no longer available.';
export const followupAsk = (config) =>
  `Would you like me to follow up with new matching properties and visit times? I will message you at most once a day, ${config.businessHours}, and you can stop any time by typing stop.`;
export const FOLLOWUP_AGREED = 'Thanks. I will follow up with matching properties and visit times. Type stop any time to end this.';

export const FOLLOWUPS_UNAVAILABLE = 'Follow-ups are not available right now.';

// What /followups says, for each situation a customer can be in. `next` is the time of the next one, already written out.
export function followupStatus(kind, { next = null, config }) {
  const terms = `I will message you at most once a day, ${config.businessHours}, and you can stop any time by typing stop.`;
  if (kind === 'on' || kind === 'dormant') {
    const slow = kind === 'dormant' ? ` Because earlier ones went unanswered, I now message you only about every ${Math.round(config.followupDormantDays)} days.` : '';
    return `Follow-ups are on. I message you at most once a day, ${config.businessHours}.${slow}${next ? `\n\nNext follow-up: ${next}` : ''}\n\nYou can stop any time by typing stop.`;
  }
  if (kind === 'closed') return 'Follow-ups were paused because earlier ones went unanswered. Would you like to turn them back on?';
  if (kind === 'off') return 'Follow-ups are off. Would you like me to follow up with new matching properties and visit times? ' + terms;
  return `Follow-ups are not turned on. Would you like me to follow up with new matching properties and visit times? ${terms}`;
}

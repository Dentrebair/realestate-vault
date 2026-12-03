// Writes a follow-up. Code writes it, not the model: every word is either the customer's own saved criteria, a fact from
// the database, or fixed wording, so nothing can be invented and the same inputs always give the same message.
//
//   1. a lead-in that restates what they were looking for
//   2. one hook: something real they have not been told yet
//   3. a closed question
//
// The hook, in order of preference: a new listing that matches (always first when there is one), then the visit windows
// the owner set, a RERA ID on record, and finally a fixed fallback that is still information (what matches right now and
// when the team shows properties). Hooks rotate, and a property in any of the last three follow-ups is not used again.
//
// Returns { text, angle, propertyId, replyMarkup, shown } or null when there is nothing to write.
import { getLead } from '../leadMemory.js';
import { findMatches } from '../matching.js';
import { formatInr } from '../money.js';
import { withDetails } from '../propertyDetails.js';
import { toPropertyView } from '../propertyView.js';
import { describeUpcoming } from '../visitSlots.js';
import { followupKeyboard } from './cards.js';
import { loadPhotos } from '../photos.js';
import { fieldAnswer, TOPICS } from './facts.js';

const COLUMNS = 'property_id,title,category,location,price_inr,metadata,status,created_at';
const SHOWABLE = ['available', 'under_construction'];
const RECENT = 3;
// A fact about a property is not repeated for this many days.
const NO_REPEAT_DAYS = 14;
// Photos of a property that are used as follow-ups, one a day; the cover first.
const PHOTOS_PER_PROPERTY = 3;
const DETAIL_TOPICS = ['rooms', 'outdoor', 'security', 'utilities', 'pets'];

const CATEGORY_NOUN = { residential: 'homes', plot: 'plots', commercial: 'commercial properties', hospitality: 'hospitality properties', industrial: 'industrial properties', farmland: 'farmland', commercial_redevelopment: 'redevelopment properties' };

// "2 BHK homes in OMR under ₹70 L": what they asked for, in their own terms. Empty when they have given nothing to restate.
function describeCriteria(lead) {
  const category = lead.propertyCategories?.[0];
  const area = lead.preferredLocations?.length ? lead.preferredLocations.at(-1) : null;
  if (!category && !lead.bedrooms && !area && !lead.budgetMax) return '';
  const noun = CATEGORY_NOUN[category] ?? 'properties';
  return `${lead.bedrooms ? `${lead.bedrooms} BHK ` : ''}${noun}${area ? ` in ${area}` : ''}${lead.budgetMax ? ` under ${formatInr(Number(lead.budgetMax))}` : ''}`;
}

// Each list is tried from a starting point that moves with the attempt, skipping any wording used in the last few messages.
const LEAD_INS = [
  (what) => `Following up on the ${what} you were exploring.`,
  (what) => `Since you were looking at ${what}, here is something relevant.`,
  (what) => `About the ${what} you were interested in:`
];
const SHORTLIST_LEAD_INS = [
  (title) => `Following up on ${title}, which you shortlisted.`,
  (title) => `Since you shortlisted ${title}, here is something relevant.`,
  (title) => `About ${title}, which you saved:`
];
const GENERIC_LEAD_INS = ['Following up on the properties you were looking at.', 'Since you were looking at properties with us, here is something relevant.', 'About the properties you were interested in:'];

const priceLine = (view) => `${view.priceDisplay}${view.status === 'under_construction' ? ' (under construction)' : ''}`;

const HOOKS = {
  new_inventory: [
    (v) => `A new listing that matches: ${v.title}, ${v.location}, ${priceLine(v)}.`,
    (v) => `We have just added a match: ${v.title}, ${v.location}, ${priceLine(v)}.`,
    (v) => `New on our list: ${v.title}, ${v.location}, ${priceLine(v)}.`
  ],
  site_visit_prompt: [
    (v, windows) => `Visits to ${v.title} are open: ${windows}.`,
    (v, windows) => `You can visit ${v.title} on these days: ${windows}.`,
    (v, windows) => `${v.title} can be seen on: ${windows}.`
  ],
  photo: [
    (v) => `A look at ${v.title}, ${v.location}.`,
    (v) => `Here is ${v.title}, ${v.location}, as it looks.`,
    (v) => `Some pictures of ${v.title}, ${v.location}.`
  ],
  documents: [
    (v) => `${v.title} has RERA ID ${v.rera} on record.`,
    (v) => `The RERA ID on record for ${v.title} is ${v.rera}.`,
    (v) => `For ${v.title}, the RERA ID on record is ${v.rera}.`
  ]
};
const CTAS = {
  photo: ['Would you like to see it in person?', 'Shall I arrange a visit?', 'Would you like to book a visit?'],
  new_inventory: ['Would you like to book a visit?', 'Shall I arrange a visit for you?', 'Would you like to see it in person?'],
  site_visit_prompt: ['Would one of these times work for you?', 'Shall I book you in for one of these?', 'Would you like to pick a time?'],
  documents: ['Would you like to see it in person?', 'Shall I arrange a visit?', 'Would you like to book a visit?'],
  fixed_match: ['Would you like me to show you what matches?', 'Shall I show you these again?', 'Would you like to see them?'],
  fixed_none: ['Shall I widen the search for you?', 'Would you like to widen your search?', 'Would you like to change your budget or area?']
};

// The first option, from this starting point round, whose text was not used in a recent message.
function pick(options, start, recentTexts) {
  for (let i = 0; i < options.length; i += 1) {
    const candidate = options[(start + i) % options.length];
    if (!recentTexts.some((t) => t.includes(candidate))) return candidate;
  }
  return options[start % options.length];
}
const wording = (options, start, recentTexts, ...args) => {
  const rendered = options.map((o) => (typeof o === 'function' ? o(...args) : o));
  return pick(rendered, start % rendered.length, recentTexts);
};

async function matchesFor(lead, rows) {
  const areas = lead.preferredLocations?.length ? lead.preferredLocations.slice(-3) : [null];
  const seen = new Map();
  for (const location of areas) {
    const found = findMatches(rows, {
      location: location ?? undefined,
      category: lead.propertyCategories?.[0],
      bedrooms: lead.bedrooms ?? undefined,
      minBudget: lead.budgetMin ?? undefined,
      maxBudget: lead.budgetMax ?? undefined,
      dealBreakers: lead.dealBreakers ?? [],
      mustHaves: lead.mustHaves ?? []
    });
    for (const view of found.matches) seen.set(view.id, view);
  }
  return [...seen.values()];
}

// Rules the owner set for when a property can be visited. Before sql/008 is run, or if it cannot be read, there are none.
async function visitRules(supabase, ids) {
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from('visit_availability').select('*').in('property_id', ids);
  if (error || !data) return new Map();
  return new Map(data.filter((r) => r.mode === 'open').map((r) => [r.property_id, r.rules ?? []]));
}

export async function composeFollowup({ supabase, config, followup, now }) {
  const lead = await getLead(supabase, followup.customer_id);
  if (!lead) return null;

  const { data: raw, error: rawError } = await supabase.from('customer_leads').select('created_at').eq('customer_id', followup.customer_id).maybeSingle();
  if (rawError) throw rawError;
  const { data: sent, error: sentError } = await supabase.from('lead_followups').select('executed_at,angle,property_id,content').eq('customer_id', followup.customer_id).eq('status', 'dispatched').order('executed_at', { ascending: false }).limit(60);
  if (sentError) throw sentError;
  const since = sent[0]?.executed_at ?? raw?.created_at ?? null;
  const horizon = now.getTime() - NO_REPEAT_DAYS * 86400000;
  const used = new Set(sent.filter((s) => Date.parse(s.executed_at) > horizon).map((s) => `${s.property_id ?? ''}:${s.angle}`));
  const recentTexts = sent.slice(0, RECENT).map((s) => s.content ?? '');

  const { data: listed, error } = await supabase.from(config.propertiesTable).select(COLUMNS).limit(1000);
  if (error) throw error;
  const rows = await withDetails(supabase, listed);
  const createdAt = new Map(rows.map((r) => [r.property_id, r.created_at]));

  const matches = await matchesFor(lead, rows);
  const shortlisted = (lead.shortlistedPropertyIds ?? []).map((id) => rows.find((r) => r.property_id === id)).filter((r) => r && SHOWABLE.includes(r.status)).map((r) => toPropertyView(r));
  const pool = [...new Map([...shortlisted, ...matches].map((v) => [v.id, v])).values()];
  const rowOf = new Map(rows.map((r) => [r.property_id, r]));

  // Every verified fact we could say now, newest listing first, then each property's facts in turn. A fact said in the
  // last NO_REPEAT_DAYS days is skipped, so each message tells them something they have not just heard.
  const fresh = matches.filter((v) => since && Date.parse(createdAt.get(v.id)) > Date.parse(since)).sort((a, b) => Date.parse(createdAt.get(b.id)) - Date.parse(createdAt.get(a.id)));
  const photos = await loadPhotos(supabase, pool.map((v) => v.id)).catch(() => new Map()); // no photos is not an error
  const rules = await visitRules(supabase, pool.map((v) => v.id));
  const candidates = [];
  const add = (view, angle, hook, cta, photo = null) => candidates.push({ view, angle, hook, cta, photo });
  const start = (followup.attempt_number ?? 1) - 1;
  for (const v of fresh) add(v, 'new_inventory', wording(HOOKS.new_inventory, start, recentTexts, v), 'new_inventory');
  const perProperty = pool.map((v) => {
    const facts = [];
    for (const photo of (photos.get(v.id) ?? []).slice(0, PHOTOS_PER_PROPERTY)) {
      facts.push({ angle: `photo_${photo.id}`, photo: photo.url, hook: wording(HOOKS.photo, start, recentTexts, v), cta: 'photo' });
    }
    const windows = describeUpcoming(rules.get(v.id) ?? [], { now, timeZone: config.businessTimeZone, limit: 2 });
    if (windows.length) facts.push({ angle: 'site_visit_prompt', hook: wording(HOOKS.site_visit_prompt, start, recentTexts, v, windows.join('; ')), cta: 'site_visit_prompt' });
    if (v.rera) facts.push({ angle: 'documents', hook: wording(HOOKS.documents, start, recentTexts, v), cta: 'documents' });
    const metadata = rowOf.get(v.id)?.metadata ?? {};
    for (const key of DETAIL_TOPICS) {
      const lines = fieldAnswer(metadata, TOPICS.find((t) => t.key === key));
      if (lines.length) facts.push({ angle: `details_${key}`, hook: `About ${v.title}: ${lines.slice(0, 3).join('; ')}.`, cta: 'documents' });
    }
    facts.push({ angle: 'price', hook: `${v.title}, ${v.location}: ${priceLine(v)}.`, cta: 'documents' }); // known already, so last
    return { v, facts };
  });
  // round robin across properties, so two properties share the days instead of one using up all its facts first
  for (let i = 0; perProperty.some((p) => p.facts[i]); i += 1) for (const p of perProperty) if (p.facts[i]) add(p.v, p.facts[i].angle, p.facts[i].hook, p.facts[i].cta, p.facts[i].photo);
  // Pictures lead: two pictures, then one text fact, and round again (reminders 1 and 2 are pictures, 3 is text, 4 and 5
  // pictures, 6 text). If one kind has run out, the other is used rather than skipping the day.
  const wantsPhoto = start % 3 !== 2;
  const unused = candidates.filter((c) => !used.has(`${c.view.id}:${c.angle}`));
  const chosen = unused.find((c) => Boolean(c.photo) === wantsPhoto) ?? unused[0];

  if (!chosen && pool.length) return { skip: 'nothing_new' };
  if (!chosen && used.has(':fixed_template')) return { skip: 'nothing_new' };

  const what = describeCriteria(lead);
  const leadIn = what
    ? wording(LEAD_INS, start, recentTexts, what)
    : shortlisted.length
      ? wording(SHORTLIST_LEAD_INS, start, recentTexts, shortlisted[0].title)
      : wording(GENERIC_LEAD_INS, start, recentTexts);

  let hook;
  let cta;
  let view = null;
  let angle;
  if (chosen) {
    ({ angle, hook } = chosen);
    view = chosen.view;
    cta = wording(CTAS[chosen.cta], start, recentTexts);
    if (lead.leadStage === 'site_visit_ready' || lead.lead_stage === 'site_visit_ready') cta = wording(CTAS.site_visit_prompt, start, recentTexts);
  } else {
    // They have no saved properties to talk about: say what is on the list and when the team shows properties.
    angle = 'fixed_template';
    hook = `Our team shows properties ${config.businessHours}.`;
    cta = wording(CTAS.fixed_none, start, recentTexts);
  }

  return {
    text: [leadIn, hook, cta].join('\n\n'),
    angle,
    propertyId: view?.id ?? null,
    photo: chosen?.photo ?? null,
    replyMarkup: followupKeyboard({ propertyId: view?.id, gallery: Boolean(view && (photos.get(view.id)?.length ?? 0) > 1) }),
    shown: view ? [view] : []
  };
}

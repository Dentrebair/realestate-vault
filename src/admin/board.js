// What the lead board shows: leads by stage, one lead in full, and unmet demand.
import { FOLLOWUP_STAGES, followupStatusOf } from '../followupState.js';
import { formatInr, priceDisplay } from '../money.js';
import { STAGES } from '../stages.js';

export const STAGE_LABELS = {
  initiated: 'Initiated',
  interested: 'Interested',
  negotiating: 'Negotiating',
  site_visit_ready: 'Ready for site visit',
  closed: 'Closed',
  not_interested: 'Not interested'
};

const BOARD_COLUMNS =
  'customer_id,display_name,handle,phone,lead_stage,intent,budget_min,budget_max,preferred_locations,property_categories,bedrooms,shortlisted_property_ids,urgency,next_action,source,is_test,last_contacted_at,updated_at';

// Follow-up columns arrive with sql/009. Before it is run the board still works, with every lead showing "not agreed".
const FOLLOWUP_COLUMNS = 'followup_state,followup_paused,followup_unanswered,followup_consent_version';
const missingColumn = (error) => Boolean(error) && /followup_|column|does not exist|schema cache/i.test(error.message ?? '');

async function selectLeads(supabase, base, { includeTests = true, tail = (q) => q } = {}) {
  const run = (columns) => {
    let query = supabase.from('customer_leads').select(columns);
    if (!includeTests) query = query.eq('is_test', false);
    return tail(query);
  };
  let { data, error } = await run(`${base},${FOLLOWUP_COLUMNS}`);
  if (missingColumn(error)) ({ data, error } = await run(base));
  if (error) throw error;
  return data;
}

// When each lead's next follow-up is due. No table yet (before sql/009) means none.
async function nextFollowups(supabase) {
  const { data, error } = await supabase.from('lead_followups').select('customer_id,scheduled_for').eq('status', 'pending').order('scheduled_for', { ascending: true }).limit(5000);
  const next = new Map();
  if (error || !data) return next;
  for (const row of data) if (!next.has(row.customer_id)) next.set(row.customer_id, row.scheduled_for);
  return next;
}

const PER_STAGE_LIMIT = 100;

export async function getBoard(supabase, { includeTests = true } = {}) {
  const data = await selectLeads(supabase, BOARD_COLUMNS, { includeTests, tail: (q) => q.order('updated_at', { ascending: false }).limit(1000) });
  const next = await nextFollowups(supabase);

  const columns = STAGES.map((stage) => ({ stage, label: STAGE_LABELS[stage], count: 0, leads: [] }));
  const byStage = Object.fromEntries(columns.map((c) => [c.stage, c]));
  for (const row of data) {
    const column = byStage[row.lead_stage];
    if (!column) continue;
    column.count += 1;
    if (column.leads.length < PER_STAGE_LIMIT) column.leads.push(toCard(row, next));
  }
  return { columns, total: data.length };
}

function toCard(row, next = new Map()) {
  return {
    id: row.customer_id,
    name: row.display_name ?? 'Unknown',
    handle: row.handle,
    stage: row.lead_stage,
    summary: requirementSummary(row),
    shortlistCount: row.shortlisted_property_ids?.length ?? 0,
    hasPhone: Boolean(row.phone),
    source: row.source,
    isTest: row.is_test,
    followup: { state: followupStatusOf(row), next: next.get(row.customer_id) ?? null },
    requirement: requirementParts(row),
    lastContactedAt: row.last_contacted_at,
    updatedAt: row.updated_at
  };
}

// The same facts as requirementSummary, kept apart so the board can set each in its own column.
export function requirementParts(row) {
  const what = [row.bedrooms && `${row.bedrooms} BHK`, row.property_categories?.length && row.property_categories.join(', ')].filter(Boolean).join(' ');
  const where = row.preferred_locations?.length ? row.preferred_locations.join(', ') : null;
  let budget = null;
  if (row.budget_min && row.budget_max) budget = `${formatInr(row.budget_min)} to ${formatInr(row.budget_max)}`;
  else if (row.budget_max) budget = `up to ${formatInr(row.budget_max)}`;
  else if (row.budget_min) budget = `from ${formatInr(row.budget_min)}`;
  return { what: what || null, where, budget };
}

export function requirementSummary(row) {
  const parts = [];
  if (row.bedrooms) parts.push(`${row.bedrooms} BHK`);
  if (row.property_categories?.length) parts.push(row.property_categories.join(', '));
  if (row.preferred_locations?.length) parts.push(`in ${row.preferred_locations.join(', ')}`);
  if (row.budget_min && row.budget_max) parts.push(`${formatInr(row.budget_min)} to ${formatInr(row.budget_max)}`);
  else if (row.budget_max) parts.push(`up to ${formatInr(row.budget_max)}`);
  else if (row.budget_min) parts.push(`from ${formatInr(row.budget_min)}`);
  return parts.length ? parts.join(' · ') : 'No requirements yet';
}

// One lead in full. `showConversation` is the policy decision, made by the caller.
export async function getLeadDetail(supabase, customerId, { showConversation, role = 'admin', preview = null }) {
  const { data: lead, error } = await supabase
    .from('customer_leads')
    .select('*')
    .eq('customer_id', customerId)
    .maybeSingle();
  if (error) throw error;
  if (!lead) return null;

  const { data: events, error: eventsError } = await supabase
    .from('lead_events')
    .select('id,event_type,from_stage,to_stage,property_id,note,payload,alerted_at,created_at')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (eventsError) throw eventsError;

  const propertyIds = [...new Set([...(lead.shortlisted_property_ids ?? []), ...events.map((e) => e.property_id).filter(Boolean)])];
  const properties = await propertiesById(supabase, propertyIds);

  let conversation = null;
  // Only admins may read what a customer actually typed, and then only where the policy allows it.
  if (role === 'admin' && showConversation(lead)) {
    const { data: messages, error: messagesError } = await supabase
      .from('chat_messages')
      .select('role,content,created_at')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(40);
    if (messagesError) throw messagesError;
    conversation = messages.reverse();
  }

  const followups = await followupSection(supabase, lead, { role, preview });
  const shortlist = (lead.shortlisted_property_ids ?? []).map((id) => describe(id, properties));
  const keyPoints = (lead.key_points ?? []).filter((k) => k.type !== 'test_tags');

  return {
    id: lead.customer_id,
    name: lead.display_name ?? 'Unknown',
    handle: lead.handle,
    phone: role === 'admin' ? lead.phone : null,
    phoneHidden: role !== 'admin' && Boolean(lead.phone),
    stage: lead.lead_stage,
    isTest: lead.is_test,
    source: lead.source,
    requirements: {
      summary: requirementSummary(lead),
      intent: lead.intent,
      mustHaves: lead.must_haves ?? [],
      dealBreakers: lead.deal_breakers ?? [],
      urgency: lead.urgency,
      financing: lead.financing_status,
      nextAction: lead.next_action,
      lastQuery: lead.last_query_summary
    },
    keyPoints,
    shortlist,
    followups,
    brief: briefOf(lead, { shortlist, keyPoints, events, properties }),
    events: events.map((e) => ({
      id: e.id,
      type: e.event_type,
      fromStage: e.from_stage,
      toStage: e.to_stage,
      property: e.property_id ? describe(e.property_id, properties) : null,
      note: e.note,
      actor: e.payload?.actor ?? null,
      by: e.payload?.by ?? null,
      alerted: Boolean(e.alerted_at),
      at: e.created_at
    })),
    conversationVisible: conversation !== null,
    conversation,
    createdAt: lead.created_at,
    lastContactedAt: lead.last_contacted_at
  };
}

// The follow-up side of one lead: where they stand, what was sent, and what would go out next.
async function followupSection(supabase, lead, { role, preview }) {
  const { data, error } = await supabase.from('lead_followups').select('*').eq('customer_id', lead.customer_id).order('scheduled_for', { ascending: false }).limit(100);
  const rows = error || !data ? [] : data;
  const dispatched = rows.filter((r) => r.status === 'dispatched');
  const waiting = rows.filter((r) => r.status === 'pending').sort((a, b) => String(a.scheduled_for).localeCompare(String(b.scheduled_for)))[0];
  const when = (r) => r.executed_at ?? r.updated_at ?? r.scheduled_for;

  const eligible = FOLLOWUP_STAGES.includes(lead.lead_stage) && !['opted_out', 'closed_unresponsive'].includes(lead.followup_state);
  let next = null;
  if (role === 'admin' && preview && eligible) next = await preview(lead).catch(() => null);

  return {
    state: followupStatusOf(lead),
    agreedAt: lead.followup_consent_at ?? null,
    agreedVersion: lead.followup_consent_version ?? null,
    sent: dispatched.length,
    answered: dispatched.filter((r) => r.answered_at).length,
    unanswered: lead.followup_unanswered ?? 0,
    next: waiting ? { at: waiting.scheduled_for, attempt: waiting.attempt_number ?? 1, requestedByCustomer: Boolean(waiting.requested_by_customer) } : null,
    recent: rows
      .filter((r) => r.status !== 'pending')
      .sort((a, b) => String(when(b)).localeCompare(String(when(a))))
      .slice(0, 10)
      .map((r) => ({ at: when(r), status: r.status, reason: r.reason ?? null, angle: r.angle ?? null, text: r.content ?? null, answered: Boolean(r.answered_at) })),
    preview: next ? { angle: next.angle, text: next.text } : null
  };
}

// What a salesperson wants at a glance, gathered from what is saved (not written by a model): what points to a buyer who is
// ready, and what stands in the way.
function briefOf(lead, { shortlist, keyPoints, events, properties }) {
  const signals = [];
  if (shortlist.length) signals.push(`Shortlisted ${shortlist.length} propert${shortlist.length === 1 ? 'y' : 'ies'}`);
  const visits = new Set(events.filter((e) => e.event_type === 'site_visit_requested' && e.property_id).map((e) => e.property_id));
  for (const id of visits) signals.push(`Asked to visit ${describe(id, properties).title}`);
  if (lead.urgency) signals.push(`Timeline: ${lead.urgency}`);
  if (lead.financing_status) signals.push(`Financing: ${lead.financing_status}`);
  if (lead.phone) signals.push('Shared a phone number');

  const objections = keyPoints.filter((k) => /negotiat|objection|concern|price/i.test(k.type ?? '')).map((k) => k.text);
  if (lead.deal_breakers?.length) objections.push(`Will not accept: ${lead.deal_breakers.join(', ')}`);

  return { signals, objections, source: 'Gathered from saved details and events, not written by a model.' };
}

// The Follow-ups tab: every lead with where they stand, how many follow-ups were sent and answered, and when the next is due.
export async function getFollowupGrid(supabase, { includeTests = true } = {}) {
  const leads = await selectLeads(supabase, 'customer_id,display_name,handle,lead_stage,is_test,updated_at', { includeTests, tail: (q) => q.order('updated_at', { ascending: false }).limit(1000) });
  const { data: rows, error } = await supabase.from('lead_followups').select('customer_id,status,answered_at,angle,executed_at,scheduled_for').limit(5000);
  const byLead = new Map();
  for (const r of error || !rows ? [] : rows) {
    const entry = byLead.get(r.customer_id) ?? { sent: 0, answered: 0, next: null, lastAngle: null, lastAt: '' };
    if (r.status === 'dispatched') {
      entry.sent += 1;
      if (r.answered_at) entry.answered += 1;
      if (String(r.executed_at ?? '') >= entry.lastAt) { entry.lastAt = String(r.executed_at ?? ''); entry.lastAngle = r.angle ?? null; }
    }
    if (r.status === 'pending' && (!entry.next || r.scheduled_for < entry.next)) entry.next = r.scheduled_for;
    byLead.set(r.customer_id, entry);
  }

  const out = leads.map((l) => {
    const f = byLead.get(l.customer_id);
    return {
      id: l.customer_id,
      name: l.display_name ?? 'Unknown',
      handle: l.handle,
      stage: l.lead_stage,
      state: followupStatusOf(l),
      sent: f?.sent ?? 0,
      answered: f?.answered ?? 0,
      unanswered: l.followup_unanswered ?? 0,
      next: f?.next ?? null,
      lastAngle: f?.lastAngle ?? null,
      isTest: l.is_test
    };
  });
  // Follow-ups due soonest first, then everyone else in the order they were last active.
  out.sort((a, b) => (a.next && b.next ? a.next.localeCompare(b.next) : a.next ? -1 : b.next ? 1 : 0));
  return { rows: out };
}

async function propertiesById(supabase, ids) {
  if (!ids.length) return new Map();
  const { data, error } = await supabase
    .from('properties')
    .select('property_id,title,location,status,price_inr')
    .in('property_id', ids);
  if (error) throw error;
  return new Map(data.map((p) => [p.property_id, p]));
}

function describe(id, properties) {
  const p = properties.get(id);
  return p
    ? { id, title: p.title, location: p.location, status: p.status, price: priceDisplay(p.price_inr) }
    : { id, title: 'Property no longer listed', location: null, status: null, price: null };
}

// What customers asked for that we could not fully satisfy, grouped by what they asked.
export async function getDemand(supabase, { includeTests = true } = {}) {
  const { data: events, error } = await supabase
    .from('lead_events')
    .select('customer_id,note,payload,created_at')
    .eq('event_type', 'zero_result')
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  if (!events.length) return { items: [] };

  const { data: leads, error: leadsError } = await supabase
    .from('customer_leads')
    .select('customer_id,is_test')
    .in('customer_id', [...new Set(events.map((e) => e.customer_id))]);
  if (leadsError) throw leadsError;
  const isTest = new Map(leads.map((l) => [l.customer_id, l.is_test]));

  const groups = new Map();
  for (const e of events) {
    if (!includeTests && isTest.get(e.customer_id)) continue;
    const key = e.note ?? 'Unspecified';
    const group = groups.get(key) ?? { request: key, count: 0, customers: new Set(), outcomes: new Set(), lastAt: e.created_at };
    group.count += 1;
    group.customers.add(e.customer_id);
    if (e.payload?.outcome) group.outcomes.add(e.payload.outcome);
    groups.set(key, group);
  }

  const items = [...groups.values()]
    .map((g) => ({ request: g.request, count: g.count, customers: g.customers.size, outcomes: [...g.outcomes], lastAt: g.lastAt }))
    .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1))
    .slice(0, 10);
  return { items };
}

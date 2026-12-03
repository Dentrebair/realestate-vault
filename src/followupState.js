// The stages whose customers are followed up: they showed interest, are discussing price, or asked to see a property.
// Anyone else (new, not interested, deal closed) is not.
export const FOLLOWUP_STAGES = ['interested', 'negotiating', 'site_visit_ready'];

// One word for where a lead stands with follow-ups, used by the board and by pausing. Order matters: a stop always wins.
//   opted_out      they asked us to stop (or said no)
//   closed         the sequence ended after many follow-ups with no reply
//   paused         a person on the team paused them
//   not_agreed     they have not said yes to follow-ups
//   awaiting_time  they asked to be contacted later today and we are waiting for a time
//   dormant        several went unanswered, so they are slow
//   on             they will be followed up
export function followupStatusOf(row) {
  if (row.followup_state === 'opted_out') return 'opted_out';
  if (row.followup_state === 'closed_unresponsive') return 'closed';
  if (row.followup_paused) return 'paused';
  if (!row.followup_consent_version) return 'not_agreed';
  if (row.followup_state === 'awaiting_time') return 'awaiting_time';
  if (row.followup_state === 'dormant') return 'dormant';
  return 'on';
}

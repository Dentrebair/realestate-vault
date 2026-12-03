-- Follow-ups now carry a different verified fact each day, so the "angle" is the kind of fact
-- (price, visit windows, RERA, rooms, garden, security, utilities, pets, new listing...), not one of four fixed values.
alter table lead_followups drop constraint if exists lead_followups_angle_check;

// SAMPLE listing details and locality notes, for trying the assistant with richer data. Invented for demos: have the owner check
// and replace them before real customers see them. Everything added is flagged (details_source: 'sample', created_by: 'sample-data')
// so `npm run sample:remove` takes exactly these back.
//
// Details are flat fields in a listing's metadata, named so that the assistant's question topics find them (see src/telegram/facts.js).
// Some are left out on purpose: asking about a missing one shows the "I do not have that" flow and the team's Knowledge tab.

export const SAMPLE_FLAG = { key: 'details_source', value: 'sample' };
// The fields the sample added, so taking them back never touches a field the seller gave.
const ADDED_KEY = 'sample_fields';

export const DETAILS = {
  '3-Storey Multi-Family Rental House': {
    living_room_size: '14 x 12 ft (each floor)', kitchen_size: '9 x 8 ft (each floor)', master_bedroom_size: '13 x 11 ft (each floor)', bedroom_2_size: '11 x 10 ft (each floor)',
    garden: false, terrace_sqft: 600, balcony: 'Open balcony on each floor',
    water_supply: 'Corporation water and a borewell', cctv: true,
    car_parks: 2, age_years: 6, flooring: 'Vitrified tiles'
    // pets_allowed, security staff, maintenance: left out
  },
  'CMDA & RERA Approved Residential Villa Plot': {
    power_supply: 'EB connection available in the layout', sewage: 'Underground drainage in the layout', security_staff: 'Security at the layout gate', cctv: true,
    layout_amenities: 'Park, street lights and avenue trees'
    // water connection details, garden: left out
  },
  'Commercial Redevelopment Opportunity - Triplicane High Road': {
    power_supply: 'Existing commercial EB connections, to be re-sanctioned after redevelopment'
    // water, drainage, security: left out
  },
  'Compact 1BHK Starter Flat': {
    living_room_size: '11 x 10 ft', master_bedroom_size: '11 x 10 ft', kitchen_size: '8 x 7 ft',
    garden: false, balcony: 'One small balcony',
    water_supply: 'Corporation water with a borewell as backup',
    gated_community: true, security_staff: 'Watchman at the gate', pets_allowed: true,
    power_backup: 'Common areas only', flooring: 'Vitrified tiles', furnishing: 'Unfurnished'
    // maintenance: left out
  },
  'F&B Approved Cloud Kitchen Facility': {
    water_supply: 'Metro water connection and an overhead tank', power_supply: '40 HP sanctioned load', gas_connection: 'Commercial gas pipeline in place', cctv: true
    // security staff, drainage: left out
  },
  'Gated Organic Farm Land Parcel': {
    garden: 'Fruit-bearing trees across the land', water_supply: 'Borewells on the land', power_supply: 'Free agricultural power connection', cctv: false
    // security staff: left out
  },
  'Grade-A Commercial Office Floor Plate': {
    power_supply: 'HT connection with generator backup in the building', water_supply: 'Metro water and treated water for common use', security_staff: '24 hour building security', cctv: true,
    power_backup: 'Full generator backup'
    // drainage: left out
  },
  'Heavy Engineering Industrial Shed': {
    water_supply: 'Industrial estate water line and a borewell', sewage: 'Industrial estate drainage', security_staff: 'Gate security'
    // cctv: left out
  },
  'Heritage Residential Bungalow (Land Value Sale)': {
    living_room_size: '28 x 20 ft', dining_area_size: '18 x 14 ft', master_bedroom_size: '20 x 16 ft', bedroom_2_size: '16 x 14 ft',
    garden: 'Yes, mature trees and a lawn around the bungalow', balcony: 'Wide front verandah',
    water_supply: 'Corporation water and an open well',
    car_parks: 3, flooring: 'Red oxide and Athangudi tiles'
    // kitchen size, pets, security: left out
  },
  'High-Rise 2BHK Apartment near Tech Parks': {
    living_room_size: '16 x 12 ft', master_bedroom_size: '13 x 11 ft', bedroom_2_size: '11 x 10 ft', kitchen_size: '10 x 8 ft',
    balcony: 'Two balconies',
    water_supply: 'Corporation water with a borewell as backup',
    gated_community: true, cctv: true,
    clubhouse: 'Planned in the project', gym: 'Planned in the project', play_area: 'Planned in the project', power_backup: 'Generator backup for common areas',
    car_parks: 1, flooring: 'Vitrified tiles', furnishing: 'Unfurnished'
    // garden, pets, maintenance: left out on purpose. This is the listing most people ask about, so the gap flow can be tried on it.
  },
  'Institutional Land for Hospital / University': {
    power_supply: 'Connection to be applied for by the buyer'
    // water, drainage, security: left out
  },
  'Logistics Box Warehouse with Dock Levelers': {
    power_supply: 'HT connection', water_supply: 'Industrial park water supply and a borewell', security_staff: '24 hour gate security', cctv: true
    // drainage: left out
  },
  'Main Road Ground Floor Retail Shop': {
    water_supply: 'Corporation water connection', power_supply: 'Commercial EB meter'
    // drainage, security: left out
  },
  'Multi-Chamber Cold Storage Facility': {
    power_supply: 'HT connection with generator backup', water_supply: 'Borewell and municipal supply', security_staff: '24 hour guards', cctv: true
  },
  'Operational Beach Resort with Shore Temple View': {
    garden: 'Yes, landscaped gardens and a lawn towards the beach', balcony: 'Sea-view balconies in the guest rooms',
    water_supply: 'Borewells with water treatment', power_supply: 'HT connection with generator backup', security_staff: '24 hour security', cctv: true, pets_allowed: false
  },
  'Operational Boutique Hotel Building': {
    terrace_sqft: 1500, water_supply: 'Metro water supply', power_supply: 'Commercial EB connection with generator', security_staff: '24 hour reception and security', cctv: true
    // garden, pets: left out
  },
  'Sea-Facing 5BHK Independent Villa': {
    living_room_size: '30 x 20 ft', dining_area_size: '16 x 14 ft', kitchen_size: '16 x 12 ft', master_bedroom_size: '20 x 16 ft', bedroom_2_size: '16 x 14 ft', bedroom_3_size: '15 x 13 ft',
    garden: 'Yes, landscaped lawn around the villa', terrace_sqft: 900, balcony: 'Sea-facing balconies on the upper floors',
    water_supply: 'Borewell with a treatment plant', power_supply: 'Three phase EB connection', security_staff: '24 hour security cabin', cctv: true, pets_allowed: true,
    car_parks: 4, flooring: 'Italian marble', furnishing: 'Semi-furnished'
    // 4th bedroom size: left out
  },
  'Signature 4BHK Sky Mansion': {
    living_room_size: '26 x 18 ft', dining_area_size: '16 x 14 ft', kitchen_size: '16 x 12 ft', master_bedroom_size: '20 x 16 ft', bedroom_2_size: '16 x 14 ft', bedroom_3_size: '15 x 13 ft', bedroom_4_size: '14 x 12 ft',
    garden: 'No private garden; landscaped garden in the community', balcony: 'Three balconies',
    water_supply: 'Corporation water with a borewell as backup', security_staff: '24 hour security', cctv: true, intercom: true,
    power_backup: 'Full power backup', flooring: 'Imported marble'
    // pets: left out
  }
};

// What is nearby and what the area is like. Well known landmarks only, no distances: the team confirms those at a visit.
const TAIL = ' Our team can confirm exact distances at a site visit.';
export const AREA_NOTES = [
  { area: 'Velachery', answer: 'Velachery has Phoenix MarketCity mall, the Velachery MRTS railway station and the Velachery lake nearby, and the Taramani IT corridor is close. Schools, hospitals and supermarkets are available in and around the area.' + TAIL },
  { area: 'Medavakkam', answer: 'Medavakkam is on the Velachery to Tambaram main road, close to the Pallikaranai marshland and to Sholinganallur on OMR. Everyday needs such as schools, clinics and supermarkets are available nearby.' + TAIL },
  { area: 'Triplicane', answer: 'Triplicane is in central Chennai, close to Marina Beach, the Parthasarathy Temple and Chepauk. The Thiruvallikeni MRTS station is nearby, and everyday shopping is on Triplicane High Road.' + TAIL },
  { area: 'East Tambaram', answer: 'East Tambaram is close to Tambaram railway station on the suburban line and to Madras Christian College. GST Road gives access to the city and to the airport.' + TAIL },
  { area: 'Perungudi', answer: 'Perungudi is on Old Mahabalipuram Road (OMR), the IT corridor, with the Perungudi MRTS station nearby. Offices, restaurants and supermarkets line OMR.' + TAIL },
  { area: 'Urapakkam', answer: 'Urapakkam is on GST Road with a suburban railway station, close to Vandalur and the Arignar Anna Zoological Park. Schools, markets and clinics are available in the nearby GST Road towns.' + TAIL },
  { area: 'Sholinganallur', answer: 'Sholinganallur is a major junction on OMR with IT parks, including the ELCOT SEZ, and links to ECR and Medavakkam. Malls, restaurants, schools and hospitals are available along OMR.' + TAIL },
  { area: 'Ambattur', answer: 'Ambattur is home to the Ambattur Industrial Estate, one of the larger industrial estates in Chennai, and has a suburban railway station. Suppliers, workshops and transport services are close by.' + TAIL },
  { area: 'Alwarpet', answer: 'Alwarpet is a central south Chennai neighbourhood near Cathedral Road, TTK Road and Teynampet, and close to Mylapore. Restaurants, hospitals and schools are available within the neighbourhood.' + TAIL },
  { area: 'Navalur', answer: 'Navalur is on OMR, near the SIPCOT IT Park at Siruseri, with offices, schools and supermarkets along the corridor. The area is still developing, with many new apartment projects.' + TAIL },
  { area: 'Poonamallee', answer: 'Poonamallee is on the Chennai to Bengaluru highway, west of the city, with bus connections towards Koyambedu. Schools, markets and clinics are available in the town.' + TAIL },
  { area: 'Sriperumbudur', answer: 'Sriperumbudur is an industrial hub on the Chennai to Bengaluru highway, with the SIPCOT industrial park and many manufacturing units. It is outside the city, so allow time for the highway journey.' + TAIL },
  { area: 'Mylapore', answer: 'Mylapore is a traditional neighbourhood around the Kapaleeshwarar Temple and its tank, close to Santhome and the beach. Markets, schools, hospitals and restaurants are within the neighbourhood.' + TAIL },
  { area: 'Koyambedu', answer: 'Koyambedu has the wholesale market complex and the Chennai Mofussil Bus Terminus, with a metro station and good road links to Anna Nagar and Vadapalani.' + TAIL },
  { area: 'Mamallapuram', answer: 'Mamallapuram, on East Coast Road, is known for the Shore Temple and its rock cut monuments, a UNESCO World Heritage site, and for its beach. It is a tourist town south of the city, so allow time for the drive.' + TAIL },
  { area: 'Guindy', answer: 'Guindy has the Guindy National Park, the Kathipara junction, a suburban railway station and a metro station, and the Guindy industrial estate. Anna University is nearby.' + TAIL },
  { area: 'Uthandi', answer: 'Uthandi is on East Coast Road (ECR), with beaches nearby and the DakshinaChitra heritage museum further south. Resorts and weekend homes are common here, and daily shopping is a short drive away.' + TAIL },
  { area: 'Anna Nagar West', answer: 'Anna Nagar West is a planned residential neighbourhood with wide avenues and well established markets, and the Anna Nagar Tower Park is nearby. Schools, hospitals and malls are within a short drive, and the Koyambedu bus terminus is close.' + TAIL }
];

const TOPIC_TEXT = { nearby_places: (area) => `What is nearby ${area}?`, area_guide: (area) => `What is ${area} like?` };

// ---- plans: pure, so they can be checked before anything is written -------------------------------------

// What each listing would gain. A field that is already there is never replaced.
export function planMerge(rows) {
  const plan = [];
  for (const row of rows) {
    const sample = DETAILS[row.title];
    if (!sample) continue;
    const metadata = { ...(row.metadata ?? {}) };
    const added = [];
    for (const [key, value] of Object.entries(sample)) {
      if (key in metadata) continue;
      metadata[key] = value;
      added.push(key);
    }
    if (!added.length) continue;
    metadata[SAMPLE_FLAG.key] = SAMPLE_FLAG.value;
    metadata[ADDED_KEY] = [...new Set([...(row.metadata?.[ADDED_KEY] ?? []), ...added])];
    plan.push({ property_id: row.property_id, title: row.title, added, metadata });
  }
  return plan;
}

// (Older sample data was written into the listing itself; this takes that back. planMove relocates it instead.)
// Takes back exactly what was added: a field is removed only if the sample added it and it still holds the sample value.
export function planRemove(rows) {
  const plan = [];
  for (const row of rows) {
    const sample = DETAILS[row.title];
    if (!sample || row.metadata?.[SAMPLE_FLAG.key] !== SAMPLE_FLAG.value) continue;
    const metadata = { ...row.metadata };
    const mine = new Set(row.metadata[ADDED_KEY] ?? []);
    const removed = [];
    for (const [key, value] of Object.entries(sample)) {
      if (mine.has(key) && key in metadata && JSON.stringify(metadata[key]) === JSON.stringify(value)) {
        delete metadata[key];
        removed.push(key);
      }
    }
    delete metadata[SAMPLE_FLAG.key];
    delete metadata[ADDED_KEY];
    plan.push({ property_id: row.property_id, title: row.title, removed, metadata });
  }
  return plan;
}

// ---- sample details kept in the details table (property_details), not in the listing ------------------------------------
// `overlays` maps a listing's id to { details, sample_fields } as stored in that table.

// What each listing would gain in the details table. A field the listing already has, or that staff already set, is left alone.
export function planOverlay(rows, overlays) {
  const plan = [];
  for (const row of rows) {
    const sample = DETAILS[row.title];
    if (!sample) continue;
    const existing = overlays.get(row.property_id) ?? { details: {}, sample_fields: [] };
    const details = { ...existing.details };
    const added = [];
    for (const [key, value] of Object.entries(sample)) {
      if (key in (row.metadata ?? {}) || key in details) continue;
      details[key] = value;
      added.push(key);
    }
    if (!added.length) continue;
    plan.push({ property_id: row.property_id, title: row.title, added, details, sample_fields: [...new Set([...(existing.sample_fields ?? []), ...added])] });
  }
  return plan;
}

// Takes back sample fields that are still unchanged. A field staff changed is theirs and stays. No details left means the row goes.
export function planOverlayRemove(rows, overlays) {
  const plan = [];
  for (const row of rows) {
    const sample = DETAILS[row.title];
    const existing = overlays.get(row.property_id);
    if (!sample || !existing) continue;
    const mine = new Set(existing.sample_fields ?? []);
    const details = { ...existing.details };
    const removed = [];
    for (const [key, value] of Object.entries(sample)) {
      if (mine.has(key) && key in details && JSON.stringify(details[key]) === JSON.stringify(value)) {
        delete details[key];
        removed.push(key);
      }
    }
    if (!removed.length) continue;
    plan.push({ property_id: row.property_id, title: row.title, removed, details, sample_fields: [...mine].filter((k) => !removed.includes(k) && k in details) });
  }
  return plan;
}

// Sample details that were written into a listing's metadata move to the details table, and the listing goes back as it was.
export function planMove(rows, overlays) {
  const plan = [];
  for (const row of rows) {
    if (row.metadata?.[SAMPLE_FLAG.key] !== SAMPLE_FLAG.value) continue;
    const keys = (row.metadata[ADDED_KEY] ?? []).filter((k) => k in row.metadata);
    const existing = overlays.get(row.property_id) ?? { details: {}, sample_fields: [] };
    const metadata = { ...row.metadata };
    const details = { ...existing.details };
    const moved = [];
    for (const key of keys) {
      if (!(key in details)) details[key] = metadata[key];
      delete metadata[key];
      moved.push(key);
    }
    delete metadata[SAMPLE_FLAG.key];
    delete metadata[ADDED_KEY];
    plan.push({ property_id: row.property_id, title: row.title, moved, details, sample_fields: [...new Set([...(existing.sample_fields ?? []), ...moved])], metadata });
  }
  return plan;
}

// The approved answers to add: one for "what is nearby" and one for "what is the area like", per area, unless one exists.
export function planAreaNotes(existing) {
  const have = new Set(existing.map((e) => `${e.scope}|${String(e.area ?? '').toLowerCase()}|${e.topic}`));
  const entries = [];
  for (const { area, answer } of AREA_NOTES) {
    for (const topic of Object.keys(TOPIC_TEXT)) {
      if (have.has(`area|${area.toLowerCase()}|${topic}`)) continue;
      entries.push({ scope: 'area', area, topic, keywords: [area.toLowerCase()], question: TOPIC_TEXT[topic](area), answer, active: true, created_by: 'sample-data' });
    }
  }
  return entries;
}

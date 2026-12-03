// Details staff add to a listing from the Listings tab: room sizes, garden, pets, water, security and so on.
// Stored beside the listing, not in it (see src/propertyDetails.js), and laid over it when the assistant reads the listing.
import { config } from '../config.js';
import { getDetails, saveDetails } from '../propertyDetails.js';
import { FIELD_GROUPS, FIELDS, labelOf, validateDetails, validateHidden } from '../propertyFields.js';

export function mountDetailRoutes(router, { supabase, requireStaff, requireJson }) {
  const propertyOr404 = async (id, response) => {
    const { data, error } = await supabase.from(config.propertiesTable).select('property_id,title,metadata').eq('property_id', id).maybeSingle();
    if (error) throw error;
    if (!data) response.status(404).json({ error: 'not_found' });
    return data;
  };

  // `listing` is what the listing itself says about the fields the editor knows, so staff can see what they would be overriding.
  const shape = (property, stored) => ({
    property: { id: property.property_id, title: property.title },
    groups: FIELD_GROUPS,
    details: stored?.details ?? {},
    hidden: stored?.hidden ?? [],
    listing: Object.fromEntries(FIELDS.filter((f) => property.metadata?.[f.key] !== undefined && property.metadata?.[f.key] !== null).map((f) => [f.key, property.metadata[f.key]])),
    updatedBy: stored?.updatedBy ?? null,
    updatedAt: stored?.updatedAt ?? null
  });

  router.get('/api/properties/:id/details', requireStaff(), async (request, response, next) => {
    try {
      const property = await propertyOr404(request.params.id, response);
      if (!property) return;
      response.json(shape(property, await getDetails(supabase, property.property_id)));
    } catch (error) {
      next(error);
    }
  });

  // Fields named in `details` are set; a null or blank one is cleared; fields not named are left alone.
  // `hidden`, when sent, is the full list of fields to treat as missing even though the listing gives them.
  router.put('/api/properties/:id/details', requireJson, requireStaff('admin'), async (request, response, next) => {
    try {
      const property = await propertyOr404(request.params.id, response);
      if (!property) return;
      const checked = validateDetails(request.body?.details);
      if (checked.error) return response.status(400).json({ error: 'invalid', message: checked.error });
      let hidden;
      if (request.body?.hidden !== undefined) {
        const list = validateHidden(request.body.hidden);
        if (list.error) return response.status(400).json({ error: 'invalid', message: list.error });
        hidden = list.value;
        const both = hidden.find((key) => checked.value[key] !== null && checked.value[key] !== undefined);
        if (both) return response.status(400).json({ error: 'invalid', message: `${labelOf(both)} cannot be given a value and hidden at once.` });
      }
      await saveDetails(supabase, property.property_id, checked.value, request.staff?.email ?? null, { hidden });
      response.json(shape(property, await getDetails(supabase, property.property_id)));
    } catch (error) {
      next(error);
    }
  });
}

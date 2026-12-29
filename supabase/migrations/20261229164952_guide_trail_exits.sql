-- Emergency exits of a guide's trail: where a group can leave it for a road.
-- Null until the trail map has worked them out. Private like the rest of the trail.

alter table public.guide_trails
  add column exits jsonb check (jsonb_typeof(exits) = 'array' and octet_length(exits::text) < 300000);
grant insert (exits), update (exits) on public.guide_trails to authenticated;

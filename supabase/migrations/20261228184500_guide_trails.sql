-- Trails a guide saves to their account, used by the trail map and the tour planner.
--
-- Private: a guide reads and changes only their own trails. Riders, other guides and
-- visitors see nothing.

create table public.guide_trails (
  id uuid primary key default gen_random_uuid(),
  guide_id uuid not null default auth.uid() references public.guides (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  country text not null check (country ~ '^[A-Z]{2}$'), -- ISO 3166 code
  region text not null check (region = btrim(region) and char_length(region) between 1 and 80),
  -- Worked out from the slope, unless the guide corrected it.
  level text not null check (level in ('beginner', 'intermediate', 'advanced', 'expert')),
  level_by_guide boolean not null default false,
  grade text not null default '' check (grade in ('', 'S0', 'S1', 'S2', 'S3', 'S4', 'S5')),
  type text not null check (type in ('Downhill', 'Climb', 'Mixed')),
  notes text not null default '' check (char_length(notes) <= 5000),
  source text not null default '' check (char_length(source) <= 300), -- name of the uploaded file
  -- The line as [longitude, latitude, optional height], and its numbers from trail-map/terrain.js.
  coords jsonb not null check (jsonb_typeof(coords) = 'array' and octet_length(coords::text) < 3000000),
  stats jsonb not null check (jsonb_typeof(stats) = 'object' and octet_length(stats::text) < 300000),
  created_at timestamptz not null default now()
);
create index guide_trails_place_idx on public.guide_trails (guide_id, country, region);

alter table public.guide_trails enable row level security;
revoke all on public.guide_trails from anon, authenticated;
grant select, delete on public.guide_trails to authenticated;
grant insert (name, country, region, level, level_by_guide, grade, type, notes, source, coords, stats),
      update (name, country, region, level, level_by_guide, grade, type, notes, coords, stats)
  on public.guide_trails to authenticated;

create policy "Guides read their own trails" on public.guide_trails
  for select to authenticated using (guide_id = (select auth.uid()));
create policy "Guides add their own trails" on public.guide_trails
  for insert to authenticated with check (guide_id = (select auth.uid()));
create policy "Guides update their own trails" on public.guide_trails
  for update to authenticated
  using (guide_id = (select auth.uid())) with check (guide_id = (select auth.uid()));
create policy "Guides delete their own trails" on public.guide_trails
  for delete to authenticated using (guide_id = (select auth.uid()));

-- Guide profiles, and riders sharing their level with a guide they pick from a list.
--
-- One account can hold a rider profile, a guide profile or both.
--
-- Who can see what:
--   * Every signed-in account sees the list of guides (name and area).
--   * A rider sees which guides they share with, and can stop at any time.
--   * A guide gets level and totals of the riders who share with them through
--     my_riders(), never rides, files, locations, email or user id.

create table public.guides (
  id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  area text not null check (char_length(btrim(area)) between 1 and 80),
  created_at timestamptz not null default now()
);
-- Riders pick a guide by name, so two guides can't have the same one.
create unique index guides_name_key on public.guides (lower(btrim(name)));

create table public.profile_shares (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  guide_id uuid not null references public.guides (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (rider_id, guide_id)
);
create index profile_shares_guide_id_idx on public.profile_shares (guide_id);

alter table public.guides enable row level security;
alter table public.profile_shares enable row level security;

revoke all on public.guides, public.profile_shares from anon, authenticated;
grant select, delete on public.guides to authenticated;
grant insert (name, area), update (name, area) on public.guides to authenticated;
grant select, delete on public.profile_shares to authenticated;
grant insert (guide_id) on public.profile_shares to authenticated;

create policy "Signed-in people see the guides" on public.guides
  for select to authenticated using (true);
create policy "Guides create their own profile" on public.guides
  for insert to authenticated with check (id = (select auth.uid()));
create policy "Guides update their own profile" on public.guides
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "Guides delete their own profile" on public.guides
  for delete to authenticated using (id = (select auth.uid()));

-- Only the rider's side reads this table. Guides go through the functions below.
create policy "Riders see their own shares" on public.profile_shares
  for select to authenticated using (rider_id = (select auth.uid()));
create policy "Riders share their own profile" on public.profile_shares
  for insert to authenticated with check (rider_id = (select auth.uid()));
create policy "Riders stop their own shares" on public.profile_shares
  for delete to authenticated using (rider_id = (select auth.uid()));

-- Everything a guide sees about the riders who share with them. Same columns as
-- get_shared_profile(): add one here only if riders agreed to share it.
create function public.my_riders()
returns table (
  share_id uuid, shared_at timestamptz,
  display_name text, ebike boolean, level smallint, score real, climb_score real,
  descent_score real, climb_vam real, steepest_descent real, confidence text,
  trails_only boolean, ride_count integer, km real, ascent real, descent real,
  level_updated_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at,
         p.display_name, p.ebike, p.level, p.score, p.climb_score, p.descent_score,
         p.climb_vam, p.steepest_descent, p.confidence, p.trails_only, p.ride_count,
         p.km, p.ascent, p.descent, p.level_updated_at
  from public.profile_shares s
  join public.profiles p on p.id = s.rider_id
  where s.guide_id = (select auth.uid())
  order by p.display_name, s.id;
$$;

-- Lets a guide take a rider off their list.
create function public.remove_rider(share uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.profile_shares where id = share and guide_id = (select auth.uid());
$$;

revoke all on function public.my_riders(), public.remove_rider(uuid) from public, anon, authenticated;
grant execute on function public.my_riders(), public.remove_rider(uuid) to authenticated;

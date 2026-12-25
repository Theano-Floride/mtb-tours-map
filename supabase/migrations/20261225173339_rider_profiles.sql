-- Rider profiles, private rides and share links.
--
-- Who can see what:
--   * A signed-in rider reads and changes only their own profile, rides and files.
--   * Anyone holding a share link gets level and totals through get_shared_profile(),
--     never rides, files, locations, email or user id.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  ebike boolean not null default false,
  -- Result of the level estimator, all null until there is enough riding to judge.
  level smallint check (level between 1 and 4),
  score real check (score between 1 and 4),
  climb_score real check (climb_score between 1 and 4),
  descent_score real check (descent_score between 1 and 4),
  climb_vam real check (climb_vam >= 0),
  steepest_descent real check (steepest_descent between 0 and 100),
  confidence text check (confidence in ('low', 'medium', 'high')),
  trails_only boolean not null default false,
  -- Totals over all saved rides.
  ride_count integer not null default 0 check (ride_count >= 0),
  km real not null default 0 check (km >= 0),
  ascent real not null default 0 check (ascent >= 0),
  descent real not null default 0 check (descent >= 0),
  level_updated_at timestamptz,
  share_token text unique,
  created_at timestamptz not null default now()
);

create table public.rides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  file_path text not null,
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  ridden_at timestamptz,
  km real not null check (km >= 0),
  hours real not null check (hours >= 0),
  ascent real not null check (ascent >= 0),
  descent real not null check (descent >= 0),
  -- True when every stretch has a surface looked up in OpenStreetMap.
  surface_known boolean not null default false,
  -- 100 m stretches as [distance, height change, seconds, surface]; no coordinates.
  stretches jsonb not null
    check (jsonb_typeof(stretches) = 'array' and octet_length(stretches::text) < 1000000),
  created_at timestamptz not null default now(),
  unique (user_id, file_hash),
  check (file_path like user_id::text || '/%')
);

alter table public.profiles enable row level security;
alter table public.rides enable row level security;

-- New Supabase projects grant nothing by default, older ones grant everything.
-- Start from nothing so both end up the same.
revoke all on public.profiles, public.rides from anon, authenticated;

grant select on public.profiles to authenticated;
-- share_token is left out: only the functions below may set it, so it is always random.
grant insert (id, display_name) on public.profiles to authenticated;
grant update (display_name, ebike, level, score, climb_score, descent_score, climb_vam,
              steepest_descent, confidence, trails_only, ride_count, km, ascent, descent,
              level_updated_at)
  on public.profiles to authenticated;
grant select, insert, delete on public.rides to authenticated;
grant update (surface_known, stretches) on public.rides to authenticated;

create policy "Riders read their own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "Riders create their own profile" on public.profiles
  for insert to authenticated with check (id = (select auth.uid()));
create policy "Riders update their own profile" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Riders read their own rides" on public.rides
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Riders add their own rides" on public.rides
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Riders update their own rides" on public.rides
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Riders delete their own rides" on public.rides
  for delete to authenticated using (user_id = (select auth.uid()));

-- Original GPX/FIT files, stored as <user id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('rides', 'rides', false, 20971520);

create policy "Riders upload their own ride files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Riders read their own ride files" on storage.objects
  for select to authenticated
  using (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Riders delete their own ride files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Turns sharing on (with a new link, so any older one stops working) or off.
create function public.set_sharing(enabled boolean) returns text
language sql volatile security definer set search_path = '' as $$
  update public.profiles
  set share_token = case when enabled then
    replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') end
  where id = (select auth.uid())
  returning share_token;
$$;

-- Everything a guide sees. Add a column here only if riders agreed to share it.
create function public.get_shared_profile(token text)
returns table (
  display_name text, ebike boolean, level smallint, score real, climb_score real,
  descent_score real, climb_vam real, steepest_descent real, confidence text,
  trails_only boolean, ride_count integer, km real, ascent real, descent real,
  level_updated_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select p.display_name, p.ebike, p.level, p.score, p.climb_score, p.descent_score,
         p.climb_vam, p.steepest_descent, p.confidence, p.trails_only, p.ride_count,
         p.km, p.ascent, p.descent, p.level_updated_at
  from public.profiles p
  where p.share_token = token;
$$;

-- Removes the account with its profile and rides. The page deletes the files first,
-- because Supabase only allows that through the Storage API.
create function public.delete_my_account() returns void
language sql volatile security definer set search_path = '' as $$
  delete from auth.users where id = (select auth.uid());
$$;

revoke all on function public.set_sharing(boolean), public.get_shared_profile(text),
  public.delete_my_account() from public, anon, authenticated;
grant execute on function public.set_sharing(boolean), public.delete_my_account() to authenticated;
grant execute on function public.get_shared_profile(text) to anon, authenticated;

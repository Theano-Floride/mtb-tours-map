-- Agency profiles, saved tour plans, and agencies sharing a plan with a guide.
--
-- From here on there are three kinds of profile, and one account can hold any of them:
--   * rider (profiles): shares their level with agencies, or by link.
--   * guide (guides): free. Sees the plans agencies share, and keeps their own trails.
--   * agency (agencies): what "guides" used to be. Riders, own trails, plans, paid tools.
--
-- Who can see what, on top of the earlier migrations:
--   * Every signed-in account sees the lists of agencies and guides (name and area).
--   * An agency reads and changes only its own plans, all through the functions below.
--   * A guide sees a plan only while the agency shares it: schedule, notes, trails, and the
--     name and level of the riders in it. Never rides, files, locations or email.
--   * A rider who stops sharing disappears from every plan at once, because plans point to
--     the share and never copy the rider's name.

create table public.agencies (
  id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  area text not null check (char_length(btrim(area)) between 1 and 80),
  created_at timestamptz not null default now()
);
create unique index agencies_name_key on public.agencies (lower(btrim(name)));

alter table public.agencies enable row level security;
revoke all on public.agencies from anon, authenticated;
grant select, delete on public.agencies to authenticated;
grant insert (name, area), update (name, area) on public.agencies to authenticated;

create policy "Signed-in people see the agencies" on public.agencies
  for select to authenticated using (true);
create policy "Agencies create their own profile" on public.agencies
  for insert to authenticated with check (id = (select auth.uid()));
create policy "Agencies update their own profile" on public.agencies
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "Agencies delete their own profile" on public.agencies
  for delete to authenticated using (id = (select auth.uid()));

-- Guides from before could do all of this, so each one also becomes an agency.
insert into public.agencies (id, name, area, created_at)
select id, name, area, created_at from public.guides;

-- ---------- riders share with agencies ----------

alter table public.profile_shares drop constraint profile_shares_guide_id_fkey;
alter table public.profile_shares rename column guide_id to agency_id;
alter table public.profile_shares add constraint profile_shares_agency_id_fkey
  foreign key (agency_id) references public.agencies (id) on delete cascade;
alter index public.profile_shares_guide_id_idx rename to profile_shares_agency_id_idx;

-- Same columns as before. Add one only if riders agreed to share it.
create or replace function public.my_riders()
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
  where s.agency_id = (select auth.uid())
  order by p.display_name, s.id;
$$;

create or replace function public.remove_rider(share uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.profile_shares where id = share and agency_id = (select auth.uid());
$$;

-- ---------- the paid plan belongs to the agency ----------

-- The table keeps its name, guide_plans, and its guide_name and guide_id columns: they now
-- hold the agency's. The owner still unlocks an account by setting paid_until there.
create or replace function public.my_plan()
returns table (unlocked boolean, plan text, requested_at timestamptz, paid_until date)
language sql stable security definer set search_path = '' as $$
  select coalesce(p.paid_until >= current_date, false), p.plan, p.requested_at, p.paid_until
  from public.agencies a
  left join public.guide_plans p on p.guide_id = a.id
  where a.id = (select auth.uid());
$$;

create or replace function public.request_plan(chosen text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.guide_plans (guide_name, email, plan, requested_at, guide_id)
  select a.name, coalesce(u.email, ''), chosen, now(), a.id
  from public.agencies a join auth.users u on u.id = a.id
  where a.id = (select auth.uid()) and chosen is not null
  on conflict (guide_id) do update
  set guide_name = excluded.guide_name, email = excluded.email,
      plan = excluded.plan, requested_at = excluded.requested_at;
$$;

-- ---------- trails: guides and agencies keep their own ----------

-- guide_id is the account that owns the trail, whichever of the two profiles it has.
alter table public.guide_trails drop constraint guide_trails_guide_id_fkey;
alter table public.guide_trails add constraint guide_trails_guide_id_fkey
  foreign key (guide_id) references auth.users (id) on delete cascade;

alter policy "Guides add their own trails" on public.guide_trails
  with check (guide_id = (select auth.uid()) and (
    exists (select 1 from public.guides g where g.id = (select auth.uid()))
    or exists (select 1 from public.agencies a where a.id = (select auth.uid()))));

-- The trails go when the last of the two profiles does.
create function public.drop_unowned_trails() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.guides where id = old.id)
     and not exists (select 1 from public.agencies where id = old.id) then
    delete from public.guide_trails where guide_id = old.id;
  end if;
  return null;
end $$;
revoke all on function public.drop_unowned_trails() from public, anon, authenticated;
create trigger drop_trails after delete on public.guides
  for each row execute function public.drop_unowned_trails();
create trigger drop_trails after delete on public.agencies
  for each row execute function public.drop_unowned_trails();

-- ---------- tour plans ----------

create table public.tour_plans (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  tour_date date,
  notes text not null default '' check (char_length(notes) <= 5000),
  -- What the planner needs to open the plan again.
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) < 20000),
  -- What people read: { place, start, level, pace, dh, cl, km, end, items: [...] }.
  schedule jsonb not null check (jsonb_typeof(schedule->'items') = 'array' and octet_length(schedule::text) < 100000),
  -- Copies of the trails in riding order, as they were when the plan was saved.
  trails jsonb not null check (jsonb_typeof(trails) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tour_plans_agency_id_idx on public.tour_plans (agency_id);

create table public.plan_riders (
  plan_id uuid not null references public.tour_plans (id) on delete cascade,
  share_id uuid not null references public.profile_shares (id) on delete cascade,
  primary key (plan_id, share_id)
);
create index plan_riders_share_id_idx on public.plan_riders (share_id);

create table public.plan_guides (
  plan_id uuid not null references public.tour_plans (id) on delete cascade,
  guide_id uuid not null references public.guides (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (plan_id, guide_id)
);
create index plan_guides_guide_id_idx on public.plan_guides (guide_id);

-- Nobody reaches these tables directly, only through the functions.
alter table public.tour_plans enable row level security;
alter table public.plan_riders enable row level security;
alter table public.plan_guides enable row level security;
revoke all on public.tour_plans, public.plan_riders, public.plan_guides from anon, authenticated;

-- Saves a new plan (plan is null) or changes one. Needs an agency with a paid plan.
-- Trails and riders that are not this agency's are left out.
create function public.save_tour_plan(
  plan uuid, new_title text, new_date date, new_notes text,
  new_settings jsonb, new_schedule jsonb, trail_ids uuid[], rider_shares uuid[]
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  saved uuid;
  copies jsonb;
begin
  if not exists (
    select 1 from public.agencies a join public.guide_plans p on p.guide_id = a.id
    where a.id = me and p.paid_until >= current_date
  ) then
    raise exception 'Saving tour plans needs an agency plan' using errcode = '42501';
  end if;
  if cardinality(trail_ids) > 30 or cardinality(rider_shares) > 200 then
    raise exception 'Too many trails or riders in one plan' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) - 'guide_id' - 'created_at' order by o.at), '[]')
  into copies
  from (select id, min(at) as at from unnest(trail_ids) with ordinality as x (id, at) group by id) o
  join public.guide_trails t on t.id = o.id and t.guide_id = me;

  if plan is null then
    insert into public.tour_plans (agency_id, title, tour_date, notes, settings, schedule, trails)
    values (me, btrim(new_title), new_date, coalesce(new_notes, ''), new_settings, new_schedule, copies)
    returning id into saved;
  else
    update public.tour_plans
    set title = btrim(new_title), tour_date = new_date, notes = coalesce(new_notes, ''),
        settings = new_settings, schedule = new_schedule, trails = copies, updated_at = now()
    where id = plan and agency_id = me
    returning id into saved;
    if saved is null then
      raise exception 'This plan no longer exists' using errcode = 'P0002';
    end if;
    delete from public.plan_riders where plan_id = saved;
  end if;

  insert into public.plan_riders (plan_id, share_id)
  select saved, s.id from public.profile_shares s
  where s.agency_id = me and s.id = any (rider_shares);
  return saved;
end $$;

-- The agency's own plans, newest tour first, with the guides who have each one.
create function public.my_tour_plans()
returns table (id uuid, title text, tour_date date, schedule jsonb, updated_at timestamptz, guides jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, p.tour_date, p.schedule - 'items', p.updated_at,
         coalesce((select jsonb_agg(g.name order by g.name)
                   from public.plan_guides s join public.guides g on g.id = s.guide_id
                   where s.plan_id = p.id), '[]')
  from public.tour_plans p
  where p.agency_id = (select auth.uid())
  order by p.tour_date desc nulls first, p.created_at desc;
$$;

-- The plans agencies share with this guide.
create function public.plans_for_me()
returns table (id uuid, title text, tour_date date, schedule jsonb, updated_at timestamptz, agency text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, p.tour_date, p.schedule - 'items', p.updated_at, a.name
  from public.plan_guides s
  join public.tour_plans p on p.id = s.plan_id
  join public.agencies a on a.id = p.agency_id
  where s.guide_id = (select auth.uid())
  order by p.tour_date desc nulls first, s.created_at desc;
$$;

-- One plan, for its agency or for a guide it is shared with. No row for anyone else.
-- Only the agency gets what it needs to edit and share: settings, share ids and guides.
create function public.get_tour_plan(plan uuid)
returns table (
  id uuid, mine boolean, agency text, title text, tour_date date, notes text, settings jsonb,
  schedule jsonb, trails jsonb, updated_at timestamptz, riders jsonb, guides jsonb
)
language sql stable security definer set search_path = '' as $$
  select p.id, own.mine, a.name, p.title, p.tour_date, p.notes,
         case when own.mine then p.settings end,
         p.schedule, p.trails, p.updated_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'share_id', case when own.mine then s.id end,
             'name', r.display_name, 'ebike', r.ebike, 'level', r.level,
             'climb_score', r.climb_score, 'descent_score', r.descent_score,
             'confidence', r.confidence) order by r.display_name, s.id)
           from public.plan_riders pr
           join public.profile_shares s on s.id = pr.share_id
           join public.profiles r on r.id = s.rider_id
           where pr.plan_id = p.id), '[]'),
         case when own.mine then coalesce((
           select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'area', g.area) order by g.name)
           from public.plan_guides s join public.guides g on g.id = s.guide_id
           where s.plan_id = p.id), '[]') end
  from public.tour_plans p
  join public.agencies a on a.id = p.agency_id
  cross join lateral (select p.agency_id = (select auth.uid()) as mine) own
  where p.id = plan
    and (own.mine or exists (select 1 from public.plan_guides s
                             where s.plan_id = p.id and s.guide_id = (select auth.uid())));
$$;

-- Trails of every plan shared with this guide, for the emergency page.
create function public.plan_trails_for_me()
returns table (id text, name text, region text, coords jsonb, exits jsonb)
language sql stable security definer set search_path = '' as $$
  select distinct on (t.value->>'id') t.value->>'id', t.value->>'name', p.title, t.value->'coords', t.value->'exits'
  from public.plan_guides s
  join public.tour_plans p on p.id = s.plan_id
  cross join lateral jsonb_array_elements(p.trails) t
  where s.guide_id = (select auth.uid())
  order by t.value->>'id', p.updated_at desc;
$$;

create function public.share_tour_plan(plan uuid, guide uuid) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.plan_guides (plan_id, guide_id)
  select p.id, guide from public.tour_plans p
  where p.id = plan and p.agency_id = (select auth.uid())
  on conflict do nothing;
$$;

-- The agency stops sharing with a guide, or the guide takes the plan off their own list.
create function public.unshare_tour_plan(plan uuid, guide uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.plan_guides s using public.tour_plans p
  where p.id = s.plan_id and s.plan_id = plan and s.guide_id = guide
    and (select auth.uid()) in (p.agency_id, s.guide_id);
$$;

create function public.delete_tour_plan(plan uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.tour_plans where id = plan and agency_id = (select auth.uid());
$$;

revoke all on function
  public.save_tour_plan(uuid, text, date, text, jsonb, jsonb, uuid[], uuid[]),
  public.my_tour_plans(), public.plans_for_me(), public.get_tour_plan(uuid),
  public.plan_trails_for_me(), public.share_tour_plan(uuid, uuid),
  public.unshare_tour_plan(uuid, uuid), public.delete_tour_plan(uuid)
  from public, anon, authenticated;
grant execute on function
  public.save_tour_plan(uuid, text, date, text, jsonb, jsonb, uuid[], uuid[]),
  public.my_tour_plans(), public.plans_for_me(), public.get_tour_plan(uuid),
  public.plan_trails_for_me(), public.share_tour_plan(uuid, uuid),
  public.unshare_tour_plan(uuid, uuid), public.delete_tour_plan(uuid)
  to authenticated;

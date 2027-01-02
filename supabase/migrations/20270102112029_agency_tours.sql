-- The agency's dashboard: its tours, what is booked for each one, and the money received.
--
-- Only the agency itself reads or changes its tours. Guides and riders never see them.
-- Adding and changing needs a paid plan, like saving a tour plan. Reading and deleting do not,
-- so an agency whose plan ended never loses hold of its own data.

create table public.agency_tours (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null default auth.uid() references public.agencies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  starts_on date not null,
  ends_on date not null,
  riders smallint not null check (riders between 1 and 500),
  guide text not null default '' check (char_length(guide) <= 60),
  accommodation_done boolean not null default false,
  bikes_done boolean not null default false,
  guide_done boolean not null default false,
  price numeric(10,2) not null default 0 check (price between 0 and 9999999),
  received numeric(10,2) not null default 0 check (received between 0 and 9999999),
  created_at timestamptz not null default now(),
  check (ends_on between starts_on and starts_on + 365)
);
create index agency_tours_agency_id_idx on public.agency_tours (agency_id);

alter table public.agency_tours enable row level security;
revoke all on public.agency_tours from anon, authenticated;
grant select, delete on public.agency_tours to authenticated;
grant insert (title, starts_on, ends_on, riders, guide, accommodation_done, bikes_done, guide_done, price, received),
      update (title, starts_on, ends_on, riders, guide, accommodation_done, bikes_done, guide_done, price, received)
  on public.agency_tours to authenticated;

create policy "Agencies see their own tours" on public.agency_tours
  for select to authenticated using (agency_id = (select auth.uid()));
create policy "Agencies with a plan add tours" on public.agency_tours
  for insert to authenticated
  with check (agency_id = (select auth.uid()) and (select unlocked from public.my_plan()));
create policy "Agencies with a plan change their tours" on public.agency_tours
  for update to authenticated
  using (agency_id = (select auth.uid()))
  with check (agency_id = (select auth.uid()) and (select unlocked from public.my_plan()));
create policy "Agencies delete their own tours" on public.agency_tours
  for delete to authenticated using (agency_id = (select auth.uid()));

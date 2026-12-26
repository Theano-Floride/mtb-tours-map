-- Paid access to the tour planner and tour calculator.
--
-- There is no card payment yet. A guide asks for a plan, the site owner arranges the
-- payment and then sets paid_until by hand in the Supabase Table Editor.
--
-- Nobody can read or change this table from the website. A guide sees only their own
-- plan, through my_plan(), and can only ask for one, through request_plan().

create table public.guide_plans (
  -- Name and email are copied here so the owner sees whom to contact in one place.
  guide_name text not null,
  email text not null,
  plan text check (plan in ('month', 'year')), -- null: access given without a plan
  requested_at timestamptz,
  paid_until date, -- last day of access; empty means locked
  guide_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.guide_plans enable row level security;
revoke all on public.guide_plans from anon, authenticated;

-- One row for a guide, none for anyone else.
create function public.my_plan()
returns table (unlocked boolean, plan text, requested_at timestamptz, paid_until date)
language sql stable security definer set search_path = '' as $$
  select coalesce(p.paid_until >= current_date, false), p.plan, p.requested_at, p.paid_until
  from public.guides g
  left join public.guide_plans p on p.guide_id = g.id
  where g.id = (select auth.uid());
$$;

-- Asks for a plan. Never touches paid_until.
create function public.request_plan(chosen text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.guide_plans (guide_name, email, plan, requested_at, guide_id)
  select g.name, coalesce(u.email, ''), chosen, now(), g.id
  from public.guides g join auth.users u on u.id = g.id
  where g.id = (select auth.uid()) and chosen is not null
  on conflict (guide_id) do update
  set guide_name = excluded.guide_name, email = excluded.email,
      plan = excluded.plan, requested_at = excluded.requested_at;
$$;

revoke all on function public.my_plan(), public.request_plan(text) from public, anon, authenticated;
grant execute on function public.my_plan(), public.request_plan(text) to authenticated;

-- Guides from before plans existed keep their access.
insert into public.guide_plans (guide_name, email, paid_until, guide_id)
select g.name, coalesce(u.email, ''), date '2099-12-31', g.id
from public.guides g join auth.users u on u.id = g.id;

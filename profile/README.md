# Rider, guide and agency profiles

One account can hold any of three profiles:

- **Rider** (free): uploads GPX/FIT rides, sees their level, and shares it with an agency picked from a list, or by link.
- **Agency** (paid tools): sees the riders who shared (only name, level and totals), ticks who is coming, builds and saves
  tour plans, prices them, and shares a plan with guides.
- **Guide** (free): sees the plans agencies share, with the name and level of their riders, opens their trails on the trail map
  and saves them in the emergency page.

- `index.html`, `app.js`: sign-in, the rider's page and sharing
- `agency.js`: the agency's page. The guide's page is small and lives in `app.js`
- `../plan/`: one saved tour plan, as the guide reads it and the agency shares it. `../planner/?plan=` changes it,
  `../trail-map/?plan=` shows its trails
- `../dashboard/`: the agency's tours, with ticks for what is booked and the money received (table `agency_tours`, private to the agency)
- `../group.js`: the group level from the ticked riders, shared with `../planner/`; the ticks stay in sessionStorage (`mtb-group`)
- `share.html`, `share.js`: what someone with the link sees
- `../access.js`, `../access.css`: agency plans (the paid ones), and the lock on the tour planner and calculator
- `../guide-trails.js`: a guide's or agency's saved trails, shared by the trail map and the tour planner
- `level-card.js`: the level summary both pages draw
- `../rider-level/engine.js`: the level estimator, shared with the rider level page
- `../supabase/migrations/`: tables, access rules and sharing functions
- `../config.js`: site name, Supabase URL and publishable key

When you change a script or stylesheet, raise the `?v=` number wherever a page loads it. Browsers keep
these files for about 10 minutes, and a new page running an old script leaves buttons that do nothing.

## Turning it on

1. Run the migrations in the Supabase project.
2. Put the project URL and **publishable** key in `config.js`. Never a secret or `service_role` key: this repo is public.
3. In Supabase under Authentication > URL Configuration, set the Site URL to the live `profile/` address. Confirmation links land there.
4. Supabase's built-in email only reaches members of the Supabase team, so only they can sign up while "Confirm email" is on. To let other riders in, connect an email service (or, for a small test, turn "Confirm email" off). Password reset emails follow the same limit.

## Paid plans

The dashboard, tour planner and tour calculator open for agencies with a plan (prices in `../access.js` and `../index.html`).
There is no card payment yet: an agency asks for a plan, and the owner unlocks it in Supabase. Table Editor >
`guide_plans` > the agency's row (the table kept its old name) > set `paid_until` to the last day of access. Access ends by itself after that day.

Saving a tour plan or a dashboard tour is checked in the database too. Plans already shared stay readable after the paid plan ends.

Adding `?sample` to `dashboard/`, `planner/`, `calculator/`, `plan/` or `profile/share.html` shows visitors a sample with made-up data. Nothing is saved.

## Known limits

- The plan is stored and checked in the database, but the lock on these pages runs in the browser and this repo is
  public, so someone technical could get around it.
- Anyone who can sign up can list themselves as a guide or agency under any free name; nobody checks that they are that company.
- The level is computed in the rider's browser, so a determined rider could save a false one.
- Surface lookup sends points along the route to OpenStreetMap Overpass servers, without the rider's name.

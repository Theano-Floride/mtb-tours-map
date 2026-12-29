# Rider and guide profiles

Riders sign up, upload GPX/FIT rides and see their level. They share it with a guide or company picked from a
list, or by link. Guides see the riders who shared, tick who is coming (there or in the tour planner) and plan for that group.
One account can hold a rider profile, a guide profile or both. A guide sees only name, level and totals.

- `index.html`, `app.js`: sign-in, the rider's page and sharing
- `guide.js`: the guide's page
- `../group.js`: the group level from the ticked riders, shared with `../planner/`; the ticks stay in sessionStorage (`mtb-group`)
- `share.html`, `share.js`: what the guide sees
- `../access.js`, `../access.css`: guide plans, and the lock on the tour planner and calculator
- `../guide-trails.js`: a guide's saved trails, shared by the trail map and the tour planner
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

## Guide plans

The tour planner and tour calculator open for guides with a plan (prices in `../access.js` and `../index.html`).
There is no card payment yet: a guide asks for a plan, and the owner unlocks it in Supabase. Table Editor >
`guide_plans` > the guide's row > set `paid_until` to the last day of access. Access ends by itself after that day.

Adding `?sample` to `planner/`, `calculator/` or `profile/share.html` shows visitors a sample with made-up data. Nothing is saved.

## Known limits

- The plan is stored and checked in the database, but the lock on the two pages runs in the browser and this repo is
  public, so someone technical could get around it.
- Anyone who can sign up can list themselves as a guide under any free name; nobody checks that they are that company.
- The level is computed in the rider's browser, so a determined rider could save a false one.
- Surface lookup sends points along the route to OpenStreetMap Overpass servers, without the rider's name.

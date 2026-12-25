# Rider profiles

Riders sign up, upload GPX/FIT rides and send a guide a link that shows only their level and totals.

- `index.html`, `app.js`: the rider's page
- `share.html`, `share.js`: what the guide sees
- `level-card.js`: the level summary both pages draw
- `../rider-level/engine.js`: the level estimator, shared with the rider level page
- `../supabase/migrations/`: tables, access rules and sharing functions
- `../config.js`: site name, Supabase URL and publishable key

When you change a script or stylesheet, raise the `?v=` number wherever a page loads it. Browsers keep
these files for about 10 minutes, and a new page running an old script leaves buttons that do nothing.

## Turning it on

1. Run the migration in the Supabase project.
2. Put the project URL and **publishable** key in `config.js`. Never a secret or `service_role` key: this repo is public.
3. In Supabase under Authentication > URL Configuration, set the Site URL to the live `profile/` address. Confirmation links land there.
4. Supabase's built-in email only reaches members of the Supabase team, so only they can sign up while "Confirm email" is on. To let other riders in, connect an email service (or, for a small test, turn "Confirm email" off). Password reset emails follow the same limit.

## Known limits

- The level is computed in the rider's browser, so a determined rider could save a false one.
- Surface lookup sends points along the route to OpenStreetMap Overpass servers, without the rider's name.

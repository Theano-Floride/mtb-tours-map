# Rider profiles

Riders sign up, upload GPX/FIT rides and send a guide a link that shows only their level and totals.

- `index.html`, `app.js`: the rider's page
- `share.html`, `share.js`: what the guide sees
- `level-card.js`: the level summary both pages draw
- `../rider-level/engine.js`: the level estimator, shared with the rider level page
- `../supabase/migrations/`: tables, access rules and sharing functions
- `../config.js`: site name, Supabase URL and publishable key

## Turning it on

1. Run the migration in the Supabase project.
2. Put the project URL and **publishable** key in `config.js`. Never a secret or `service_role` key: this repo is public.
3. In Supabase under Authentication, set the Site URL and allowed redirect to the live address.
4. Until an email service is connected, turn off "Confirm email": Supabase's built-in email only reaches members of the Supabase team. Password reset has to wait for the same reason.

## Known limits

- The level is computed in the rider's browser, so a determined rider could save a false one.
- Surface lookup sends points along the route to OpenStreetMap Overpass servers, without the rider's name.

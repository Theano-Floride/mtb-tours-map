// The riders coming on a tour, shared by the guide's profile page and the tour planner.
// Only their share ids are kept, in this tab. Names and levels always come fresh from my_riders().
const GROUP_KEY = 'mtb-group';

function savedShares() {
  try { return JSON.parse(sessionStorage.getItem(GROUP_KEY))?.shares ?? []; } catch { return []; }
}
function saveShares(shares) {
  if (shares.length) sessionStorage.setItem(GROUP_KEY, JSON.stringify({ shares }));
  else sessionStorage.removeItem(GROUP_KEY);
}

// Scores run from 1 to 4 and round down to a level, like the estimator does.
const levelOf = (score) => Math.min(4, Math.max(1, Math.floor(score + 1e-6)));

// What the whole group can ride: trails for its weakest descender, pace of its slowest climber.
function groupLevels(riders) {
  const side = (key) => {
    const rider = riders.filter((r) => r[key] != null)
      .reduce((low, r) => (!low || r[key] < low[key] ? r : low), null);
    return rider && { level: levelOf(rider[key]), name: rider.display_name };
  };
  return { descent: side('descent_score'), climb: side('climb_score') };
}

// What the guide should know before trusting those levels, one sentence each.
function groupNotes(riders) {
  const notes = [];
  const names = (list) => list.map((r) => r.display_name).join(', ');
  const unknown = riders.filter((r) => r.descent_score == null || r.climb_score == null);
  if (unknown.length) notes.push(`Not enough rides to judge: ${names(unknown)}. Ask about their level before you ride, because the plan can’t fully count them.`);
  const unsure = riders.filter((r) => r.level && r.confidence === 'low');
  if (unsure.length) notes.push(`Level based on very few rides: ${names(unsure)}.`);
  const ebikes = riders.filter((r) => r.ebike).length;
  if (ebikes && ebikes < riders.length) notes.push(`${ebikes} of ${riders.length} on an e-bike.`);
  return notes;
}

// Agency plans: the price cards, and the lock on the dashboard, tour planner and tour calculator.
// Prices also appear on the home page (index.html).
const PLANS = {
  month: { name: 'Monthly', price: '€10', per: 'a month' },
  year: { name: 'Yearly', price: '€100', per: 'a year' },
};

const planDay = (date) => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function planNode(tag, className, textContent, ...children) {
  const node = Object.assign(document.createElement(tag), { className, textContent });
  node.append(...children);
  return node;
}

// The answer of my_plan(): null when the account has no agency profile.
async function loadPlan(db) {
  const { data, error } = await db.rpc('my_plan');
  if (error) throw error;
  return data[0] ?? null;
}

// Where an agency stands, in one sentence.
function planStatus({ unlocked, plan, requested_at: asked, paid_until: until }) {
  if (unlocked) return until >= '2090' ? 'Unlocked.' : `Unlocked until ${planDay(until)}.`; // 2099 means no end date
  if (asked && !(until && asked.slice(0, 10) <= until)) {
    return `You asked for the ${PLANS[plan].name.toLowerCase()} plan on ${planDay(asked)}. We will email you about payment and then unlock the tools.`;
  }
  if (until) return `Your plan ended on ${planDay(until)}. Choose one to continue.`;
  return 'Choose a plan to unlock them.';
}

// Price cards. With `choose`, each one gets a button that asks for that plan.
function planCards(choose) {
  return planNode('div', 'plans', '', ...Object.entries(PLANS).map(([id, { name, price, per }]) => {
    const card = planNode('div', 'plan', '', planNode('b', '', price), planNode('span', '', per));
    if (choose) {
      const button = planNode('button', 'plan-button', `Choose ${name.toLowerCase()}`);
      button.type = 'button';
      button.onclick = () => choose(id, button);
      card.append(button);
    }
    return card;
  }));
}

// Fills `box` with an agency's plan and lets them ask for one.
function drawPlan(box, db, plan) {
  const status = planNode('p', 'plan-status', planStatus(plan));
  status.setAttribute('role', 'status');
  if (plan.unlocked) return box.replaceChildren(status);
  const cards = planCards(async (id, button) => {
    button.disabled = true;
    try {
      const { error } = await db.rpc('request_plan', { chosen: id });
      if (error) throw error;
      drawPlan(box, db, await loadPlan(db));
      box.querySelector('.plan-status').scrollIntoView({ block: 'nearest' });
    } catch {
      status.textContent = 'That didn’t work. Check your connection and try again.';
      button.disabled = false;
    }
  });
  box.replaceChildren(status, cards, planNode('p', 'plan-note', 'Nothing is charged now. We email you first about how to pay.'));
}

// Opens a tool page for agencies with a plan. The page starts with class="locked" on <html>,
// which hides everything marked .tool-only, and has an empty #gate to explain why.
// This lock lives in the browser: it keeps the tools for agencies that pay, but the page's
// code is public, so never put anything secret behind it.
// `onOpen` gets the database connection once the agency is let in.
// With ?sample in the address anyone can look around, with made-up data and nothing saved.
const isSample = new URLSearchParams(location.search).has('sample');

async function guardTool(toolName, sampleNote, onOpen = () => {}) {
  const gate = document.getElementById('gate');
  const link = (href, text, quiet) => Object.assign(planNode('a', `plan-button${quiet ? ' quiet' : ''}`, text), { href });
  const explain = (text, ...rest) => gate.replaceChildren(planNode('h1', '', toolName), planNode('p', '', text), ...rest);
  if (isSample) {
    document.documentElement.classList.replace('locked', 'sample');
    return gate.replaceChildren(planNode('p', '', `Sample with made-up data. ${sampleNote}`), link('../profile/?as=agency', 'Create an agency profile'));
  }
  explain('Checking your access…');
  try {
    const db = supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey);
    const { data: { session } } = await db.auth.getSession();
    const plan = session && await loadPlan(db);
    if (plan?.unlocked) {
      document.documentElement.classList.remove('locked');
      gate.remove();
      onOpen(db);
      return;
    }
    const offer = 'The dashboard, tour planner and tour calculator are for agencies with a plan. One plan unlocks all three.';
    if (plan) {
      const box = planNode('div', '', '');
      explain(offer, box);
      return drawPlan(box, db, plan);
    }
    const next = planNode('div', 'plan-actions', '', link('../profile/?as=agency', session ? 'Add an agency profile' : 'Create an agency profile'));
    if (!session) next.append(link('../profile/?signin', 'Sign in', true));
    next.append(link('?sample', 'See a sample', true));
    explain(offer, planCards(), next);
  } catch {
    const retry = planNode('button', 'plan-button', 'Try again');
    retry.type = 'button';
    retry.onclick = () => guardTool(toolName, sampleNote, onOpen);
    explain('We couldn’t check your access. Check your connection.', retry);
  }
}

// Riders on the home page picture. Each one follows a drawn trail: slower uphill,
// faster downhill, out of sight where the trail goes behind a ridge.
{
const NS = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion:reduce)');
const JERSEYS = ['#f4552f', '#ffd23e', '#2f7de0', '#f6f3e8', '#e0397c', '#ff8a1f', '#35c3c1'];
// trail: 0 is the ridge from Paphos Forest to Machairas, 1 to 4 are the descents.
const RIDERS = [
  { trail: 4, start: .10 }, { trail: 4, start: .045 }, { trail: 4, start: .155 },
  { trail: 4, start: .66 }, { trail: 4, start: .72 },
  { trail: 0, start: .25 }, { trail: 1, start: .45 }, { trail: 2, start: .5 }, { trail: 3, start: .7 },
];
const WHEEL = 7, REAR = -11, FRONT = 11, CRANK = 3.4;

const make = (tag, attrs, parent) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.append(node);
  return node;
};

function drawRider(parent, jersey) {
  const g = make('g', { class: 'rider' }, parent);
  const line = (d, stroke, width) => make('path', { d, style: `stroke:${stroke};stroke-width:${width}` }, g);
  make('ellipse', { cx: 0, cy: WHEEL + .6, rx: 17, ry: 2, fill: '#101a10', opacity: .35 }, g);
  const farLeg = line('', '#141c22', 2.8);
  const wheels = [REAR, FRONT].map((x) => {
    const w = make('g', {}, g);
    make('circle', { r: WHEEL - .8, style: 'fill:rgb(255 255 255 / .28);stroke:#12181a;stroke-width:2' }, w);
    make('path', { d: 'M-5.6 0H5.6M0-5.6V5.6', style: 'stroke:#e8ece6;stroke-width:.7' }, w);
    return { node: w, x };
  });
  line(`M${REAR} 0L-1 0L-4-9.5L7.5-11L-1 0M${REAR} 0L-4-9.5M${FRONT} 0L7.5-11L7-14.5L9.5-15`, '#f3f5ee', 1.9);
  const nearLeg = line('', '#26333b', 3);
  const body = line('', jersey, 5.4);
  const arm = line('', jersey, 2.6);
  const head = make('g', {}, g);
  make('circle', { r: 3.1, style: 'fill:#e3b48f;stroke:none' }, head);
  make('path', { d: 'M-4 0A4 4 0 0 1 4.6-.6Z', style: `fill:#fff;stroke:#12181a;stroke-width:.7` }, head);
  return { g, farLeg, nearLeg, wheels, body, arm, head };
}

// Hip to foot with the knee bent forward.
function leg(hip, angle) {
  const foot = [-1 + CRANK * Math.cos(angle), CRANK * Math.sin(angle)];
  const dx = foot[0] - hip[0], dy = foot[1] - hip[1], dist = Math.hypot(dx, dy), bone = 9.6;
  const bend = Math.sqrt(Math.max(0, bone * bone - dist * dist / 4));
  const knee = [(hip[0] + foot[0]) / 2 + bend * dy / dist, (hip[1] + foot[1]) / 2 - bend * dx / dist];
  return `M${hip}L${knee}L${foot}`;
}

function start(svg) {
  const layer = svg.querySelector('.riders'), tall = svg.classList.contains('tall');
  const routes = [...svg.querySelectorAll('.route')].map((path) => {
    const length = path.getTotalLength(), n = Math.ceil(length / 3);
    return {
      length, n,
      points: Array.from({ length: n + 1 }, (_, i) => path.getPointAtLength(length * i / n)),
      hidden: path.dataset.hidden ? path.dataset.hidden.split(',').map((r) => r.split(' ').map(Number)) : [],
    };
  });
  const at = (route, t) => {
    const x = Math.max(0, Math.min(1, t)) * route.n, i = Math.min(route.n - 1, Math.floor(x)), f = x - i;
    const a = route.points[i], b = route.points[i + 1];
    return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f];
  };
  const list = tall ? RIDERS.filter((_, i) => i !== 2 && i !== 4) : RIDERS;
  const riders = list.map((r, i) => {
    const route = routes[r.trail];
    return { route, t: r.start, descent: r.trail < 4, face: 1, tilt: 0, show: 1, spin: i, parts: drawRider(layer, JERSEYS[i % JERSEYS.length]) };
  });
  const size = tall ? .82 : 1.12;

  function place(r, dt) {
    const reach = 9 / r.route.length;
    const [x, y] = at(r.route, r.t), a = at(r.route, r.t - reach), b = at(r.route, r.t + reach);
    const dx = b[0] - a[0], dy = b[1] - a[1], run = Math.hypot(dx, dy) || 1, slope = dy / run;
    const speed = r.descent ? 26 : 15 + 14 * slope;
    r.t += speed * dt / r.route.length;
    if (r.t > 1) r.t = 0;
    if (Math.abs(dx) > run * .22) r.face = Math.sign(dx);
    const target = Math.max(-28, Math.min(28, Math.atan2(dy, Math.abs(dx)) * 180 / Math.PI));
    const ease = dt ? Math.min(1, dt * 5) : 1;
    r.tilt += (target - r.tilt) * ease;
    const behind = r.route.hidden.some(([p, q]) => r.t >= p && r.t <= q);
    r.show += ((behind ? 0 : 1) - r.show) * ease;
    const ends = Math.min(1, r.t * r.route.length / 14, (1 - r.t) * r.route.length / 14);
    r.spin += speed * dt / WHEEL;

    const { g, farLeg, nearLeg, wheels, body, arm, head } = r.parts, down = r.tilt > 8;
    g.setAttribute('opacity', (r.show * Math.max(0, ends)).toFixed(2));
    g.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${size * r.face} ${size}) rotate(${r.tilt.toFixed(1)}) translate(0 ${-WHEEL})`);
    for (const w of wheels) w.node.setAttribute('transform', `translate(${w.x} 0) rotate(${(r.spin * 57.3 % 360).toFixed(0)})`);
    // Seated and pedalling on the way up, off the saddle with level pedals on the way down.
    const hip = down ? [-7, -14.5] : [-4.5, -12.5], shoulder = down ? [1.5, -21] : [2.5, -22.5];
    const pedal = down ? 0 : r.spin * .55;
    farLeg.setAttribute('d', leg(hip, pedal + Math.PI));
    nearLeg.setAttribute('d', leg(hip, pedal));
    body.setAttribute('d', `M${hip}L${shoulder}`);
    arm.setAttribute('d', `M${shoulder}L${down ? [6.5, -19.5] : [6, -17.5]}L9.5-15`);
    head.setAttribute('transform', `translate(${shoulder[0] + 2.6} ${shoulder[1] - 4.6})`);
  }
  riders.forEach((r) => place(r, 0));

  let last = 0, frame = 0, seen = false;
  const tick = (now) => {
    const dt = Math.min(.05, (now - last) / 1000);
    last = now;
    riders.forEach((r) => place(r, dt));
    frame = requestAnimationFrame(tick);
  };
  const update = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (seen && !still.matches) { last = performance.now(); frame = requestAnimationFrame(tick); }
  };
  still.addEventListener('change', update);
  // Only the picture in use, and only while it is on screen.
  new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; update(); }).observe(svg);
}
document.querySelectorAll('.scene svg').forEach(start);
}

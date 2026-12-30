// The enduro rider on the home page picture. Follows the ridge trail from left to right:
// slower uphill, faster downhill.
{
const NS = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion:reduce)');
const WHEEL = 8.6, REAR = -15, FRONT = 17, BB = [-2, 1], CRANK = 3.8, CADENCE = 2.6;

const make = (tag, attrs, parent) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.append(node);
  return node;
};

function drawRider(parent) {
  const g = make('g', { class: 'rider' }, parent);
  const line = (d, stroke, width, to = g) => make('path', { d, style: `stroke:${stroke};stroke-width:${width}` }, to);
  const leg = () => ({ skin: line('', '#d9a37c', 2.8), shorts: line('', '#1d262c', 4.8), pad: line('', '#0f1518', 3.8), shoe: line('', '#0f1518', 2.6) });
  make('ellipse', { cx: 1, cy: WHEEL + .8, rx: 25, ry: 2.4, fill: '#101a10', opacity: .35 }, g);
  const farLeg = leg();
  const wheels = [REAR, FRONT].map((x) => {
    const w = make('g', {}, g);
    make('circle', { r: WHEEL - .4, style: 'fill:none;stroke:#0d1113;stroke-width:1.6;stroke-dasharray:1.5 1.2' }, w);
    make('circle', { r: WHEEL - 1.7, style: 'fill:rgb(20 28 30 / .22);stroke:#14191b;stroke-width:2.6' }, w);
    make('circle', { r: WHEEL - 3.2, style: 'fill:none;stroke:#cfd6d2;stroke-width:.6' }, w);
    line('M-5.4 0H5.4M0-5.4V5.4M-3.8-3.8L3.8 3.8M-3.8 3.8L3.8-3.8', '#dfe5e0', .45, w);
    make('circle', { r: 2.3, style: 'fill:none;stroke:#aab4b2;stroke-width:.9' }, w);
    return { node: w, x };
  });
  // Rear triangle, coil shock, low frame, dropper post and saddle, long fork, wide bar.
  line(`M${REAR} 0L${BB}M${REAR} 0L-4.6-7.4`, '#c8420c', 1.9);
  line('M-4.2-7L3.6-5.6', '#14191b', 2.6);
  line('M-3-6.8L2.4-5.8', '#ffd23e', 2.2).style.strokeDasharray = '.8 .7';
  line(`M${BB}L-5-9.4M-5-9.4L9.6-13.8`, '#ff5a1f', 2.3);
  line(`M${BB}L10-12.6`, '#ff5a1f', 3.5);
  line('M-5-9.4L-6.3-14', '#14191b', 1.5);
  line('M-10-14.8L-3.4-14.2', '#14191b', 2);
  line('M9.4-15L13-7.4', '#d9b45a', 2);
  line(`M12.6-8.2L${FRONT} 0`, '#14191b', 3.1);
  line('M9.4-15L9-17.2L7.6-18.4', '#14191b', 2);
  make('circle', { cx: BB[0], cy: BB[1], r: 2.4, style: 'fill:#14191b;stroke:#aab4b2;stroke-width:.6' }, g);
  const crank = line('', '#aab4b2', 1.3);
  const nearLeg = leg();
  const pack = line('', '#28323a', 4.6);
  const body = line('', '#1f8fd6', 6.6);
  const stripe = line('', '#d3e67c', 1.5);
  const arm = line('', '#1f8fd6', 3.3);
  const forearm = line('', '#1874b0', 2.7);
  const glove = make('circle', { r: 1.7, style: 'fill:#14191b;stroke:none' }, g);
  // Full-face helmet with visor and goggles.
  const head = make('g', {}, g);
  make('path', { d: 'M-4.6 1.6C-5.8-5.6 4.4-6.6 5-1L5.2 1.4L6.6 3.4L4.4 5L-1.6 4.4C-3.4 4.2-4.4 3.2-4.6 1.6Z', style: 'fill:#f6f3e8;stroke:#14191b;stroke-width:.8' }, head);
  make('path', { d: 'M1-1.4L5.2-1.2L5.4 1.4L1.6 1.6Z', style: 'fill:#ff8a1f;stroke:#14191b;stroke-width:.8' }, head);
  make('path', { d: 'M.6-3.4L8.6-4.6L5-1.9Z', style: 'fill:#ff5a1f;stroke:#14191b;stroke-width:.6' }, head);
  return { g, farLeg, nearLeg, wheels, crank, pack, body, stripe, arm, forearm, glove, head };
}

const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

// Hip to pedal with the knee bent forward.
function setLeg(leg, hip, pedal) {
  const dx = pedal[0] - hip[0], dy = pedal[1] - hip[1], dist = Math.hypot(dx, dy), bone = 11.8;
  const bend = Math.sqrt(Math.max(0, bone * bone - dist * dist / 4));
  const knee = [(hip[0] + pedal[0]) / 2 + bend * dy / dist, (hip[1] + pedal[1]) / 2 - bend * dx / dist];
  leg.skin.setAttribute('d', `M${knee}L${pedal}`);
  leg.shorts.setAttribute('d', `M${hip}L${mix(hip, knee, .8)}`);
  leg.pad.setAttribute('d', `M${mix(hip, knee, .96)}L${knee}L${mix(knee, pedal, .3)}`);
  leg.shoe.setAttribute('d', `M${pedal[0] - 1.8} ${pedal[1] - .6}L${pedal[0] + 2.8} ${pedal[1] - .2}`);
}

function start(svg) {
  const path = svg.querySelector('.route'), tall = svg.classList.contains('tall');
  const length = path.getTotalLength(), n = Math.ceil(length / 3);
  const points = Array.from({ length: n + 1 }, (_, i) => path.getPointAtLength(length * i / n));
  const at = (t) => {
    const x = Math.max(0, Math.min(1, t)) * n, i = Math.min(n - 1, Math.floor(x));
    return mix([points[i].x, points[i].y], [points[i + 1].x, points[i + 1].y], x - i);
  };
  const parts = drawRider(svg.querySelector('.riders'));
  const size = tall ? .92 : 1.3;
  let t = tall ? .2 : .14, tilt = 0, crouch = 0, downhill = false, spin = 0, turn = 0, time = 0;

  function place(dt) {
    const reach = 24 * size / length, [x, y] = at(t), a = at(t - reach), b = at(t + reach);
    const angle = Math.atan2(b[1] - a[1], Math.max(1, Math.abs(b[0] - a[0]))) * 180 / Math.PI;
    const speed = (tall ? .6 : 1) * (32 + 16 * Math.max(-1, Math.min(1, angle / 30)));
    const ease = dt ? Math.min(1, dt * 2.5) : 1;
    time += dt;
    t += speed * dt / length;
    if (t > 1) t = 0;
    tilt += (Math.max(-34, Math.min(34, angle)) - tilt) * ease;
    if (tilt > 9) downhill = true;
    else if (tilt < 3) downhill = false;
    crouch += ((downhill ? 1 : 0) - crouch) * ease;
    // About 25 turns a minute; downhill the pedals glide to level and stay there.
    const whole = 2 * Math.PI;
    if (downhill) turn += Math.min((Math.ceil(turn / whole - 1e-3) * whole - turn), CADENCE * dt);
    else turn += CADENCE * dt;
    spin += speed * dt / WHEEL;
    const ends = Math.min(1, t * length / 18, (1 - t) * length / 18);

    const { g, farLeg, nearLeg, wheels, crank, pack, body, stripe, arm, forearm, glove, head } = parts;
    g.setAttribute('opacity', Math.max(0, ends).toFixed(2));
    g.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${size}) rotate(${tilt.toFixed(1)}) translate(0 ${-WHEEL})`);
    for (const w of wheels) w.node.setAttribute('transform', `translate(${w.x} 0) rotate(${(spin * 57.3 % 360).toFixed(0)})`);
    // Seated and pedalling uphill; standing low over the bike with level pedals downhill.
    const bob = crouch * Math.sin(time * 3.2) * .4;
    const hip = mix([-6.6, -17], [-11, -19.5 + bob], crouch), shoulder = mix([2.4, -29], [2.2, -26 + bob], crouch);
    const foot = [CRANK * Math.cos(turn), CRANK * Math.sin(turn)];
    const near = [BB[0] + foot[0], BB[1] + foot[1]], far = [BB[0] - foot[0], BB[1] - foot[1]];
    setLeg(farLeg, hip, far);
    setLeg(nearLeg, hip, near);
    crank.setAttribute('d', `M${far}L${near}`);
    const back = mix(hip, shoulder, .42);
    pack.setAttribute('d', `M${back[0] - 2.6} ${back[1] - 2.2}L${shoulder[0] - 3.4} ${shoulder[1] - 1.6}`);
    body.setAttribute('d', `M${hip}L${shoulder}`);
    stripe.setAttribute('d', `M${mix(hip, shoulder, .25)}L${mix(hip, shoulder, .8)}`);
    const elbow = mix([6.6, -22.6], [8.4, -24.6 + bob], crouch), hand = [7.8, -18.6];
    arm.setAttribute('d', `M${shoulder}L${elbow}`);
    forearm.setAttribute('d', `M${elbow}L${hand}`);
    glove.setAttribute('cx', hand[0]);
    glove.setAttribute('cy', hand[1]);
    head.setAttribute('transform', `translate(${shoulder[0] + 3} ${shoulder[1] - 6.6}) rotate(${(-tilt * .5).toFixed(1)})`);
  }
  place(0);

  let last = 0, frame = 0, seen = false;
  const tick = (now) => {
    place(Math.min(.05, (now - last) / 1000));
    last = now;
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

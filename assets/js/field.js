'use strict';

// Easter egg: a vector field behind the page. Move the mouse over the empty background to see it.
//   click: sink    right-click: source    hold: stronger    drag: shoot a ball    Esc: reset
//   F: hide the page and play. Three holes with points sit between random sources and sinks, placed so that
//      aiming straight rarely works. When all are hit, the next round starts.

(() => {
  if (!matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;

  const GRID = 20;            // distance between arrows in px
  const REACH = 240;          // radius around the cursor in which arrows appear
  const STRENGTH = 90000;     // acceleration = STRENGTH / distance, so circular orbits always run at 300 px/s
  const MAX_CHARGE = 6;       // strength of a sink or source after holding the button for about 2 s
  const CAPTURE = 11;         // a sink swallows balls closer than this
  const LAUNCH = 5;           // launch speed per px of pull
  const MAX_SPEED = 450;      // fastest launch in px/s, slow enough that the field always matters
  const MIN_SHOT = 200;       // in the game, shots, sinks and sources only count this far away from the holes
  // straight: how many of 100 full-speed shots aimed straight at the hole may hit it at most
  const HOLES = [{ points: 50, r: 13, straight: 3 }, { points: 20, r: 18, straight: 15 }, { points: 10, r: 24, straight: 35 }];
  const WAVE_SPEED = 850;     // px/s of the wave that runs through the arrows after a hit
  const WAVE_FRONT = 120, WAVE_TAIL = 230; // how softly the wave rises and fades in px
  const WAVE_LEVELS = 24;     // brightness steps of the wave
  const STEP = 1 / 240;       // physics time step in s

  const root = document.documentElement;
  const canvas = document.createElement("canvas");
  canvas.className = "field";
  canvas.setAttribute("aria-hidden", "true");
  const hint = document.createElement("p");
  hint.className = "field-hint";
  hint.setAttribute("aria-hidden", "true");
  document.body.append(canvas, hint);
  const ctx = canvas.getContext("2d");

  let arrows = [], charges = [], balls = [], rings = [], holes = [], waves = [];
  let mouse = { x: 0, y: 0 }, onBackground = false, glow = 0;
  let press = null;           // mouse button held down: { x, y, start, charge, canShoot }
  let running = false, last = 0, debt = 0;
  let playing = false, score = 0, shots = 0, nextRound = 0;

  function resize() {
    const scale = devicePixelRatio;
    canvas.width = innerWidth * scale;
    canvas.height = innerHeight * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    arrows = [];
    for (let y = GRID / 2; y < innerHeight; y += GRID) {
      for (let x = GRID / 2; x < innerWidth; x += GRID) arrows.push({ x, y, u: 0, v: 0 });
    }
    // new round once resizing stops, if a hole is now off screen
    if (holes.some(h => h.x > root.clientWidth - h.r || h.y > innerHeight - h.r)) nextRound = performance.now() + 300;
    wake();
  }

  // ---------- Physics

  function fieldAt(x, y) {
    let fx = 0, fy = 0;
    for (const c of charges) {
      const dx = x - c.x, dy = y - c.y, k = c.q / (dx * dx + dy * dy + 60);
      fx += dx * k;
      fy += dy * k;
    }
    return [fx, fy];
  }

  function advance(ball) {
    const [fx, fy] = fieldAt(ball.x, ball.y);
    ball.vx += fx * STRENGTH * STEP;
    ball.vy += fy * STRENGTH * STEP;
    ball.x += ball.vx * STEP;
    ball.y += ball.vy * STEP;
    ball.age += STEP;
    return charges.find(c => c.q < 0 && Math.hypot(c.x - ball.x, c.y - ball.y) < CAPTURE);
  }

  const ballAt = (x, y, angle, speed) => ({
    x, y, startX: x, startY: y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), age: 0, trail: []
  });

  function newBall() {
    const dx = press.x - mouse.x, dy = press.y - mouse.y;
    return ballAt(press.x, press.y, Math.atan2(dy, dx), Math.min(MAX_SPEED, Math.hypot(dx, dy) * LAUNCH));
  }

  const pulled = () => press?.canShoot && Math.hypot(mouse.x - press.x, mouse.y - press.y) > 10;

  function simulate() {
    balls = balls.filter(ball => {
      const sink = advance(ball);
      if (sink) rings.push({ x: sink.x, y: sink.y, age: 0 });
      const hole = holes.find(h => Math.hypot(h.x - ball.x, h.y - ball.y) < h.r && farEnough(h, ball.startX, ball.startY));
      if (hole) hit(hole);
      return !sink && !hole && !isGone(ball) && ball.age < 30;
    });
  }

  // ---------- Game

  const random = (min, max) => min + Math.random() * (max - min);
  const farEnough = (hole, x, y) => Math.hypot(hole.x - x, hole.y - y) >= MIN_SHOT;

  const tooClose = (x, y) => playing && holes.some(h => !farEnough(h, x, y));

  const isGone = ball => ball.x < -400 || ball.y < -400 || ball.x > innerWidth + 400 || ball.y > innerHeight + 400;

  // number of simulated shots that hit within the given time, stops counting at the limit
  function countHits(hole, tries, limit, seconds, shoot) {
    let hits = 0;
    for (let i = 0; i < tries && hits < limit; i++) {
      const ball = shoot();
      while (ball.age < seconds && !isGone(ball) && !advance(ball)) {
        if (Math.hypot(hole.x - ball.x, hole.y - ball.y) < hole.r) {
          hits++;
          break;
        }
      }
    }
    return hits;
  }

  const randomSpot = margin => ({
    x: random(margin, root.clientWidth - margin), y: random(margin, innerHeight - margin - 40) // 40: the hint
  });

  function placeCharges() {
    charges = [];
    for (const sign of [1, 1, 1, -1, -1]) {
      let spot, gap = 260;
      do {
        spot = randomSpot(40);
        gap -= 4;
      } while (charges.some(c => Math.hypot(c.x - spot.x, c.y - spot.y) < gap));
      charges.push({ ...spot, q: sign * random(0.7, 1.5), fixed: true });
    }
  }

  // Puts the hole on the path of a simulated shot, so it can always be hit, but only where the path is
  // bent so much that aiming straight at the hole rarely works. Returns nothing if there is no such spot.
  // After the deadline any spot on a path will do, so that the page never stutters.
  function findHole(type, deadline) {
    for (let i = 0; i < 150; i++) {
      const start = randomSpot(20), ball = ballAt(start.x, start.y, random(0, 2 * Math.PI), random(250, MAX_SPEED));
      const duration = random(0.7, 1.8);
      let swallowed = false;
      while (ball.age < duration && !swallowed) swallowed = advance(ball);
      const hole = { ...type, x: ball.x, y: ball.y }, distance = o => Math.hypot(o.x - hole.x, o.y - hole.y);
      if (swallowed || hole.x < 50 || hole.y < 50 || hole.x > root.clientWidth - 50 || hole.y > innerHeight - 100
        || !farEnough(hole, start.x, start.y) || holes.some(h => distance(h) < 220)
        || charges.some(c => distance(c) < hole.r + 25) || !charges.some(c => distance(c) < 170)) continue;

      if (performance.now() > deadline) return hole;
      const straight = countHits(hole, 100, hole.straight + 1, 1.3, () => {
        const angle = random(0, 2 * Math.PI), d = random(MIN_SHOT, MIN_SHOT * 1.75);
        return ballAt(hole.x + d * Math.cos(angle), hole.y + d * Math.sin(angle), angle + Math.PI, MAX_SPEED);
      });
      if (straight <= hole.straight) return hole;
    }
  }

  function startRound() {
    nextRound = 0;
    balls = [];
    press = null;
    const deadline = performance.now() + 90;
    for (let attempt = 0; attempt < 10; attempt++) {
      placeCharges();
      holes = [];
      for (const type of HOLES) {
        const hole = findHole(type, deadline);
        if (hole) holes.push(hole);
      }
      if (holes.length === HOLES.length) break;
    }
    wake();
  }

  function hit(hole) {
    score += hole.points;
    holes = holes.filter(h => h !== hole);
    waves.push({ x: hole.x, y: hole.y, age: 0, points: hole.points, power: { 10: 0.6, 20: 0.72, 50: 0.9 }[hole.points] });
    if (!holes.length) nextRound = performance.now() + 1500;
    showHint();
  }

  function setPlaying(on) {
    playing = on;
    root.classList.toggle("field-only", on);
    score = shots = nextRound = 0;
    holes = [];
    charges = charges.filter(c => !c.fixed);
    if (on) startRound();
    showHint();
  }

  // ---------- Drawing

  // how strongly the waves lift an arrow (0 to 1) and in which direction they push it
  function waveAt(x, y) {
    let lift = 0, px = 0, py = 0;
    for (const w of waves) {
      const dx = x - w.x, dy = y - w.y, d = Math.hypot(dx, dy) || 1;
      const behind = w.age * WAVE_SPEED - d; // distance to the wave front, positive once it has passed
      if (behind < -2.5 * WAVE_FRONT || behind > 2.5 * WAVE_TAIL) continue;
      const k = w.power * Math.min(1, w.age * 4) * Math.exp(-((behind / (behind < 0 ? WAVE_FRONT : WAVE_TAIL)) ** 2));
      lift += k;
      px += dx / d * k;
      py += dy / d * k;
    }
    return [Math.min(1, lift), px, py];
  }

  function addArrow(path, x, y, c, s, scale) {
    const l = 6 * scale, h = 4 * scale, w = 2.5 * scale, tipX = x + c * l, tipY = y + s * l;
    path.moveTo(x - c * l, y - s * l);
    path.lineTo(tipX, tipY);
    path.moveTo(tipX - c * h - s * w, tipY - s * h + c * w);
    path.lineTo(tipX, tipY);
    path.lineTo(tipX - c * h + s * w, tipY - s * h - c * w);
  }

  function drawArrows(color, accent) {
    const levels = Array.from({ length: 8 }, () => new Path2D()), lit = Array.from({ length: WAVE_LEVELS }, () => new Path2D());
    for (const a of arrows) {
      let [u, v] = fieldAt(a.x, a.y);
      u *= 60;
      v *= 60;
      const dx = mouse.x - a.x, dy = mouse.y - a.y, d = Math.hypot(dx, dy) || 1;
      const pull = glow * Math.max(0, 1 - d / REACH);
      u += dx / d * pull;
      v += dy / d * pull;
      a.u += (u - a.u) * 0.15;
      a.v += (v - a.v) * 0.15;

      const size = Math.hypot(a.u, a.v), [lift, px, py] = waves.length ? waveAt(a.x, a.y) : [0, 0, 0];
      if (size < 0.06 && lift <= 0.01) continue;
      // the wave turns and grows the arrow while its grey fades into the accent colour
      const wu = a.u / (size || 1) + px * 3, wv = a.v / (size || 1) + py * 3, m = Math.hypot(wu, wv) || 1;
      const c = wu / m, s = wv / m, scale = 1 + lift * 0.35;
      const level = Math.min(7, Math.floor(size * 9 * Math.max(0, 1 - lift * 1.5)));
      if (size >= 0.06 && lift < 0.6) addArrow(levels[level], a.x, a.y, c, s, scale);
      if (lift > 0.01) addArrow(lit[Math.min(WAVE_LEVELS - 1, Math.floor(lift * WAVE_LEVELS))], a.x, a.y, c, s, scale);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    levels.forEach((path, i) => {
      ctx.globalAlpha = 0.08 + i * 0.06;
      ctx.stroke(path);
    });
    if (!waves.length) return;
    ctx.strokeStyle = accent;
    lit.forEach((path, i) => {
      ctx.globalAlpha = 0.8 * (i + 0.5) / WAVE_LEVELS;
      ctx.lineWidth = 1 + 0.6 * i / WAVE_LEVELS;
      ctx.stroke(path);
    });
  }

  function dot(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
  }

  function label(text, x, y, size) {
    ctx.font = `600 ${size}px Poppins, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + 1);
  }

  function draw() {
    const style = getComputedStyle(root);
    const accent = style.getPropertyValue("--accent"), text = style.getPropertyValue("--text");
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drawArrows(text, accent);

    ctx.strokeStyle = ctx.fillStyle = accent;
    ctx.lineWidth = 1.5;
    for (const hole of holes) {
      ctx.globalAlpha = 0.15;
      dot(hole.x, hole.y, hole.r);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      label(hole.points, hole.x, hole.y, 13);
      if (press && !farEnough(hole, press.x, press.y)) {
        ctx.globalAlpha = 0.4; // too close: show from where it counts
        ctx.setLineDash([4, 6]);
        dot(hole.x, hole.y, MIN_SHOT);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    for (const ring of rings) {
      ctx.globalAlpha = 1 - ring.age / 0.5;
      dot(ring.x, ring.y, 8 + ring.age * 60);
      ctx.stroke();
    }

    for (const w of waves) {
      if (w.age > 1.1) continue;
      ctx.globalAlpha = Math.min(1, (1.1 - w.age) * 2);
      label(`+${w.points}`, w.x, w.y - w.age * 30, 20 + 14 * Math.min(1, w.age * 6));
    }

    for (const ball of balls) {
      ball.trail.forEach(([x, y], i) => {
        ctx.globalAlpha = i / ball.trail.length * 0.5;
        dot(x, y, 1.5);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      dot(ball.x, ball.y, 4);
      ctx.fill();
    }

    if (pulled()) {
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      const dx = mouse.x - press.x, dy = mouse.y - press.y, stretch = Math.min(1, MAX_SPEED / LAUNCH / Math.hypot(dx, dy));
      ctx.moveTo(press.x, press.y);
      ctx.lineTo(press.x + dx * stretch, press.y + dy * stretch);
      ctx.stroke();
      const preview = newBall();
      const length = playing ? 60 : 240; // a shorter preview makes the game harder
      for (let i = 1; i < length && !advance(preview); i++) {
        if (i % 10) continue;
        ctx.globalAlpha = 0.7 * (1 - i / length);
        dot(preview.x, preview.y, 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      dot(press.x, press.y, 4);
      ctx.fill();
    }
  }

  // ---------- Loop, runs only while there is something to see

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // the charge grows while the button is held, unless it turns into a shot
    if (press?.charge) {
      const grown = Math.min(MAX_CHARGE, Math.max(0, now - press.start - 150) / 350);
      press.charge.q = pulled() || tooClose(press.x, press.y) ? 0 : press.charge.sign * grown;
    }
    if (nextRound && now > nextRound) startRound();
    glow += ((onBackground ? 1 : 0) - glow) * 0.1;
    for (debt += dt; debt >= STEP; debt -= STEP) simulate();
    balls.forEach(ball => {
      ball.trail.push([ball.x, ball.y]);
      if (ball.trail.length > 50) ball.trail.shift();
    });
    rings = rings.filter(ring => (ring.age += dt) < 0.5);
    const crossed = (Math.hypot(innerWidth, innerHeight) + 2.5 * WAVE_TAIL) / WAVE_SPEED;
    waves = waves.filter(w => (w.age += dt) < crossed);
    draw();

    running = playing || onBackground || glow > 0.01 || charges.length > 0 || balls.length > 0 || rings.length > 0 || waves.length > 0 || press !== null
      || arrows.some(a => Math.abs(a.u) + Math.abs(a.v) > 0.04);
    if (running) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  }

  function wake() {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }

  // ---------- Input, only on the empty background so the page itself is never affected

  const isBackground = event => event.clientX < root.clientWidth
    && [root, document.body, document.querySelector("main"), document.querySelector(".main-content")].includes(event.target);

  function release() {
    if (!press) return;
    const { x, y, charge } = press;
    const existing = charges.find(c => c !== charge && !c.fixed && Math.hypot(c.x - x, c.y - y) < 14);
    if (pulled()) {
      balls.push(newBall());
      shots++;
      if (balls.length > 30) balls.shift();
      charges = charges.filter(c => c !== charge);
    } else if (tooClose(x, y)) {
      charges = charges.filter(c => c !== charge);
    } else if (existing) {
      charges = charges.filter(c => c !== charge && c !== existing); // clicking an existing one removes it
    } else {
      charge.q = charge.sign * Math.max(1, Math.abs(charge.q));
      const own = charges.filter(c => !c.fixed);
      if (own.length > 12) charges = charges.filter(c => c !== own[0]);
    }
    press = null;
    showHint();
  }

  // stays until Esc
  function showHint() {
    hint.textContent = (playing ? `score ${score} · shots ${shots} · ` : "")
      + `drag: shoot · click: sink · right-click: source · hold: stronger · F: ${playing ? "back" : "play"} · Esc: quit`;
    hint.classList.add("visible");
  }

  window.addEventListener("mousemove", event => {
    mouse = { x: event.clientX, y: event.clientY };
    onBackground = press !== null || isBackground(event);
    if (onBackground) wake();
  });

  root.addEventListener("mouseleave", () => { onBackground = false; });

  window.addEventListener("mousedown", event => {
    if (press || event.button === 1 || !isBackground(event)) return;
    event.preventDefault(); // no text selection while dragging
    document.activeElement?.blur();
    const isSource = event.button === 2 || event.ctrlKey; // Ctrl+click is a right-click on a Mac
    mouse = { x: event.clientX, y: event.clientY };
    const charge = { ...mouse, sign: isSource ? 1 : -1, q: 0 };
    charges.push(charge);
    press = { ...mouse, start: performance.now(), charge, canShoot: !isSource };
    wake();
  });

  window.addEventListener("mouseup", release);

  window.addEventListener("contextmenu", event => {
    if (press || isBackground(event)) event.preventDefault();
  });

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (playing) setPlaying(false);
      charges = [];
      balls = [];
      waves = [];
      press = null;
      hint.classList.remove("visible");
    }
    const typing = event.target.matches?.("input, textarea");
    if (event.key.toLowerCase() === "f" && !event.repeat && !typing && !event.metaKey && !event.ctrlKey && !event.altKey
      && running) setPlaying(!playing);
  });

  window.addEventListener("blur", () => { release(); onBackground = false; });
  window.addEventListener("resize", resize);
  resize();
})();

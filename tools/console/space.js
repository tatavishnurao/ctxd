"use strict";
/* Deep-space panel: drifting stars, occasional shooting stars, and the LaTeX
 * (pre-rendered to MathML) for the selected algorithm. Decorative layer is aria-hidden;
 * the formula and its TeX source are real text. */
(function () {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cv, ctx, W = 380, H = 156, DPR = 1, stars = [], meteors = [], nextAt = 0, running = false, hot = 0;
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  function seedStars() {
    stars = [];
    for (let i = 0; i < 110; i += 1) {
      const z = rnd();
      stars.push({ x: rnd() * W, y: rnd() * H, z, r: 0.4 + z * 1.0, ph: rnd() * 6.28, sp: 0.4 + rnd() * 1.4 });
    }
  }
  function spawn(now, crimson) {
    const speed = 260 + rnd() * 220;
    const angle = 2.45 + rnd() * 0.35; // down and to the left
    meteors.push({ x: W * (0.45 + rnd() * 0.6), y: -10 + rnd() * H * 0.35,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 0, max: 0.9 + rnd() * 0.5,
      len: 40 + rnd() * 50, crimson: crimson === true });
  }
  function draw(now, dt) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = "#0b0b0d"; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W * 0.8, H * 0.1, 4, W * 0.8, H * 0.1, W * 0.9);
    g.addColorStop(0, "rgba(120,130,180,.10)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (const s of stars) {
      if (!RM) { s.x -= dt * (3 + s.z * 9) / 1000; if (s.x < -2) s.x = W + 2; }
      const tw = RM ? 0.8 : 0.55 + 0.45 * Math.sin(now * 0.001 * s.sp + s.ph);
      ctx.fillStyle = `rgba(242,242,240,${(0.25 + s.z * 0.6) * tw})`;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    for (const m of meteors) {
      m.life += dt / 1000; m.x += m.vx * dt / 1000; m.y += m.vy * dt / 1000;
      const a = Math.max(0, 1 - m.life / m.max), n = Math.hypot(m.vx, m.vy);
      const tx = m.x - (m.vx / n) * m.len, ty = m.y - (m.vy / n) * m.len;
      const grad = ctx.createLinearGradient(m.x, m.y, tx, ty);
      const c = m.crimson ? "220,20,60" : "242,242,240";
      grad.addColorStop(0, `rgba(${c},${a})`); grad.addColorStop(1, `rgba(${c},0)`);
      ctx.strokeStyle = grad; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();
    }
    meteors = meteors.filter((m) => m.life < m.max && m.y < H + 20 && m.x > -60);
  }
  let last = 0;
  function loop(now) {
    if (!running) return;
    const dt = Math.min(60, now - last || 16); last = now;
    if (now > nextAt) { spawn(now, rnd() < 0.15); nextAt = now + 1600 + rnd() * 2800; }
    if (hot > 0) { hot -= 1; if (hot % 6 === 0) spawn(now, false); }
    draw(now, dt);
    requestAnimationFrame(loop);
  }
  function resize() {
    const r = cv.getBoundingClientRect(); W = Math.max(200, Math.floor(r.width)); H = Math.max(100, Math.floor(r.height));
    DPR = Math.min(2, devicePixelRatio || 1); cv.width = W * DPR; cv.height = H * DPR; seedStars();
    if (RM) draw(0, 0);
  }
  const Space = {
    mount(opts) {
      cv = opts.canvas; ctx = cv.getContext("2d"); this.label = opts.label; this.formula = opts.formula; this.sub = opts.sub; this.tex = opts.tex; this.name = opts.name;
      resize(); new ResizeObserver(resize).observe(cv);
      if (!RM) { running = true; requestAnimationFrame(loop); }
      document.addEventListener("visibilitychange", () => {
        if (RM) return;
        if (document.hidden) running = false; else if (!running) { running = true; last = 0; requestAnimationFrame(loop); }
      });
    },
    show(key, caption) {
      const f = window.CTXD_FORMULAS[key]; if (!f) return;
      this.label.textContent = `${f.name} · ${caption || f.tag}`;
      this.formula.innerHTML = f.mathml; this.sub.innerHTML = f.subMathml; this.tex.textContent = f.tex;
      if (!RM) hot = 36;
    },
  };
  window.Space = Space;
})();

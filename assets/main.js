// Mobile navigation
const toggle = document.querySelector('.nav-toggle');
const nav = document.querySelector('.nav');
function setNav(open) {
    nav.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
}
toggle.addEventListener('click', () => setNav(!nav.classList.contains('open')));
nav.addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setNav(false); });

document.querySelector('[data-year]').textContent = new Date().getFullYear();

// Synthetic elevation: a few gaussian hills on a unit square
const hills = [[0.72, 0.3, 0.2, 1], [0.88, 0.75, 0.16, 0.8], [0.55, 0.85, 0.22, 0.6], [0.2, 0.2, 0.18, 0.5], [0.45, 0.45, 0.1, -0.35]];
const elevation = (x, y) => hills.reduce(
    (sum, [cx, cy, r, h]) => sum + h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r)), 0);

// Hero background: contour lines traced with marching squares
const terrain = document.querySelector('.terrain');
function drawContours() {
    const { width, height } = terrain.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    terrain.width = width * ratio;
    terrain.height = height * ratio;
    const ctx = terrain.getContext('2d');
    ctx.scale(ratio, ratio);
    const cell = 8;
    const size = Math.max(width, height);
    const value = (px, py) => elevation(px / size, py / size)
        + 0.05 * Math.sin(px / 70) * Math.cos(py / 90);
    for (let i = 0, level = -0.2; level < 1.1; level += 0.06, i++) {
        ctx.beginPath();
        for (let x = 0; x < width; x += cell) {
            for (let y = 0; y < height; y += cell) {
                const corners = [[x, y], [x + cell, y], [x + cell, y + cell], [x, y + cell]];
                const v = corners.map(([px, py]) => value(px, py) - level);
                const points = [];
                for (let k = 0; k < 4; k++) {
                    const n = (k + 1) % 4;
                    if (v[k] > 0 !== v[n] > 0) {
                        const t = v[k] / (v[k] - v[n]);
                        points.push([
                            corners[k][0] + t * (corners[n][0] - corners[k][0]),
                            corners[k][1] + t * (corners[n][1] - corners[k][1])]);
                    }
                }
                for (let k = 0; k + 1 < points.length; k += 2) {
                    ctx.moveTo(...points[k]);
                    ctx.lineTo(...points[k + 1]);
                }
            }
        }
        ctx.strokeStyle = `rgba(0, 230, 137, ${i % 5 === 0 ? 0.5 : 0.18})`;
        ctx.stroke();
    }
}
new ResizeObserver(drawContours).observe(terrain);

document.querySelector('.hero').addEventListener('pointermove', (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    document.querySelector('[data-lat]').textContent = (53 - 2 * (e.clientY - box.top) / box.height).toFixed(3);
    document.querySelector('[data-lon]').textContent = (4 + 2 * (e.clientX - box.left) / box.width).toFixed(3);
});

// Demo: weighted spatial multi-criteria evaluation on synthetic layers
const map = document.getElementById('smce');
const sliders = [...document.querySelectorAll('[data-criterion]')];
const CELLS = 32;
const riverX = (y) => 0.32 + 0.1 * Math.sin(y * 6);
const roadY = (x) => 0.68 - 0.35 * x;
const clamp = (v) => Math.max(0, Math.min(1, v));
const layers = {
    access: (x, y) => clamp(1 - Math.abs(y - roadY(x)) * 2.5),
    flood: (x, y) => clamp(Math.abs(x - riverX(y)) * 2 + elevation(x, y) * 0.6),
    nature: (x, y) => clamp(Math.hypot(x - 0.75, y - 0.35) * 2),
};

function drawLine(ctx, point, colour) {
    ctx.beginPath();
    for (let t = 0; t <= 1.001; t += 0.02) {
        const [x, y] = point(t);
        ctx.lineTo(x * map.width, y * map.height);
    }
    ctx.strokeStyle = colour;
    ctx.lineWidth = 5;
    ctx.stroke();
}

function drawMap() {
    const ctx = map.getContext('2d');
    const total = sliders.reduce((sum, s) => sum + Number(s.value), 0);
    const size = map.width / CELLS;
    let best = null;
    const cells = [];
    sliders.forEach((s) => {
        const share = total ? Math.round(100 * s.value / total) : 0;
        s.parentElement.querySelector('output').textContent = `${share}%`;
    });
    for (let i = 0; i < CELLS; i++) {
        for (let j = 0; j < CELLS; j++) {
            const x = (i + 0.5) / CELLS;
            const y = (j + 0.5) / CELLS;
            const score = total ? sliders.reduce(
                (sum, s) => sum + s.value * layers[s.dataset.criterion](x, y), 0) / total : 0;
            // Constraint: the river bed itself is excluded
            const excluded = Math.abs(x - riverX(y)) < 0.03;
            if (total && !excluded && (!best || score > best.score)) best = { x, y, score };
            cells.push({ i, j, score });
        }
    }
    // Stretch colours over the range of scores so differences stay visible
    const low = Math.min(...cells.map((c) => c.score));
    const range = Math.max(...cells.map((c) => c.score)) - low || 1;
    cells.forEach(({ i, j, score }) => {
        const t = ((score - low) / range) ** 1.6;
        ctx.fillStyle = `rgb(${16 - 16 * t}, ${36 + 194 * t}, ${32 + 105 * t})`;
        ctx.fillRect(i * size, j * size, size - 1, size - 1);
    });
    drawLine(ctx, (t) => [riverX(t), t], '#4aa8ff');
    drawLine(ctx, (t) => [t, roadY(t)], '#e8f2ef');
    if (best) {
        ctx.beginPath();
        // Keep the marker fully inside the map
        const inside = (v) => Math.max(20, Math.min(map.width - 20, v * map.width));
        ctx.arc(inside(best.x), inside(best.y), 16, 0, Math.PI * 2);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 6;
        ctx.stroke();
    }
}
sliders.forEach((s) => s.addEventListener('input', drawMap));
drawMap();

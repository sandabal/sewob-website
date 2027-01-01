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

// Demo: weighted spatial multi-criteria evaluation on a map of Utrecht.
// UTRECHT comes from utrecht-data.js: distance grids built from open map data.
const map = document.getElementById('smce');
const sliders = [...document.querySelectorAll('[data-criterion]')];
const overlay = document.getElementById('overlay');
const zoomButton = document.getElementById('zoom');
const { grid } = UTRECHT;
const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const excluded = decode(UTRECHT.excluded);

// Turn distance in metres into a 0..1 suitability score per cell
const layer = (name, score) => Float32Array.from(decode(UTRECHT[name]), (v) => score(v * UTRECHT.step));
const layers = {
    station: layer('station', (d) => Math.exp(-d / 1200)),
    water: layer('water', (d) => 1 - Math.exp(-d / 200)),
    green: layer('green', (d) => Math.exp(-d / 400)),
};

const heat = document.createElement('canvas');
heat.width = heat.height = grid;
const basemap = new Image();
let best = null;
let zoom = null; // centre of the zoomed view, as fractions of the map

function evaluate() {
    const total = sliders.reduce((sum, s) => sum + Number(s.value), 0);
    sliders.forEach((s) => {
        const share = total ? Math.round(100 * s.value / total) : 0;
        s.parentElement.querySelector('output').textContent = `${share}%`;
    });
    const scores = new Float32Array(grid * grid);
    let low = Infinity;
    let high = -Infinity;
    best = null;
    for (let k = 0; k < scores.length; k++) {
        if (!total || excluded[k]) continue; // constraint: open water is excluded
        scores[k] = sliders.reduce((sum, s) => sum + s.value * layers[s.dataset.criterion][k], 0) / total;
        low = Math.min(low, scores[k]);
        if (scores[k] > high) {
            high = scores[k];
            best = { x: (k % grid + 0.5) / grid, y: (Math.floor(k / grid) + 0.5) / grid };
        }
    }
    // Stretch colours over the range of scores so differences stay visible
    const ctx = heat.getContext('2d');
    const pixels = ctx.createImageData(grid, grid);
    for (let k = 0; k < scores.length; k++) {
        if (!total || excluded[k]) continue;
        const t = ((scores[k] - low) / (high - low || 1)) ** 2;
        pixels.data.set([0, 255, 140, 170 * t], k * 4);
    }
    ctx.putImageData(pixels, 0, 0);
    render();
}

function render() {
    const ctx = map.getContext('2d');
    const scale = zoom ? 3 : 1;
    const size = map.width * scale;
    // Keep the zoomed view inside the map
    const offset = (c) => Math.max(map.width - size, Math.min(0, map.width / 2 - c * size));
    const left = zoom ? offset(zoom.x) : 0;
    const top = zoom ? offset(zoom.y) : 0;
    ctx.fillStyle = '#0c1816';
    ctx.fillRect(0, 0, map.width, map.height);
    if (basemap.complete) ctx.drawImage(basemap, left, top, size, size);
    if (overlay.checked) ctx.drawImage(heat, left, top, size, size);

    const text = map.width / Math.max(map.clientWidth, 1); // canvas pixels per CSS pixel
    ctx.lineJoin = 'round';
    ctx.font = `600 ${11 * text}px system-ui, sans-serif`;
    const label = (name, x, y, dot) => {
        const px = left + x * size;
        const py = top + y * size;
        if (dot) {
            ctx.beginPath();
            ctx.arc(px, py, 4 * text, 0, Math.PI * 2);
            ctx.fillStyle = '#fff';
            ctx.fill();
        }
        ctx.textAlign = dot ? 'left' : 'center';
        ctx.lineWidth = 3 * text;
        ctx.strokeStyle = '#07110f';
        ctx.strokeText(name, px + (dot ? 7 * text : 0), py + 4 * text);
        ctx.fillStyle = '#fff';
        ctx.fillText(name, px + (dot ? 7 * text : 0), py + 4 * text);
    };
    if (best) {
        [[14, '#07110f', 7], [14, '#fff', 3], [5, '#fff', 3]].forEach(([radius, colour, width]) => {
            ctx.beginPath();
            ctx.arc(left + best.x * size, top + best.y * size, radius * text, 0, Math.PI * 2);
            ctx.strokeStyle = colour;
            ctx.lineWidth = width * text;
            ctx.stroke();
        });
    }

    // Labels go on top; neighbourhood names are dropped when there is no room
    if (zoom || map.clientWidth > 450) {
        UTRECHT.places.forEach(([name, x, y]) => label(name, x, y, false));
    }
    UTRECHT.stations.forEach(([name, x, y]) => label(name, x, y, true));
}

function setZoom(centre) {
    zoom = centre;
    zoomButton.textContent = zoom ? 'Zoom out' : 'Zoom in';
    zoomButton.setAttribute('aria-pressed', String(Boolean(zoom)));
    map.classList.toggle('zoomed', Boolean(zoom));
    render();
}

// Click the map to zoom in on that spot, click again to zoom out
map.addEventListener('click', (e) => {
    const box = map.getBoundingClientRect();
    setZoom(zoom ? null : { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
});
zoomButton.addEventListener('click', () => setZoom(zoom ? null : best || { x: 0.5, y: 0.5 }));
sliders.forEach((s) => s.addEventListener('input', evaluate));
overlay.addEventListener('change', render);
new ResizeObserver(render).observe(map);
basemap.onload = render;
basemap.src = 'assets/utrecht.webp';
evaluate();

/** Retrato SVG generativo usado como marcador de posición en modo demo. */
export function placeholderPortrait(name: string, seed: number): string {
  const rand = mulberry32(hash(name) ^ seed);
  const hue = Math.floor(rand() * 360);
  const hue2 = (hue + 40 + Math.floor(rand() * 80)) % 360;
  const skin = ["#f1c7a5", "#e0ac84", "#c68863", "#8d5a3c", "#5c3a24"][Math.floor(rand() * 5)];
  const hair = ["#1f1a17", "#4a2c1d", "#a0522d", "#d4a24c", "#7a2e3b", "#e8e4dc"][Math.floor(rand() * 6)];
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 60% 28%)"/><stop offset="1" stop-color="hsl(${hue2} 70% 14%)"/></linearGradient>
<radialGradient id="glow" cx=".5" cy=".35" r=".6"><stop offset="0" stop-color="hsl(${hue2} 90% 70%)" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
</defs>
<rect width="400" height="500" fill="url(#bg)"/><rect width="400" height="500" fill="url(#glow)"/>
<path d="M60 500c10-95 70-140 140-140s130 45 140 140z" fill="hsl(${hue2} 35% 22%)"/>
<rect x="170" y="290" width="60" height="70" rx="20" fill="${skin}"/>
<ellipse cx="200" cy="225" rx="${78 + rand() * 10}" ry="${120 + rand() * 30}" fill="${hair}"/>
<ellipse cx="200" cy="215" rx="68" ry="84" fill="${skin}"/>
<path d="M130 200c5-60 40-85 72-85s65 25 70 85c-25-30-55-40-72-40s-45 10-70 40z" fill="${hair}"/>
<ellipse cx="175" cy="220" rx="6" ry="4" fill="#2a1d18"/><ellipse cx="225" cy="220" rx="6" ry="4" fill="#2a1d18"/>
<path d="M185 262q15 10 30 0" stroke="#7a3b3b" stroke-width="4" fill="none" stroke-linecap="round"/>
<text x="370" y="475" font-family="sans-serif" font-size="26" font-weight="700" fill="#fff" fill-opacity=".35" text-anchor="end">${escapeXml(initial)} · demo</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function escapeXml(s: string) {
  return s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Dino vẽ sẵn thành ảnh để canvas của timeline dùng lại mỗi khung hình. */
const L = '#064e3b';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 4 56 54" width="112" height="108" fill="none">
<path d="M18 40C9 42 5 35 7 29 11 33 15 34 21 33Z" fill="#10b981" stroke="${L}" stroke-width="2.5"/><path d="M23 19 19 14 26 16 24 10 30 14 32 9 35 15" fill="#f59e0b" stroke="${L}" stroke-width="2"/>
<rect x="22" y="46" width="7" height="9" rx="3.5" fill="#059669" stroke="${L}" stroke-width="2.2"/><path d="M20 34C20 25 27 21 35 22 43 23 47 30 46 39 45 47 39 50 30 50 22 50 20 43 20 34Z" fill="#34d399" stroke="${L}" stroke-width="2.5"/>
<ellipse cx="36" cy="39" rx="7.5" ry="9" fill="#ecfdf5"/><path d="M26 20C26 11 34 8 44 9 53 10 57 16 56 23 55 29 48 31 39 30 30 30 26 26 26 20Z" fill="#34d399" stroke="${L}" stroke-width="2.5"/>
<circle cx="46" cy="18" r="3.4" fill="#05070c"/><circle cx="47" cy="17" r="1.2" fill="#fff"/><path d="M47 25Q51 27 54 24" stroke="${L}" stroke-width="2"/><rect x="33" y="46" width="7" height="9" rx="3.5" fill="#34d399" stroke="${L}" stroke-width="2.2"/></svg>`;
export const HEAD = new Image();
HEAD.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;

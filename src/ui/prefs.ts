/** Cài đặt nhỏ nhớ trên máy này. */
export const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
export const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } };

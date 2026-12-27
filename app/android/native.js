// The way to the Java side (android/app/src/main/java). "call" answers at once, "ask" later. Java reports news with __event and answers with __answer.
const waiting = new Map(), listeners = new Map(); let id = 0;
export const call = (name, ...args) => { const r = JSON.parse(Native.call(name, JSON.stringify(args))); if (r.error !== undefined) throw Object.assign(new Error(r.error), { code: r.code }); return r.value; };
export const ask = (name, ...args) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); Native.ask(id, name, JSON.stringify(args)); });
export const on = (name, fn) => { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); };
window.__answer = (n, r) => { const w = waiting.get(n); waiting.delete(n); if (!w) return; if (r.error !== undefined) w.reject(Object.assign(new Error(r.error), { code: r.code })); else w.resolve(r.value); };
window.__event = (name, ...data) => { for (const fn of listeners.get(name) || []) fn(...data); };

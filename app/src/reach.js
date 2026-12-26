// Axis 1 is meant to stay within 90 degrees of home. Further round, the telescope could hit the mount.
export const REACH = 90;
export const fromHome = (cfg, a1) => Math.abs(a1 - cfg.home1);
export const isBeyond = (cfg, a1) => cfg.mount === "gem" && fromHome(cfg, a1) > REACH;

// Says once when axis 1 goes past that, and again only after it has been back. "allow" is for a move that the user has agreed to.
export function makeWatch() {
  let told = false, allowed = -Infinity;
  return {
    allow: (time) => (allowed = time),
    reset: () => { told = false; allowed = -Infinity; },
    // busy: the move that was agreed to is still going on.
    check(cfg, s, time, busy = false) {
      if (!cfg || !s?.posKnown) { told = false; return false; }
      if (!isBeyond(cfg, s.a1)) {
        if (fromHome(cfg, s.a1) < REACH - 1) told = false;
        if (!busy && s.state !== "slewing" && time - allowed > 3000) allowed = -Infinity;
        return false;
      }
      if (told) return false;
      told = true; return allowed === -Infinity;
    },
  };
}

const KEY = "pedagora.public.preferences.v1";
const TTL = 180 * 86400000;
type Choice = { remember: boolean; expires: number; paths: number[] };

export class VisitorPreferences {
  private choice: Choice | null = null;
  private memoryOnly = false;
  failed = false;

  constructor() { this.refresh(); }

  refresh(): void {
    if (this.memoryOnly) return;
    try {
      const raw = localStorage.getItem(KEY);
      const data = raw ? JSON.parse(raw) : null;
      const now = Date.now();
      if (data && typeof data.remember === "boolean" && Number.isSafeInteger(data.expires)
          && data.expires > now && data.expires <= now + TTL && Array.isArray(data.paths)
          && data.paths.every((id: number) => Number.isInteger(id) && id >= 0 && id < 4)) {
        this.choice = {remember: data.remember, expires: data.expires, paths: data.remember ? data.paths : []};
      } else {
        this.choice = null;
        if (raw !== null) localStorage.removeItem(KEY);
      }
    } catch { this.choice = null; }
  }

  get decided(): boolean { return !!this.choice && this.choice.expires > Date.now(); }
  get enabled(): boolean { return this.decided && !!this.choice?.remember; }
  get paths(): number[] { return this.enabled ? [...this.choice!.paths] : []; }

  save(remember: boolean, paths: number[]): void {
    this.choice = { remember, expires: Date.now() + TTL, paths: remember ? [...paths] : [] };
    this.persist();
  }

  record(paths: number[]): void {
    this.refresh();
    if (!this.enabled) return;
    this.choice!.paths = [...paths];
    this.persist();
  }

  private persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.choice));
      this.memoryOnly = this.failed = false;
    } catch {
      this.memoryOnly = this.failed = true;
      try { localStorage.removeItem(KEY); } catch { /* Storage unavailable */ }
    }
  }
}

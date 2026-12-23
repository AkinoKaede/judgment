import { DurableObject } from "cloudflare:workers";

const lifetime = 180_000;
const capacity = 64;

interface Entry {
  message: number;
  revision: number;
  date: number;
  author: string;
  text: string;
}

export interface Excerpt {
  speaker: string;
  text: string;
}

function expires(entry: Entry) {
  return entry.date * 1000 + lifetime;
}

function excerpts(entries: Entry[], current: Entry, reply?: number): Excerpt[] {
  const earlier = entries.filter(
    (entry) =>
      entry.text &&
      entry.message !== reply &&
      entry.message < current.message &&
      entry.revision < current.revision &&
      entry.date <= current.date,
  );
  const recent = earlier.slice(-8);
  const bySender = earlier
    .slice(0, -8)
    .filter((entry) => entry.author === current.author)
    .slice(-3);
  const speakers = new Map([[current.author, "sender"]]);
  return [...bySender, ...recent].map(({ author, text }) => {
    const speaker = speakers.get(author) ?? `member${speakers.size}`;
    speakers.set(author, speaker);
    return { speaker, text };
  });
}

// One bounded row per topic. Synchronous reads and writes keep concurrent
// webhook deliveries from overwriting each other's updates.
export class Conversation extends DurableObject {
  private active() {
    const time = Date.now();
    const entries = this.ctx.storage.kv.get<Entry[]>("recent") ?? [];
    return entries.filter((entry) => expires(entry) > time);
  }

  async record(current: Entry, includeContext: boolean, reply?: number) {
    if (expires(current) <= Date.now()) return [];
    const storage = this.ctx.storage;
    const alarm = await storage.getAlarm();
    const entries = this.active();
    const previous = entries.find((entry) => entry.message === current.message);
    if (previous && previous.revision > current.revision) return [];
    const history = includeContext ? excerpts(entries, current, reply) : [];
    if (previous?.revision === current.revision) return history;

    // An empty edit leaves a tombstone so retries cannot restore the old text.
    if (previous) Object.assign(previous, current);
    else entries.push(current);
    entries.sort((a, b) => a.date - b.date || a.message - b.message);
    const window = entries.slice(-capacity);
    storage.kv.put("recent", window);
    const next = expires(window[0]);
    if (alarm === null || alarm > next) await storage.setAlarm(next);
    return history;
  }

  async alarm() {
    const entries = this.active();
    const storage = this.ctx.storage;
    if (!entries.length) {
      storage.kv.delete("recent");
      return;
    }
    storage.kv.put("recent", entries);
    await storage.setAlarm(expires(entries[0]));
  }
}

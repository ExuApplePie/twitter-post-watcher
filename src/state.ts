import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface Data {
  /** Highest tweet ID already handled, per lowercase handle (snowflake, as decimal string). */
  lastSeen: Record<string, string>;
  userIds: Record<string, string>;
  /** Per list: tweets at or below this ID are history and never notify for default-rule members. */
  listBaseline: Record<string, string>;
}

export const idGt = (a: string, b: string) => BigInt(a) > BigInt(b);

export class State {
  private data: Data = { lastSeen: {}, userIds: {}, listBaseline: {} };
  private file: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "state.json");
    if (existsSync(this.file)) this.data = { ...this.data, ...JSON.parse(readFileSync(this.file, "utf8")) };
  }

  private save() {
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }

  lastSeen(handle: string): string | undefined {
    return this.data.lastSeen[handle.toLowerCase()];
  }

  /** Marks everything up to and including id as handled. */
  advance(handle: string, id: string) {
    const h = handle.toLowerCase();
    const cur = this.data.lastSeen[h];
    if (!cur || idGt(id, cur)) {
      this.data.lastSeen[h] = id;
      this.save();
    }
  }

  listBaseline(listId: string): string | undefined {
    return this.data.listBaseline[listId];
  }

  setListBaseline(listId: string, id: string) {
    this.data.listBaseline[listId] = id;
    this.save();
  }

  userId(handle: string): string | undefined {
    return this.data.userIds[handle.toLowerCase()];
  }

  setUserId(handle: string, id: string) {
    this.data.userIds[handle.toLowerCase()] = id;
    this.save();
  }
}

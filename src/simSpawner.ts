// Time-based visitor spawning, independent of how agents are created or drawn.
import type { SimConfig } from "./simTypes";
import type { EntrancePoint } from "./simNav";

export class Spawner {
  private acc = 0;
  private cursor = 0;

  reset() { this.acc = 0; this.cursor = 0; }

  /**
   * Accumulates time and asks `place` to create a visitor or group at an entrance each time the interval elapses.
   * Entrances are used in rotation. `place` returns zero when the entrance is crowded; we then try the next one
   * and, if all are crowded, keep the time banked (bounded) for a later step.
   */
  update(dt: number, config: SimConfig, entrances: readonly EntrancePoint[], room: number, place: (e: EntrancePoint, room: number) => number): number {
    const usable = entrances.filter(e => e.node >= 0);
    if (!usable.length || room <= 0) { this.acc = 0; return 0; }
    this.acc = Math.min(this.acc + dt, Math.max(config.spawnInterval * 2, dt));
    let spawned = 0;
    while (this.acc >= config.spawnInterval && spawned < room) {
      let placed = 0;
      for (let k = 0; k < usable.length && !placed; k++) placed = place(usable[this.cursor++ % usable.length], room - spawned);
      if (!placed) break;
      this.acc -= config.spawnInterval; spawned += placed;
    }
    return spawned;
  }
}

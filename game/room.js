(function (root) {
  "use strict";
  const Sim = typeof module === "undefined" ? root.RaceSim : require("./sim.js");
  const VERSION = 1;
  const BOT_NAMES = ["Mika", "Rin", "Dax", "Inez", "Sol"];
  const validIndex = (index, list, fallback) => Number.isInteger(index) && list[index] ? index : fallback;
  const nameOf = (name) => typeof name === "string" ? name.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 20) : "";

  function profile(value, fallback) {
    return {
      name: nameOf(value.name) || fallback,
      car: validIndex(value.car, Sim.cars, 0),
      paint: validIndex(value.paint, Sim.paints, 0)
    };
  }

  function botRoster(count, used = 0) {
    return BOT_NAMES.slice(0, count).map((name, index) => ({
      id: "bot" + index, name, bot: true, car: (1 + index) % Sim.cars.length,
      paint: (used + index) % Sim.paints.length
    }));
  }

  class Host {
    constructor(track, driver, send, changed) {
      this.track = track;
      this.send = send;
      this.changed = changed;
      this.drivers = new Map([["host", { ...profile(driver, "Host"), id: "host", ready: false }]]);
      this.commands = Object.create(null);
      this.laps = 1;
      this.bots = 1;
      this.phase = "lobby";
      this.race = null;
    }

    config(laps, bots) {
      if (this.phase !== "lobby") return;
      this.laps = Number.isInteger(laps) ? Sim.clamp(laps, 1, 6) : this.laps;
      this.bots = Number.isInteger(bots) ? Sim.clamp(bots, 0, 6 - this.drivers.size) : this.bots;
      this.publish();
    }

    listing() {
      return {
        kind: "lobby", laps: this.laps, bots: this.bots, drivers: [...this.drivers.values()],
        track: this.track.id, version: VERSION
      };
    }

    broadcast(message) {
      for (const id of this.drivers.keys()) if (id !== "host") this.send(id, message);
    }

    publish() {
      const message = this.listing();
      this.broadcast(message);
      this.changed(message);
    }

    receive(id, message) {
      if (!message || typeof message !== "object") return;
      const driver = this.drivers.get(id);
      if (message.kind === "hello" && !driver) {
        if (message.version !== VERSION || this.phase !== "lobby" || this.drivers.size >= 6) {
          const reason = message.version !== VERSION ? "This room is running a different build." :
            this.phase !== "lobby" ? "A race is already in progress." : "The room is full.";
          this.send(id, { kind: "rejected", reason });
          return;
        }
        this.drivers.set(id, { ...profile(message, "Driver " + (this.drivers.size + 1)), id, ready: false });
        this.bots = Math.min(this.bots, 6 - this.drivers.size);
        this.send(id, { kind: "welcome", id });
        this.publish();
        return;
      }
      if (!driver) return;
      if (this.phase === "lobby" && message.kind === "profile") {
        Object.assign(driver, profile(message, driver.name), { ready: false });
        this.publish();
      }
      if (this.phase === "lobby" && message.kind === "ready") {
        driver.ready = message.ready === true;
        this.publish();
      }
      if (this.phase === "race" && message.kind === "input") {
        const command = this.commands[id];
        const data = Sim.input(message.data);
        data.reset = data.reset || command?.data.reset === true;
        this.commands[id] = { tick: this.race.tick, data };
      }
      if (this.phase === "results" && message.kind === "rematch") {
        driver.rematch = true;
        this.broadcast({ kind: "rematch", name: driver.name });
        this.changed({ kind: "rematch", name: driver.name });
      }
    }

    disconnect(id) {
      if (!this.drivers.delete(id)) return;
      delete this.commands[id];
      if (this.phase === "lobby") this.publish();
      if (this.phase === "race") {
        const driver = this.race.drivers.find((d) => d.id === id);
        if (driver && driver.finishTick === null) driver.retired = true;
      }
    }

    start() {
      if (this.phase !== "lobby" || (this.drivers.size + this.bots < 2) ||
        ![...this.drivers.values()].every((d) => d.ready)) return false;
      const roster = [...this.drivers.values(), ...botRoster(this.bots, this.drivers.size)];
      this.race = Sim.create(this.track, { laps: this.laps, mode: "race", difficulty: 1 }, roster);
      this.commands = Object.create(null);
      this.phase = "race";
      const message = { kind: "start", laps: this.laps, snapshot: Sim.snapshot(this.race) };
      this.broadcast(message);
      this.changed(message);
      return true;
    }

    advance(local) {
      if (this.phase !== "race") return;
      const commands = Object.create(null);
      commands.host = local;
      for (const [id, command] of Object.entries(this.commands)) {
        if (this.race.tick - command.tick <= 18) commands[id] = command.data;
      }
      Sim.tick(this.race, commands);
      for (const command of Object.values(commands)) command.reset = false;
      if (this.race.done) {
        this.phase = "results";
        const message = { kind: "results", snapshot: Sim.snapshot(this.race) };
        this.broadcast(message);
        this.changed(message);
      } else if (this.race.tick % 3 === 0) {
        this.broadcast({ kind: "state", snapshot: Sim.snapshot(this.race) });
      }
    }

    rematch() {
      if (this.phase !== "results") return;
      this.phase = "lobby";
      this.race = null;
      for (const driver of this.drivers.values()) {
        driver.ready = false;
        delete driver.rematch;
      }
      this.publish();
    }
  }

  function interpolate(a, b, fraction) {
    if (!a || !b) return b || a;
    const t = Sim.clamp(fraction, 0, 1);
    const map = new Map(a.drivers.map((d) => [d.id, d]));
    return {
      ...b,
      tick: Sim.mix(a.tick, b.tick, t),
      drivers: b.drivers.map((d) => {
        const p = map.get(d.id);
        if (!p || p.resetCount !== d.resetCount) return d;
        return { ...d, x: Sim.mix(p.x, d.x, t), z: Sim.mix(p.z, d.z, t),
          vx: Sim.mix(p.vx, d.vx, t), vz: Sim.mix(p.vz, d.vz, t),
          heading: p.heading + Sim.angle(d.heading - p.heading) * t };
      })
    };
  }

  class Timeline {
    constructor() {
      this.frames = [];
      this.clock = null;
      this.latestAt = 0;
    }

    add(snapshot, now) {
      if (this.frames.length && snapshot.tick <= this.frames.at(-1).tick) return;
      this.frames.push(snapshot);
      if (this.frames.length > 25) this.frames.shift();
      this.latestAt = now;
      if (this.clock === null) this.clock = snapshot.tick - 6;
    }

    sample(dt) {
      if (!this.frames.length) return null;
      const latest = this.frames.at(-1);
      const target = latest.tick - 4;
      this.clock = Math.min(latest.tick, this.clock + dt * 60 * Sim.clamp(1 + (target - this.clock) * .11, .68, 1.35));
      let i = this.frames.findIndex((f) => f.tick >= this.clock);
      if (i < 0) i = this.frames.length - 1;
      if (i === 0) return this.frames[0];
      const a = this.frames[i - 1];
      const b = this.frames[i];
      return interpolate(a, b, (this.clock - a.tick) / (b.tick - a.tick));
    }
  }

  const api = { Host, Timeline, VERSION, profile, botRoster, interpolate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RaceRoom = api;
})(globalThis);

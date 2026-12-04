const assert = require("node:assert/strict");
const test = require("node:test");
const sim = require("../game/sim");
const room = require("../game/room");

const track = sim.makeTrack(sim.course);
const driver = (id, car = 0, additions = {}) => ({ id, name: id, car, paint: car, ...additions });
const steerOnCourse = (race, d) => sim.botInput(race, d);

test("each car can finish at exactly every supported lap count", () => {
  for (let laps = 1; laps <= 6; laps++) {
    const race = sim.create(track, { laps, mode: "race", difficulty: 2 }, [
      driver("sable", 0, { bot: true }), driver("vela", 1, { bot: true })
    ]);
    for (let step = 0; step < 29000 && !race.done; step++) sim.tick(race, {});
    assert.equal(race.done, true, "race did not end for " + laps + " laps");
    assert.deepEqual(race.drivers.map((d) => d.laps), [laps, laps]);
    const result = sim.snapshot(race);
    assert.ok(result.drivers.every((d) => d.finishTick > 0 && d.bestLap > 0));
    const sorted = [...result.drivers].sort((a, b) => a.finishTick - b.finishTick);
    assert.deepEqual(result.order, sorted.map((d) => d.id));
  }
});

test("a skipped or backward gate does not count and reset returns to the last accepted gate", () => {
  const race = sim.create(track, { laps: 1, mode: "trial" }, [driver("local")]);
  race.tick = 0;
  const d = race.drivers[0];
  const cross = (index, forwards) => {
    const g = track.gates[index];
    const heading = g.heading + (forwards ? 0 : Math.PI);
    d.x = g.x - Math.cos(heading) * 0.15;
    d.z = g.z - Math.sin(heading) * 0.15;
    d.heading = heading;
    d.vx = Math.cos(heading) * 22;
    d.vz = Math.sin(heading) * 22;
    sim.tick(race, { local: {} });
  };
  cross(1, true);
  cross(0, false);
  assert.equal(d.started, false);
  cross(0, true);
  assert.equal(d.started, true);
  assert.equal(d.laps, 0);
  cross(2, true);
  assert.equal(d.nextGate, 1);
  cross(1, true);
  assert.equal(d.nextGate, 2);
  sim.tick(race, { local: { reset: true } });
  const reset = sim.at(track, track.gates[1].s + 2.5);
  assert.ok(Math.hypot(d.x - reset.x, d.z - reset.z) < .001);
  assert.equal(d.resetCount, 1);
  assert.equal(d.laps, 0);
});

test("wrong-way HUD state clears on checkpoint reset", () => {
  const race = sim.create(track, { laps: 1, mode: "trial" }, [driver("local")]);
  race.tick = 0;
  const d = race.drivers[0];
  const p = sim.at(track, 54);
  Object.assign(d, { x: p.x, z: p.z, heading: p.heading + Math.PI,
    vx: -Math.cos(p.heading) * 12, vz: -Math.sin(p.heading) * 12 });
  for (let i = 0; i < 45; i++) sim.tick(race, { local: { throttle: .5 } });
  assert.equal(sim.snapshot(race).drivers[0].wrong, true);
  sim.tick(race, { local: { reset: true } });
  assert.equal(sim.snapshot(race).drivers[0].wrong, false);
});

test("a handbrake slide scores and countersteer recovers in both cars", () => {
  for (let car = 0; car < sim.cars.length; car++) {
    const race = sim.create(track, { laps: 2, mode: "drift" }, [driver("local", car)]);
    race.tick = 0;
    const d = race.drivers[0];
    const p = sim.at(track, 18);
    Object.assign(d, { x: p.x, z: p.z, heading: p.heading,
      vx: Math.cos(p.heading) * 27, vz: Math.sin(p.heading) * 27,
      started: true, nextGate: 1 });
    for (let i = 0; i < 24; i++) sim.tick(race, { local: { steer: .80, throttle: .75, handbrake: true } });
    const slide = Math.abs(d.slipAngle);
    assert.ok(slide > .25, "handbrake did not initiate a slide");
    assert.ok(d.chain > 0, "valid drift earned zero");
    for (let i = 0; i < 29; i++) sim.tick(race, { local: { steer: -Math.sign(d.slipAngle) * .61, throttle: .35 } });
    assert.ok(Math.abs(d.slipAngle) < slide * .46, "countersteer did not recover the car");
    assert.ok(d.resetCount === 0, "the recovery needed a reset");
  }
});

test("six-driver room shares a single final snapshot and keeps the drivers for a rematch", () => {
  const messages = new Map();
  const updates = [];
  const host = new room.Host(track, driver("Host"), (id, packet) => {
    const wire = JSON.parse(JSON.stringify(packet));
    const byKind = messages.get(id) || {};
    byKind[packet.kind] = wire;
    messages.set(id, byKind);
  }, (packet) => updates.push(packet));
  const remotes = ["one", "two", "three", "four", "five"];
  assert.equal(host.start(), false);
  for (const [index, id] of remotes.entries()) {
    host.receive(id, { kind: "hello", version: room.VERSION, ...driver(id, index % 2, { paint: index + 1 }) });
    host.receive(id, { kind: "ready", ready: true });
  }
  host.receive("overflow", { kind: "hello", version: room.VERSION });
  assert.equal(messages.get("overflow").rejected.reason, "The room is full.");
  host.config(1, 5);
  assert.equal(host.bots, 0);
  host.receive("host", { kind: "ready", ready: true });
  assert.equal(host.start(), true);
  for (let step = 0; step < 16000 && host.phase === "race"; step++) {
    const race = host.race;
    for (const d of race.drivers.slice(1)) {
      host.receive(d.id, { kind: "input", data: steerOnCourse(race, d), laps: 6, finishTick: 0 });
    }
    host.advance(steerOnCourse(race, race.drivers[0]));
  }
  assert.equal(host.phase, "results");
  const final = updates.at(-1);
  assert.equal(final.kind, "results");
  assert.ok(final.snapshot.drivers.every((d) => d.laps === 1 && d.finishTick > 0));
  for (const remote of remotes) assert.deepEqual(messages.get(remote).results, final);
  host.receive("one", { kind: "rematch" });
  host.rematch();
  assert.equal(host.drivers.size, 6);
  assert.ok([...host.drivers.values()].every((d) => !d.ready));
});

test("disconnected racers are marked DNF and clients interpolate across snapshots", () => {
  const host = new room.Host(track, driver("Host"), () => {}, () => {});
  host.receive("guest", { kind: "hello", version: room.VERSION, ...driver("Guest", 1) });
  host.config(1, 0);
  host.receive("host", { kind: "ready", ready: true });
  host.receive("guest", { kind: "ready", ready: true });
  assert.equal(host.start(), true);
  const a = sim.snapshot(host.race);
  for (let i = 0; i < 330; i++) host.advance(steerOnCourse(host.race, host.race.drivers[0]));
  const b = sim.snapshot(host.race);
  const result = room.interpolate(a, b, .5);
  const local = result.drivers[0];
  assert.equal(local.x, sim.mix(a.drivers[0].x, b.drivers[0].x, .5));
  host.disconnect("guest");
  assert.equal(sim.snapshot(host.race).drivers.find((d) => d.id === "guest").retired, true);
});

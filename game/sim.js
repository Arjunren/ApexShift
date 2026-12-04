(function (root) {
  "use strict";

  const STEP = 1 / 60;
  const ROAD = 8;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const cars = [
    {
      name: "Sable R4", className: "Hot hatch", shape: "hatch",
      description: "Short wheelbase, quick transitions and a progressive slide.",
      power: 13.5, top: 57, brake: 25, grip: 7.6, driftGrip: 1.34, steer: 1.56,
      recovery: 4.1, engine: 1.0, defaultPaint: 0,
      stats: [72, 70, 80, 86, 74]
    },
    {
      name: "Vela S2", className: "Lightweight sports", shape: "coupe",
      description: "A light rear-drive coupe that carries more speed through a slide.",
      power: 15.1, top: 64, brake: 23, grip: 6.2, driftGrip: 0.98, steer: 1.42,
      recovery: 3.0, engine: 0.76, defaultPaint: 1,
      stats: [84, 85, 74, 72, 91]
    }
  ];
  const paints = [
    ["Tangerine", "#ff633e"], ["Ocean", "#65c9f4"], ["Citron", "#d6ec68"],
    ["Pearl", "#e7e8f3"], ["Lavender", "#b593fc"], ["Rose", "#f183a3"]
  ];
  const course = {
    id: "meridian", name: "Meridian Circuit",
    points: [[0, 0], [49, 0], [91, -1], [126, 13], [132, 43], [111, 67],
      [87, 64], [63, 47], [38, 49], [23, 75], [-7, 91], [-46, 79],
      [-66, 53], [-62, 24], [-38, 4], [-21, 0]]
  };

  function spline(p0, p1, p2, p3, t) {
    return 0.5 * ((2 * p1) + (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  }

  function makeTrack(definition) {
    const points = definition.points;
    const sections = [];
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const controls = [-1, 0, 1, 2].map((delta) => points[(i + delta + points.length) % points.length]);
      for (let j = 0; j < 14; j++) {
        const t = j / 14;
        const x = spline(...controls.map((p) => p[0]), t);
        const z = spline(...controls.map((p) => p[1]), t);
        const previous = sections.at(-1);
        if (previous) length += Math.hypot(x - previous.x, z - previous.z);
        sections.push({ x, z, s: length });
      }
    }
    length += Math.hypot(sections.at(-1).x - sections[0].x, sections.at(-1).z - sections[0].z);
    sections.forEach((point, i) => {
      const previous = sections[(i + sections.length - 1) % sections.length];
      const next = sections[(i + 1) % sections.length];
      point.heading = Math.atan2(next.z - previous.z, next.x - previous.x);
    });
    const segments = sections.map((start, i) => {
      const end = sections[(i + 1) % sections.length];
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const square = dx * dx + dz * dz;
      return { start, dx, dz, square, length: Math.sqrt(square), heading: Math.atan2(dz, dx) };
    });
    const track = { ...definition, sections, segments, length };
    track.gates = Array.from({ length: 16 }, (_, i) => at(track, length * i / 16));
    return track;
  }

  function at(track, distance) {
    const s = ((distance % track.length) + track.length) % track.length;
    const samples = track.sections;
    let lo = 0;
    let hi = samples.length;
    while (hi - lo > 1) {
      const middle = (lo + hi) >> 1;
      if (samples[middle].s <= s) lo = middle;
      else hi = middle;
    }
    const a = samples[lo];
    const b = samples[hi % samples.length];
    const t = (s - a.s) / ((hi === samples.length ? track.length : b.s) - a.s);
    return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), s, heading: a.heading + angle(b.heading - a.heading) * t };
  }

  function nearest(track, x, z) {
    let closest;
    let distanceSquared = Infinity;
    let fraction = 0;
    let offsetX = 0;
    let offsetZ = 0;
    for (const segment of track.segments) {
      const { start: a, dx, dz, square } = segment;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / square, 0, 1);
      const rx = x - (a.x + dx * t);
      const rz = z - (a.z + dz * t);
      const distance = rx * rx + rz * rz;
      if (distance < distanceSquared) {
        closest = segment;
        distanceSquared = distance;
        fraction = t;
        offsetX = rx;
        offsetZ = rz;
      }
    }
    const heading = closest.heading;
    return {
      distanceSquared, heading, s: closest.start.s + closest.length * fraction,
      lateral: -offsetX * Math.sin(heading) + offsetZ * Math.cos(heading)
    };
  }

  const neutral = () => ({ steer: 0, throttle: 0, brake: 0, handbrake: false, reset: false });
  function input(value = {}) {
    value = value || {};
    const number = (v, min) => Number.isFinite(v) ? clamp(v, min, 1) : 0;
    return {
      steer: number(value.steer, -1), assist: number(value.assist, 0),
      throttle: number(value.throttle, 0), brake: number(value.brake, 0),
      handbrake: value.handbrake === true, reset: value.reset === true
    };
  }

  function pose(d, p, offset = 0) {
    d.x = p.x - Math.sin(p.heading) * offset;
    d.z = p.z + Math.cos(p.heading) * offset;
    d.heading = p.heading;
    d.vx = d.vz = d.speed = d.slipAngle = d.yaw = d.loose = 0;
  }

  function create(track, config, drivers) {
    const maxLaps = Number.isInteger(config.laps) ? clamp(config.laps, 1, 6) : 1;
    return {
      track, config: { ...config, laps: maxLaps }, tick: -180, finish: [], done: false,
      drivers: drivers.slice(0, 6).map((driver, index) => {
        const d = {
          ...driver, car: cars[driver.car] ? driver.car : 0, index, nextGate: 0,
          started: false, laps: 0, lapStart: 0, lastLap: 0, bestLap: 0,
          finishTick: null, progress: -index * 5 - 5, score: 0, chain: 0,
          chainTime: 0, chainFactor: 1, linkedGate: -1, slideTime: 0, wrong: 0,
          resetCount: 0, retired: false
        };
        pose(d, at(track, -8 - Math.floor(index / 2) * 6), index % 2 === 0 ? -2.2 : 2.2);
        return d;
      })
    };
  }

  function reset(race, d) {
    const gates = race.track.gates;
    const gateIndex = (d.nextGate + gates.length - 1) % gates.length;
    const target = d.started ? gates[gateIndex].s + 2.5 : -6;
    pose(d, at(race.track, target));
    d.chain = 0;
    d.chainTime = 0;
    d.slideTime = 0;
    d.wrong = 0;
    d.resetCount++;
  }

  function checkGate(race, d, oldX, oldZ) {
    const gates = race.track.gates;
    const gate = gates[d.nextGate];
    const fx = Math.cos(gate.heading);
    const fz = Math.sin(gate.heading);
    const before = (oldX - gate.x) * fx + (oldZ - gate.z) * fz;
    const after = (d.x - gate.x) * fx + (d.z - gate.z) * fz;
    if (before >= 0 || after < 0) return;
    const fraction = -before / (after - before);
    const lateral = -(mix(oldX, d.x, fraction) - gate.x) * fz + (mix(oldZ, d.z, fraction) - gate.z) * fx;
    if (Math.abs(lateral) > ROAD + 2) return;
    if (d.chainTime > 0 && d.linkedGate !== d.nextGate) {
      d.chainFactor = Math.min(3, d.chainFactor + 0.18);
      d.linkedGate = d.nextGate;
    }
    if (d.nextGate === 0) {
      const crossing = race.tick - 1 + fraction;
      if (d.started) {
        d.laps++;
        d.lastLap = crossing - d.lapStart;
        d.bestLap = d.bestLap ? Math.min(d.bestLap, d.lastLap) : d.lastLap;
        if (d.laps === race.config.laps) {
          d.finishTick = crossing;
          d.score += d.chain;
          d.chain = 0;
          race.finish.push(d);
        }
      }
      d.started = true;
      d.lapStart = crossing;
    }
    d.nextGate = (d.nextGate + 1) % gates.length;
  }

  function drive(race, d, command) {
    const spec = cars[d.car];
    const ground = nearest(race.track, d.x, d.z);
    const onRoad = Math.abs(ground.lateral) < ROAD + 0.55;
    const oldX = d.x;
    const oldZ = d.z;
    let fx = Math.cos(d.heading);
    let fz = Math.sin(d.heading);
    let forward = d.vx * fx + d.vz * fz;
    let lateral = d.vz * fx - d.vx * fz;
    const slide = command.handbrake && Math.abs(forward) > 7;
    const speedRatio = clamp(Math.abs(forward) / spec.top, 0, 1);
    const desiredLoose = slide ? 1 : clamp((Math.abs(lateral) - 2.7) / 11, 0, 0.72) * command.throttle;
    const transfer = slide ? 9 : spec.recovery + (1 - command.throttle) * 1.7 +
      Math.max(0, -command.steer * Math.sign(d.slipAngle)) * 1.6;
    d.loose = mix(d.loose, desiredLoose, 1 - Math.exp(-transfer * STEP));
    const correction = clamp(-d.slipAngle * 0.65, -0.52, 0.52) * d.loose * (command.assist || 0);
    const steer = clamp(command.steer + correction, -1, 1);
    const targetYaw = steer * spec.steer * clamp(Math.abs(forward) / 6, 0, 1) *
      (1.05 - 0.48 * speedRatio + 0.55 * d.loose) * (forward < -0.5 ? -1 : 1);
    d.yaw = mix(d.yaw, targetYaw, 1 - Math.exp(-8 * STEP));
    d.heading = angle(d.heading + d.yaw * STEP);
    fx = Math.cos(d.heading);
    fz = Math.sin(d.heading);
    forward = d.vx * fx + d.vz * fz;
    lateral = d.vz * fx - d.vx * fz;

    forward += command.throttle * spec.power * (0.30 + 0.70 * (1 - speedRatio)) * STEP;
    if (command.brake > 0) {
      if (forward > 1.1) forward = Math.max(0, forward - spec.brake * command.brake * STEP);
      else if (command.throttle < 0.1) forward = Math.max(-8, forward - 5 * command.brake * STEP);
    }
    forward *= Math.exp(-(0.065 + (slide ? 0.58 : 0) + (onRoad ? 0 : 1.10)) * STEP);
    forward = clamp(forward, -8, spec.top);
    const grip = mix(spec.grip, spec.driftGrip, d.loose) * (onRoad ? 1 : 0.67);
    lateral *= Math.exp(-grip * STEP);
    d.vx = fx * forward - fz * lateral;
    d.vz = fz * forward + fx * lateral;
    d.x += d.vx * STEP;
    d.z += d.vz * STEP;
    d.speed = Math.hypot(d.vx, d.vz);
    d.slipAngle = Math.atan2(-lateral, Math.max(1, forward));
    const movingBackwards = d.vx * Math.cos(ground.heading) + d.vz * Math.sin(ground.heading) < -3;
    d.wrong = clamp(d.wrong + (movingBackwards ? STEP : -STEP * 2), 0, 2);

    if (race.config.mode === "drift") {
      const sliding = d.started && onRoad && forward > 10 && Math.abs(d.slipAngle) > 0.2 &&
        Math.abs(d.slipAngle) < 1.12 && !movingBackwards;
      if (sliding) {
        d.slideTime += STEP;
        if (d.chainTime <= 0) {
          d.chainFactor = 1;
          d.linkedGate = -1;
        }
        if (d.slideTime > 0.12) {
          d.chainTime = 1.55;
          d.chain += Math.abs(d.slipAngle) * d.speed * 9 * d.chainFactor * STEP;
        }
      } else {
        d.slideTime = 0;
        d.chainTime -= STEP;
        if (d.chainTime <= 0 && d.chain > 0) {
          d.score += d.chain;
          d.chain = 0;
        }
      }
    }
    checkGate(race, d, oldX, oldZ);
    // Ranking advances within the last approved checkpoint interval.
    const sector = race.track.length / race.track.gates.length;
    if (!d.started) {
      d.progress = clamp(atRelative(ground.s, 0, race.track.length), -35, -0.01);
    } else {
      const lastGate = (d.nextGate + race.track.gates.length - 1) % race.track.gates.length;
      const approved = race.track.gates[lastGate].s;
      d.progress = d.laps * race.track.length + approved +
        clamp(atRelative(ground.s, approved, race.track.length), 0, sector - 0.001);
    }
    if (command.reset || ground.distanceSquared > 32 ** 2) reset(race, d);
  }

  function atRelative(distance, origin, length) {
    const offset = distance - origin;
    if (offset > length / 2) return offset - length;
    if (offset < -length / 2) return offset + length;
    return offset;
  }

  function botInput(race, d) {
    const track = race.track;
    const difficulty = [0.78, 0.91, 1.02][race.config.difficulty ?? 1] || 0.91;
    const ground = nearest(track, d.x, d.z);
    const look = at(track, ground.s + 4.5 + d.speed * 0.47);
    const lead = d.lane ?? ((d.index % 3) - 1) * 1.7;
    const target = Math.atan2(look.z + Math.cos(look.heading) * lead - d.z,
      look.x - Math.sin(look.heading) * lead - d.x);
    const error = angle(target - d.heading);
    const sample = at(track, ground.s + d.speed * 0.90 + 12);
    const curve = Math.abs(angle(sample.heading - ground.heading));
    const speed = clamp(43 - curve * 23 - Math.abs(ground.lateral - lead) * 0.9, 12, 40) * difficulty;
    return {
      steer: clamp(error * 2.65, -1, 1),
      throttle: clamp((speed - d.speed + 2.5) / 5, 0, 1),
      brake: clamp((d.speed - speed - 1.3) / 7, 0, 1), handbrake: false
    };
  }

  function tick(race, commands) {
    if (race.done) return;
    race.tick++;
    if (race.tick < 1) return;
    for (const d of race.drivers) {
      if (d.retired || d.finishTick !== null) continue;
      drive(race, d, d.bot ? botInput(race, d) : input(commands[d.id]));
    }
    for (let i = 0; i < race.drivers.length; i++) {
      const a = race.drivers[i];
      if (a.finishTick !== null || a.retired) continue;
      for (let j = i + 1; j < race.drivers.length; j++) {
        const b = race.drivers[j];
        if (b.finishTick !== null || b.retired) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 2.1 && distance > 0.001) {
          const nx = dx / distance;
          const nz = dz / distance;
          const push = (2.1 - distance) * 0.24;
          a.x -= nx * push; a.z -= nz * push;
          b.x += nx * push; b.z += nz * push;
          const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
          if (closing > 0) {
            a.vx -= nx * closing * 0.38; a.vz -= nz * closing * 0.38;
            b.vx += nx * closing * 0.38; b.vz += nz * closing * 0.38;
          }
        }
      }
    }
    race.finish.sort((a, b) => a.finishTick - b.finishTick || a.index - b.index);
    const humans = race.drivers.filter((d) => !d.bot && !d.retired);
    const everyone = race.drivers.every((d) => d.retired || d.finishTick !== null);
    const allHumansFinished = humans.length > 0 && humans.every((d) => d.finishTick !== null);
    const finishGrace = allHumansFinished && race.tick - Math.max(...humans.map((d) => d.finishTick)) > 60 * 20;
    if (everyone || finishGrace) {
      race.drivers.forEach((d) => { if (d.finishTick === null) d.retired = true; });
      race.done = true;
    }
  }

  function snapshot(race) {
    const order = [...race.drivers].sort((a, b) => {
      if (a.retired !== b.retired) return a.retired ? 1 : -1;
      if (a.finishTick !== null || b.finishTick !== null) {
        return (a.finishTick ?? Infinity) - (b.finishTick ?? Infinity) || a.index - b.index;
      }
      return b.progress - a.progress || a.index - b.index;
    }).map((d) => d.id);
    return {
      tick: race.tick, done: race.done, order,
      drivers: race.drivers.map((d) => ({
        id: d.id, name: d.name, car: d.car, paint: d.paint, x: d.x, z: d.z,
        vx: d.vx, vz: d.vz, yaw: d.yaw, heading: d.heading, speed: d.speed,
        slip: d.slipAngle, loose: d.loose, wrong: d.wrong > 0.55,
        laps: d.laps, lapTime: d.started ? (d.finishTick !== null ? d.lastLap : race.tick - d.lapStart) : 0,
        bestLap: d.bestLap, finishTick: d.finishTick, retired: d.retired,
        resetCount: d.resetCount, score: Math.round(d.score + d.chain), combo: d.chain > 0 ? d.chainFactor : 0
      }))
    };
  }

  const api = { STEP, ROAD, clamp, mix, angle, cars, paints, course, makeTrack, at, nearest,
    neutral, input, create, tick, snapshot, botInput, reset };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RaceSim = api;
})(globalThis);

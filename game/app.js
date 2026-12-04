(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const Sim = RaceSim;
  const Room = RaceRoom;
  const native = globalThis.ApexAndroid;
  const track = Sim.makeTrack(Sim.course);
  const defaults = { car: 0, paint: [0, 1], name: "Driver", steering: "touch",
    sensitivity: 1, assist: .3, quality: 1, smoke: 1, sound: true, vibration: false, fps: false };
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
  const prefs = { ...defaults, ...read("apex-settings") };
  if (!Sim.cars[prefs.car]) prefs.car = 0;
  prefs.paint = Sim.cars.map((car, i) => Sim.paints[prefs.paint?.[i]] ? prefs.paint[i] : car.defaultPaint);
  const save = () => write("apex-settings", prefs);
  const selectedPaint = () => prefs.paint[prefs.car];
  const ghostKey = (car) => "apex-ghost-1-" + track.id + "-" + car;
  const paintHex = (index) => Sim.paints[index]?.[1] || "#f4a585";
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  let view;
  function makeView() {
    try { view = new RaceView($("world"), track); }
    catch (error) {
      $("fatal-reason").textContent = error.message;
      $("fatal").hidden = false;
    }
  }
  makeView();
  $("world").addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    view = null;
    $("fatal-reason").textContent = "Graphics were interrupted. Waiting for Android to restore them.";
    $("fatal").hidden = false;
  });
  $("world").addEventListener("webglcontextrestored", () => {
    $("fatal").hidden = true;
    makeView();
  });

  let page = "garage";
  let mode = "race";
  let room = null;
  let session = null;
  let previous = performance.now();
  let lastFrame = previous;
  let renderDue = previous;
  let accumulator = 0;
  let toastTimer;
  let turn = .48;
  let drag;
  let scan = false;
  let toastMessage = "";
  const pages = ["garage", "solo", "lan", "lobby", "hud", "results"];
  function show(next) {
    page = next === "lan" && room?.listing ? "lobby" : next;
    for (const id of pages) $(id).hidden = id !== page;
    $("nav").hidden = page === "hud" || page === "results";
    document.body.classList.toggle("racing", page === "hud" || page === "results");
    document.querySelectorAll("#nav nav button").forEach((button) => {
      const active = button.dataset.page === (page === "lobby" ? "lan" : page);
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    if (page === "solo") updateSolo();
  }

  function toast(message) {
    if (!message || (message === toastMessage && !$("toast").hidden)) return;
    toastMessage = message;
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3600);
  }

  function time(ticks) {
    if (ticks === null || !Number.isFinite(ticks)) return "—";
    const ms = Math.max(0, Math.round(ticks * 1000 / 60));
    return Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0") +
      "." + String(ms % 1000).padStart(3, "0");
  }
  function options(select, min, max) {
    select.replaceChildren();
    for (let n = min; n <= max; n++) select.add(new Option(n, n));
  }
  options($("solo-laps"), 1, 6);
  options($("lobby-laps"), 1, 6);
  $("driver-name").value = prefs.name;
  document.querySelectorAll("[data-page]").forEach((button) => button.onclick = () => show(button.dataset.page));
  $("open-solo").onclick = () => show(room?.listing ? "lobby" : "solo");

  function updateGarage() {
    const car = Sim.cars[prefs.car];
    $("category").textContent = car.className.toUpperCase();
    $("car-title").textContent = car.name;
    $("car-description").textContent = car.description;
    $("paint-label").textContent = Sim.paints[selectedPaint()][0];
    const statLabels = ["Acceleration", "Top speed", "Braking", "Grip", "Drift"];
    $("stats").replaceChildren(...car.stats.map((value, i) => {
      const meter = element("div", undefined, "meter");
      meter.style.setProperty("--fill", value + "%");
      meter.setAttribute("role", "meter");
      meter.setAttribute("aria-valuenow", value);
      meter.setAttribute("aria-valuemin", "0");
      meter.setAttribute("aria-valuemax", "100");
      meter.setAttribute("aria-label", statLabels[i]);
      const row = element("div", undefined, "stat");
      row.append(element("span", statLabels[i]), meter, element("span", value));
      return row;
    }));
    $("paints").replaceChildren(...Sim.paints.map(([name, hex], i) => {
      const button = element("button", undefined, "paint" + (i === selectedPaint() ? " selected" : ""));
      button.style.background = hex;
      button.title = name;
      button.setAttribute("aria-label", name);
      button.setAttribute("aria-pressed", String(i === selectedPaint()));
      button.onclick = () => { prefs.paint[prefs.car] = i; updateProfile(); };
      return button;
    }));
    $("roster").replaceChildren(...Sim.cars.map((spec, i) => {
      const button = element("button", undefined, "car-pick" + (i === prefs.car ? " selected" : ""));
      button.setAttribute("aria-pressed", String(i === prefs.car));
      button.append(element("strong", spec.name), element("small", spec.className));
      button.onclick = () => { prefs.car = i; turn = .48; updateProfile(); };
      return button;
    }));
    $("open-solo").firstChild.textContent = room?.listing ? "Back to Room " : "Race Setup ";
  }
  function updateProfile() {
    save();
    updateGarage();
    if (room?.listing) sendRoom({ kind: "profile", ...playerProfile() });
  }
  $("turntable").onpointerdown = (event) => {
    if (event.target.closest("button")) return;
    drag = { id: event.pointerId, x: event.clientX };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  $("turntable").onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    turn = Sim.angle(turn + (event.clientX - drag.x) * .012);
    drag.x = event.clientX;
  };
  $("turntable").onlostpointercapture = () => { drag = null; };
  $("rotate").onclick = () => { turn += Math.PI / 4; };
  updateGarage();

  function updateSolo() {
    document.querySelectorAll("[data-mode]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.mode === mode);
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    });
    for (const row of document.querySelectorAll(".solo-ai")) row.hidden = mode !== "race";
    $("solo-record").hidden = mode !== "trial";
    if (mode === "trial") {
      const record = read(ghostKey(prefs.car));
      $("solo-record").textContent = record ? "Personal best " + time(record.time) : "Complete a lap to save your ghost.";
    }
    $("start-solo").firstChild.textContent = mode === "race" ? "Start Race " :
      mode === "trial" ? "Start Time Trial " : "Start Drift Attack ";
  }
  $("modes").onclick = (event) => {
    const button = event.target.closest("button[data-mode]");
    if (button) { mode = button.dataset.mode; updateSolo(); }
  };

  const keyMap = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
    ArrowUp: "gas", KeyW: "gas", ArrowDown: "brake", KeyS: "brake", Space: "handbrake", KeyR: "reset" };
  const keys = new Set();
  const touches = new Map();
  const padButtons = new Set();
  const webPadButtons = new Set();
  let nativePad = [0, 0, 0];
  let tilt = 0;
  let tiltCenter = null;
  let resetPending = false;

  function clearControls() {
    keys.clear();
    touches.clear();
    padButtons.clear();
    webPadButtons.clear();
    nativePad = [0, 0, 0];
    resetPending = false;
    for (const button of document.querySelectorAll("[data-input]")) button.classList.remove("down");
  }
  function resetTap() {
    resetPending = true;
    if (prefs.vibration) native?.buzz();
  }
  for (const button of document.querySelectorAll("[data-input]")) {
    const name = button.dataset.input;
    button.onpointerdown = (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touches.set(event.pointerId, name);
      button.classList.add("down");
      if (name === "reset") resetTap();
    };
    const release = (event) => {
      touches.delete(event.pointerId);
      if (![...touches.values()].includes(name)) button.classList.remove("down");
    };
    button.onpointerup = release;
    button.onpointercancel = release;
    button.onlostpointercapture = release;
    button.oncontextmenu = (event) => event.preventDefault();
  }
  addEventListener("keydown", (event) => {
    if (page !== "hud" || $("race-menu").open) return;
    if (event.code === "Escape") { openRaceMenu(); return; }
    const action = keyMap[event.code];
    if (!action) return;
    event.preventDefault();
    keys.add(event.code);
    if (action === "reset" && !event.repeat) resetTap();
  });
  addEventListener("keyup", (event) => keys.delete(event.code));
  addEventListener("blur", clearControls);
  globalThis.apexTilt = (value) => {
    if (Number.isFinite(value)) {
      tilt = Sim.mix(tilt, value, .28);
      if (tiltCenter === null) tiltCenter = tilt;
    }
  };
  if (!native) addEventListener("deviceorientation", (event) => {
    if (prefs.steering !== "tilt" || event.beta === null) return;
    const reverse = screen.orientation?.angle === 270 ? -1 : 1;
    globalThis.apexTilt(Math.sin(event.beta * Math.PI / 180) * 9.8 * reverse);
  });
  globalThis.apexPadAxis = (x, gas, brake) => { nativePad = [x, gas, brake]; };
  globalThis.apexPadKey = (name, down) => {
    if (!down) { padButtons.delete(name); return; }
    if (page !== "hud") return;
    padButtons.add(name);
    if (name === "reset") resetTap();
    if (name === "menu") openRaceMenu();
  };
  function command() {
    const pad = native ? null : Array.from(navigator.getGamepads?.() || []).find(Boolean);
    if (pad) {
      const update = (action, pressed) => {
        if (pressed && !webPadButtons.has(action) && action === "reset") resetTap();
        if (pressed && !webPadButtons.has(action) && action === "menu") openRaceMenu();
        if (pressed) webPadButtons.add(action);
        else webPadButtons.delete(action);
      };
      update("gas", pad.buttons[0]?.pressed);
      update("brake", pad.buttons[1]?.pressed);
      update("handbrake", pad.buttons[2]?.pressed);
      update("reset", pad.buttons[3]?.pressed);
      update("menu", pad.buttons[9]?.pressed);
      update("left", pad.buttons[14]?.pressed);
      update("right", pad.buttons[15]?.pressed);
    }
    const held = (name) => [...keys].some((key) => keyMap[key] === name) ||
      [...touches.values()].includes(name) || padButtons.has(name) || (pad && webPadButtons.has(name));
    const analog = pad?.axes[0] ?? nativePad[0];
    const steer = (held("right") ? 1 : 0) - (held("left") ? 1 : 0) +
      (Math.abs(analog) > .13 ? analog : 0) +
      (prefs.steering === "tilt" ? (tilt - (tiltCenter ?? tilt)) / 3.3 : 0);
    if ($("race-menu").open) return Sim.neutral();
    return {
      steer: Sim.clamp(steer * prefs.sensitivity, -1, 1),
      throttle: Math.max(held("gas") ? 1 : 0, pad?.buttons[7]?.value ?? nativePad[1]),
      brake: Math.max(held("brake") ? 1 : 0, pad?.buttons[6]?.value ?? nativePad[2]),
      assist: prefs.assist, handbrake: !!held("handbrake"), reset: resetPending
    };
  }

  function refreshSettings() {
    document.body.classList.toggle("tilt", prefs.steering === "tilt");
    document.querySelector(".tilt-row").hidden = prefs.steering !== "tilt";
    $("performance").hidden = !prefs.fps;
    native?.tilt(prefs.steering === "tilt");
  }
  for (const [id, name] of Object.entries({
    "steering-mode": "steering", sensitivity: "sensitivity", assist: "assist",
    quality: "quality", smoke: "smoke", sound: "sound", vibration: "vibration", "show-fps": "fps"
  })) {
    const input = $(id);
    const check = input.type === "checkbox";
    if (check) input.checked = prefs[name];
    else input.value = prefs[name];
    input.onchange = () => {
      prefs[name] = check ? input.checked : name === "steering" ? input.value : Number(input.value);
      save();
      refreshSettings();
    };
  }
  $("settings-open").onclick = () => $("settings").showModal();
  $("calibrate").onclick = () => { tiltCenter = tilt; toast("Tilt center set."); };
  refreshSettings();

  class Sound {
    start() {
      if (this.context) { this.context.resume().catch(() => {}); return; }
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      try {
        const c = this.context = new Audio();
        c.resume().catch(() => {});
        this.master = c.createGain();
        this.master.gain.value = 0;
        this.master.connect(c.destination);
        this.engines = [0, 1].map(() => {
          const low = c.createOscillator();
          const high = c.createOscillator();
          const filter = c.createBiquadFilter();
          const gain = c.createGain();
          low.type = "triangle";
          high.type = "sawtooth";
          filter.type = "lowpass";
          gain.gain.value = 0;
          low.connect(filter); high.connect(filter); filter.connect(gain); gain.connect(this.master);
          low.start(); high.start();
          return { low, high, filter, gain };
        });
        const source = c.createBufferSource();
        const buffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        source.buffer = buffer;
        source.loop = true;
        const tire = c.createBiquadFilter();
        tire.type = "bandpass";
        tire.frequency.value = 1320;
        tire.Q.value = 2.6;
        this.tires = c.createGain();
        this.tires.gain.value = 0;
        source.connect(tire); tire.connect(this.tires); this.tires.connect(this.master);
        source.start();
      } catch { this.context = null; }
    }

    update(focus, rival, throttle) {
      if (!this.master) return;
      const now = this.context.currentTime;
      const smooth = (destination, value) => destination.setTargetAtTime(value, now, .06);
      smooth(this.master.gain, focus && prefs.sound ? .58 : 0);
      if (!focus) return;
      const distance = rival ? Math.hypot(focus.x - rival.x, focus.z - rival.z) : Infinity;
      [focus, rival].forEach((driver, i) => {
        const voice = this.engines[i];
        if (!driver) { smooth(voice.gain.gain, 0); return; }
        const tune = Sim.cars[driver.car].engine;
        const speed = Math.max(0, driver.speed);
        const gear = speed > 46 ? 20 : speed > 33 ? 14 : speed > 21 ? 9 : speed > 11 ? 4 : 0;
        const tone = (34 + speed * 2.95 - gear * 3 + (i === 0 ? throttle * 10 : 6)) * tune;
        smooth(voice.low.frequency, tone);
        smooth(voice.high.frequency, tone * (driver.car === 0 ? 2.02 : 2.48));
        smooth(voice.filter.frequency, 145 + speed * (driver.car === 0 ? 11 : 7));
        smooth(voice.gain.gain, i === 0 ? .082 + throttle * .042 : .08 / (1 + distance / 7));
      });
      smooth(this.tires.gain, Sim.clamp((Math.abs(focus.slip) - .13) * focus.speed / 65, 0, .28));
    }
  }
  const sound = new Sound();
  function playerProfile() {
    return { name: prefs.name, car: prefs.car, paint: selectedPaint() };
  }
  function beginSession(config, localId, snapshot, race = null) {
    if (!view) { toast("3D graphics are unavailable."); return; }
    const record = config.mode === "trial" ? read(ghostKey(prefs.car)) : null;
    session = { config, localId, snapshot, race, record, lapSamples: [],
      recordedLaps: 0, newRecord: false, lastHud: 0, timeline: null, lastSent: 0 };
    if (!race) {
      session.timeline = new Room.Timeline();
      session.timeline.add(snapshot, performance.now());
    }
    accumulator = 0;
    view.camera = null;
    $("drift-hud").hidden = config.mode !== "drift";
    clearControls();
    sound.start();
    show("hud");
  }

  function startSolo() {
    if (room) leaveNetwork(false);
    const config = { laps: Number($("solo-laps").value), mode, difficulty: Number($("difficulty").value) };
    const bots = mode === "race" ? Number($("solo-bots").value) : 0;
    const roster = [{ id: "local", ...playerProfile() }, ...Room.botRoster(bots, 1)];
    const race = Sim.create(track, config, roster);
    beginSession(config, "local", Sim.snapshot(race), race);
  }
  $("start-solo").onclick = startSolo;

  function recordGhost(race) {
    const driver = race.drivers[0];
    if (driver.laps > session.recordedLaps) {
      session.recordedLaps = driver.laps;
      if (session.lapSamples.length > 5 && (!session.record || driver.lastLap < session.record.time)) {
        session.record = { time: driver.lastLap, car: driver.car, samples: session.lapSamples };
        session.newRecord = write(ghostKey(driver.car), session.record);
      }
      session.lapSamples = [];
    }
    const elapsed = race.tick - driver.lapStart;
    if (driver.started && driver.finishTick === null &&
      (!session.lapSamples.length || elapsed - session.lapSamples.at(-1)[0] >= 4) && session.lapSamples.length < 18000) {
      session.lapSamples.push([Math.round(elapsed * 100) / 100,
        Math.round(driver.x * 100) / 100, Math.round(driver.z * 100) / 100, Math.round(driver.heading * 1000) / 1000]);
    }
  }
  function ghostAt(driver) {
    const record = session.record;
    if (!record?.samples?.length || !driver.lapTime || driver.lapTime > record.time) return null;
    let lo = 0;
    let hi = record.samples.length - 1;
    while (hi - lo > 1) {
      const middle = (lo + hi) >> 1;
      if (record.samples[middle][0] <= driver.lapTime) lo = middle;
      else hi = middle;
    }
    const a = record.samples[lo];
    const b = record.samples[hi];
    const amount = b[0] > a[0] ? Sim.clamp((driver.lapTime - a[0]) / (b[0] - a[0]), 0, 1) : 0;
    return { car: record.car, x: Sim.mix(a[1], b[1], amount), z: Sim.mix(a[2], b[2], amount),
      heading: a[3] + Sim.angle(b[3] - a[3]) * amount };
  }

  function results(snapshot) {
    if (!session) return;
    session.snapshot = snapshot;
    clearControls();
    if ($("race-menu").open) $("race-menu").close("resume");
    const driver = snapshot.drivers.find((d) => d.id === session.localId);
    const place = snapshot.order.indexOf(driver.id) + 1;
    const config = session.config;
    $("results-mode").textContent = track.name.toUpperCase();
    $("result-summary").textContent = config.mode === "drift" ? driver.score.toLocaleString() + " drift points" :
      config.mode === "trial" ? (session.newRecord ? "New personal best · " : "Best lap · ") + time(driver.bestLap) :
        driver.retired ? "Did not finish" : "Position " + place + " of " + snapshot.drivers.length;
    $("result-list").replaceChildren(...snapshot.order.map((id, i) => {
      const d = snapshot.drivers.find((entry) => entry.id === id);
      const line = element("li");
      const dot = element("span", "", "color-dot");
      dot.style.background = paintHex(d.paint);
      line.append(element("strong", i + 1), dot, element("span", d.name + " · " + Sim.cars[d.car].name),
        element("span", d.retired ? "DNF" : time(d.finishTick)));
      return line;
    }));
    $("rematch-status").textContent = "";
    $("result-main").disabled = false;
    $("result-main").firstChild.textContent = room ? "Rematch " : "Race Again ";
    show("results");
  }
  $("result-main").onclick = () => {
    if (!room) { startSolo(); return; }
    if (room.host) {
      room.host.rematch();
      native?.advertise(true);
    } else {
      sendRoom({ kind: "rematch" });
      $("rematch-status").textContent = "Waiting for the host to reopen the room.";
      $("result-main").disabled = true;
    }
  };
  $("result-exit").onclick = () => { session = null; if (room) leaveNetwork(); else show("solo"); };

  function openRaceMenu() {
    const menu = $("race-menu");
    if (page !== "hud" || menu.open) return;
    clearControls();
    $("pause-title").textContent = room ? "Race Menu" : "Paused";
    menu.returnValue = "resume";
    menu.showModal();
  }
  $("pause").onclick = openRaceMenu;
  $("race-menu").onclose = () => {
    if ($("race-menu").returnValue !== "exit" || page !== "hud") return;
    session = null;
    if (room) leaveNetwork();
    else show("solo");
  };
  globalThis.apexBack = () => {
    if ($("settings").open) $("settings").close();
    else if ($("race-menu").open) $("race-menu").close("resume");
    else if (page === "hud") openRaceMenu();
    else if (page === "lobby") leaveNetwork();
    else if (page === "results") $("result-exit").click();
    else show("garage");
  };
  globalThis.apexSuspend = () => {
    clearControls();
    if (page === "hud" && !room) openRaceMenu();
  };

  function networkStatus(text) { $("lan-status").textContent = text; }
  function leaveNetwork(navigate = true) {
    room = null;
    native?.leave();
    if (navigate) {
      session = null;
      show("lan");
      networkStatus("Connect the devices to the same Wi-Fi network.");
    }
    updateGarage();
  }
  function send(id, value) { native?.send(id, JSON.stringify(value)); }
  function sendRoom(message) {
    if (room?.host) room.host.receive("host", message);
    else if (room) send("host", message);
  }
  function roomUpdate(message) {
    if (!room) return;
    if (message.kind === "lobby") {
      room.listing = message;
      updateLobby();
      updateGarage();
      if (page !== "garage" || session || room.initial) show("lobby");
      room.initial = false;
      session = null;
    } else if (message.kind === "start") {
      native?.advertise(false);
      beginSession({ laps: message.laps, mode: "race" }, room.id, message.snapshot, room.host?.race || null);
    } else if (message.kind === "state" && session?.timeline) {
      session.timeline.add(message.snapshot, performance.now());
    } else if (message.kind === "results") {
      results(message.snapshot);
    } else if (message.kind === "rematch") {
      $("rematch-status").textContent = message.name + " requested a rematch.";
    }
  }
  function updateLobby() {
    const list = room.listing;
    const local = list.drivers.find((d) => d.id === room.id);
    $("room-address").textContent = room.host ?
      (room.address ? "Host IP " + room.address : "Host IP unavailable. Try room discovery.") : "Connected to " + room.address;
    $("lobby-laps").value = list.laps;
    $("lobby-laps").disabled = !room.host;
    options($("lobby-bots"), 0, 6 - list.drivers.length);
    $("lobby-bots").value = list.bots;
    $("lobby-bots").disabled = !room.host;
    $("ready").textContent = local?.ready ? "Cancel Ready" : "Ready";
    $("host-start").hidden = !room.host;
    $("host-start").disabled = !list.drivers.every((d) => d.ready) || list.drivers.length + list.bots < 2;
    $("drivers").replaceChildren(...list.drivers.map((driver) => {
      const line = element("li");
      const dot = element("span", "", "color-dot");
      dot.style.background = paintHex(driver.paint);
      line.append(dot, element("span", driver.name + (driver.id === room.id ? " (you)" : "") +
        " · " + Sim.cars[driver.car].name), element("span", driver.ready ? "Ready" : "Selecting"));
      return line;
    }));
  }
  $("ready").onclick = () => {
    const local = room.listing.drivers.find((d) => d.id === room.id);
    sendRoom({ kind: "ready", ready: !local?.ready });
  };
  $("leave").onclick = () => leaveNetwork();
  $("host-start").onclick = () => room?.host?.start();
  $("lobby-laps").onchange = $("lobby-bots").onchange = () => {
    room?.host?.config(Number($("lobby-laps").value), Number($("lobby-bots").value));
  };
  $("driver-name").onchange = () => {
    prefs.name = Room.profile({ name: $("driver-name").value }, "Driver").name;
    $("driver-name").value = prefs.name;
    updateProfile();
  };
  function requireNative() {
    if (native) return true;
    networkStatus("Open the Android app to host or join a local Wi-Fi room.");
    return false;
  }
  $("create-room").onclick = () => {
    if (!requireNative() || room) return;
    $("driver-name").onchange();
    room = { id: "host", address: "", initial: true, starting: true,
      host: new Room.Host(track, playerProfile(), send, roomUpdate) };
    networkStatus("Opening room…");
    native.host(prefs.name + "’s room");
  };
  function join(address) {
    if (!requireNative() || room) return;
    $("driver-name").onchange();
    room = { id: null, address, initial: true, starting: true };
    networkStatus("Joining " + address + "…");
    native.join(address);
  }
  $("manual").onsubmit = (event) => { event.preventDefault(); join($("host-ip").value.trim()); };
  $("scan-rooms").onclick = () => {
    if (!requireNative() || scan || room) return;
    scan = true;
    $("scan-rooms").disabled = true;
    $("rooms").replaceChildren();
    networkStatus("Looking for rooms…");
    native.discover();
  };
  globalThis.apexNetwork = (type, id, value) => {
    if (type === "room" && scan) {
      const button = element("button", undefined, "ghost small");
      button.append(element("span", value), element("span", id));
      button.onclick = () => join(id);
      $("rooms").append(button);
    } else if (type === "scanDone") {
      scan = false;
      $("scan-rooms").disabled = false;
      if (!room) networkStatus($("rooms").children.length ? "Select a room to join." : "No rooms found. Try the host’s IPv4 address.");
    } else if (type === "hosting" && room?.host) {
      room.starting = false;
      room.address = value;
      room.host.publish();
    } else if (type === "connected" && room && !room.host) {
      send("host", { kind: "hello", version: Room.VERSION, ...playerProfile() });
    } else if (type === "message" && room) {
      let message;
      try { message = JSON.parse(value); } catch { return; }
      if (!message || typeof message !== "object") return;
      if (room.host) room.host.receive(id, message);
      else if (message.kind === "welcome") { room.id = message.id; room.starting = false; }
      else if (message.kind === "rejected") { leaveNetwork(); networkStatus(message.reason); }
      else if (room.id) roomUpdate(message);
    } else if (type === "disconnected" && room) {
      if (room.host) {
        const driver = room.host.drivers.get(id);
        room.host.disconnect(id);
        if (driver) toast(driver.name + " disconnected.");
      } else {
        leaveNetwork();
        networkStatus("Lost connection to the host.");
      }
    } else if (type === "error" && room?.starting) {
      leaveNetwork();
      networkStatus(value);
    } else if (type === "notice") {
      networkStatus(value);
      if (page !== "lan") toast(value);
    }
  };

  const minimap = $("map");
  const ink = minimap.getContext("2d");
  const xList = track.sections.map((p) => p.x);
  const zList = track.sections.map((p) => p.z);
  const minX = Math.min(...xList);
  const minZ = Math.min(...zList);
  const mapScale = Math.min((minimap.width - 30) / (Math.max(...xList) - minX),
    (minimap.height - 28) / (Math.max(...zList) - minZ));
  const mapPoint = (p) => [14 + (p.x - minX) * mapScale, 15 + (p.z - minZ) * mapScale];
  const path = new Path2D();
  track.sections.forEach((p, i) => i ? path.lineTo(...mapPoint(p)) : path.moveTo(...mapPoint(p)));
  path.closePath();
  function drawMap(snapshot, local) {
    ink.clearRect(0, 0, minimap.width, minimap.height);
    ink.lineJoin = "round";
    ink.lineWidth = 12;
    ink.strokeStyle = "#4c5d71";
    ink.stroke(path);
    ink.lineWidth = 7;
    ink.strokeStyle = "#b0bbc9";
    ink.stroke(path);
    const [x, y] = mapPoint(track.gates[0]);
    ink.fillStyle = "#f8dfcb";
    ink.fillRect(x - 2, y - 8, 4, 16);
    for (const d of [...snapshot.drivers.filter((d) => d.id !== local.id), local]) {
      if (d.retired) continue;
      const [x, y] = mapPoint(d);
      ink.beginPath();
      ink.arc(x, y, d.id === local.id ? 6.8 : 4.6, 0, Math.PI * 2);
      ink.fillStyle = paintHex(d.paint);
      ink.fill();
      ink.lineWidth = d.id === local.id ? 2.7 : 1.35;
      ink.strokeStyle = d.id === local.id ? "#fff8ed" : "#122231";
      ink.stroke();
    }
  }

  function updateHud(snapshot, driver, now) {
    if (now - session.lastHud < 55) return;
    session.lastHud = now;
    $("position").textContent = (snapshot.order.indexOf(driver.id) + 1) + " / " + snapshot.drivers.length;
    $("lap").textContent = Math.min(driver.laps + 1, session.config.laps) + " / " + session.config.laps;
    $("lap-time").textContent = time(driver.lapTime);
    $("speed-value").textContent = Math.round(driver.speed * 3.6);
    if (session.config.mode === "drift") {
      $("score").textContent = driver.score.toLocaleString();
      $("combo").textContent = driver.combo ? "×" + driver.combo.toFixed(1) : "";
    }
    let message = "";
    let warning = false;
    if (session.timeline && now - session.timeline.latestAt > 850) {
      message = "Waiting for host";
      warning = true;
    } else if (snapshot.tick < 0) message = String(-Math.floor(snapshot.tick / 60));
    else if (snapshot.tick < 47) message = "GO";
    else if (driver.finishTick !== null) message = "FINISHED";
    else if (driver.wrong) { message = "WRONG WAY"; warning = true; }
    $("message").textContent = message;
    $("message").classList.toggle("warning", warning);
    drawMap(snapshot, driver);
  }

  const renderScale = [.62, .82, 1];
  let fpsCount = 0;
  let fpsAt = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const delta = Sim.clamp((now - previous) / 1000, 0, .12);
    previous = now;
    if (page === "hud" && session) {
      const active = session;
      const controls = command();
      if (active.race) {
        if (!$("race-menu").open || room) accumulator += delta;
        else accumulator = 0;
        let advanced = false;
        while (accumulator + 1e-8 >= Sim.STEP && page === "hud") {
          accumulator -= Sim.STEP;
          if (room?.host) room.host.advance(controls);
          else {
            Sim.tick(active.race, { local: controls });
            if (active.config.mode === "trial") recordGhost(active.race);
            if (active.race.done) results(Sim.snapshot(active.race));
          }
          controls.reset = false;
          resetPending = false;
          advanced = true;
        }
        if (advanced && page === "hud") {
          active.snapshot = Sim.snapshot(active.race);
        }
      } else if (active.timeline) {
        if (now - active.lastSent >= 46) {
          sendRoom({ kind: "input", data: controls });
          active.lastSent = now;
          resetPending = false;
        }
        active.snapshot = active.timeline.sample(delta) || active.snapshot;
      }
    }

    const sinceFrame = now - lastFrame;
    const interval = 1000 / (prefs.quality === 0 ? 30 : 60);
    if (now + .75 < renderDue || !view) return;
    renderDue += interval;
    if (now + .75 >= renderDue) renderDue = now + interval;
    const visualDelta = Math.min(.12, sinceFrame / 1000);
    lastFrame = now;
    view.scale = renderScale[prefs.quality] ?? renderScale[1];
    if ((page === "hud" || page === "results") && session) {
      const snap = session.snapshot;
      const driver = snap.drivers.find((d) => d.id === session.localId);
      const ghost = session.config.mode === "trial" ? ghostAt(driver) : null;
      view.race(snap, driver, ($("race-menu").open && !room) ? 0 : visualDelta, prefs.smoke, ghost);
      if (page === "hud") {
        updateHud(snap, driver, now);
        const rival = snap.drivers.filter((d) => d.id !== driver.id && !d.retired)
          .sort((a, b) => Math.hypot(a.x - driver.x, a.z - driver.z) - Math.hypot(b.x - driver.x, b.z - driver.z))[0];
        const throttle = [...touches.values()].includes("gas") || keys.has("KeyW") || keys.has("ArrowUp") ||
          padButtons.has("gas") || nativePad[1] > .45;
        sound.update($("race-menu").open ? null : driver, rival, throttle ? 1 : 0);
        fpsCount++;
        if (now - fpsAt > 1000) {
          $("performance").textContent = Math.round(fpsCount * 1000 / (now - fpsAt)) + " FPS";
          fpsCount = 0;
          fpsAt = now;
        }
      } else sound.update(null);
    } else {
      view.garage(prefs.car, selectedPaint(), turn);
      sound.update(null);
      fpsCount = 0;
      fpsAt = now;
    }
  }

  show("garage");
  requestAnimationFrame(frame);
})();

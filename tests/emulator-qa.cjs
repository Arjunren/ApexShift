const assert = require("node:assert/strict");
const { writeFile } = require("node:fs/promises");
const { setTimeout: sleep } = require("node:timers/promises");

async function connect(port) {
  const response = await fetch("http://127.0.0.1:" + port + "/json/list");
  const tab = (await response.json()).find((page) => page.url.endsWith("/index.html"));
  assert.ok(tab, "Apex Shift WebView was not found on port " + port);
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map();
  const errors = [];
  let sequence = 0;
  socket.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    if (data.method === "Runtime.exceptionThrown") {
      errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
    }
    const handle = pending.get(data.id);
    if (!handle) return;
    pending.delete(data.id);
    if (data.error) handle.reject(Error(data.error.message));
    else handle.resolve(data.result);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error("DevTools timed out on " + method));
    }, 42000);
    pending.set(id, {
      resolve: (result) => { clearTimeout(timer); resolve(result); },
      reject: (error) => { clearTimeout(timer); reject(error); }
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await call("Runtime.enable");
  const run = async (expression) => {
    let result;
    try { result = await call("Runtime.evaluate", { expression, returnByValue: true }); }
    catch (error) { throw Error("Port " + port + " evaluating " + expression.slice(0, 115) + " · " + error.message); }
    if (result.exceptionDetails) throw Error(result.result.description);
    return result.result.value;
  };
  const click = (id) => run("document.getElementById(" + JSON.stringify(id) + ").click()");
  const select = (id, value) => run(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  const wait = async (condition, ms = 8000) => {
    const end = Date.now() + ms;
    do {
      if (await run(condition)) return;
      await sleep(135);
    } while (Date.now() < end);
    throw Error("Timed out on " + condition);
  };
  const screenshot = async (file) => {
    const result = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(file, Buffer.from(result.data, "base64"));
  };
  const close = () => socket.close();
  try {
    await wait("document.readyState === 'complete' && typeof RaceView === 'function' && typeof apexBack === 'function'", 18000);
    return { run, click, select, wait, call, screenshot, close, errors };
  } catch (error) {
    close();
    throw error;
  }
}

const isShown = (id) => "!document.getElementById(" + JSON.stringify(id) + ").hidden";
const text = (id) => "document.getElementById(" + JSON.stringify(id) + ").textContent";

async function probe(app, drive, stepCount = 1, steerGuests = false) {
  await app.run(`(() => {
    const base = window.qaBaseTick || RaceSim.tick;
    const draw = window.qaBaseDraw || RaceView.prototype.race;
    window.qaBaseTick = base;
    window.qaBaseDraw = draw;
    window.qa = { frames: [], maxSlip: 0, peakSpeed: 0, resets: 0, remoteInputs: 0 };
    RaceSim.tick = function (race, commands) {
      const driver = race.drivers[0];
      for (let index = 0; index < ${stepCount} && !race.done; index++) {
        if (${drive}) commands[driver.id] = RaceSim.botInput(race, driver);
        if (${steerGuests}) {
          for (const guest of race.drivers.slice(1)) {
            // Keep the transport in the driving path. Only steer a guest whose throttle reached the host.
            if (guest.bot || !commands[guest.id]?.throttle) continue;
            qa.remoteInputs++;
            commands[guest.id] = RaceSim.botInput(race, guest);
          }
        }
        base(race, commands);
      }
      qa.tick = race.tick;
      qa.speed = driver.speed;
      qa.slip = driver.slipAngle;
      qa.laps = driver.laps;
      qa.resets = driver.resetCount;
      qa.peakSpeed = Math.max(qa.peakSpeed, driver.speed);
      qa.maxSlip = Math.max(qa.maxSlip, Math.abs(driver.slipAngle));
    };
    RaceView.prototype.race = function (snapshot, ...rest) {
      if (snapshot.tick > 0 && !snapshot.done && !document.getElementById("hud").hidden) {
        qa.frames.push(performance.now());
      }
      return draw.call(this, snapshot, ...rest);
    };
  })()`);
}

async function touch(app) {
  assert.equal(await app.run("document.getElementById('fatal').hidden"), true);
  await app.screenshot("build/qa-garage.png");
  await app.run("document.querySelectorAll('#roster button')[1].click()");
  assert.equal(await app.run(text("car-title")), "Vela S2");
  await app.run("document.querySelectorAll('#paints button')[1].click()");
  assert.equal(await app.run(text("paint-label")), "Ocean");
  await app.click("rotate");
  await app.click("open-solo");
  assert.deepEqual(await app.run("[...document.querySelector('#solo-laps').options].map(o => Number(o.value))"), [1, 2, 3, 4, 5, 6]);
  await probe(app, false);
  await app.click("start-solo");
  await app.wait("window.qa?.tick > 4");
  const points = {};
  for (const [index, input] of ["gas", "right", "handbrake", "reset"].entries()) {
    points[input] = await app.run(`(() => {
      const r = document.querySelector("[data-input='${input}']").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: ${index + 1} };
    })()`);
  }
  await app.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points.gas] });
  await app.wait("qa.speed > 12", 7000);
  await app.screenshot("build/qa-race.png");
  await app.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points.gas, points.right, points.handbrake] });
  await app.wait("qa.maxSlip > .24", 6000);
  await app.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await app.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points.reset] });
  await app.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await app.wait("qa.resets >= 1");
  console.log(JSON.stringify(await app.run("({peakKmh: qa.peakSpeed * 3.6, maximumSlipDegrees: qa.maxSlip * 180 / Math.PI, resets: qa.resets})")));
  await app.click("pause");
  await app.run("document.querySelector('#race-menu [value=exit]').click()");
  await app.wait(isShown("solo"));
  await app.click("start-solo");
  await app.click("pause");
  assert.equal(await app.run("document.getElementById('race-menu').returnValue"), "resume");
  await app.run("document.getElementById('race-menu').close()");
  await app.wait(isShown("hud"));
  await app.click("pause");
  await app.run("document.querySelector('#race-menu [value=exit]').click()");
  await app.wait(isShown("solo"));
}

function rates(frames) {
  const times = frames.slice(1).map((time, index) => time - frames[index]).sort((a, b) => a - b);
  const elapsed = frames.at(-1) - frames[0];
  return {
    frames: frames.length,
    seconds: Number((elapsed / 1000).toFixed(2)),
    meanFps: Number((times.length * 1000 / elapsed).toFixed(2)),
    p95FrameMs: Number(times[Math.floor(times.length * .95)].toFixed(2)),
    p99FrameMs: Number(times[Math.floor(times.length * .99)].toFixed(2))
  };
}

async function solo(app) {
  await app.run("document.querySelector('nav [data-page=solo]').click()");
  await app.select("solo-laps", "1");
  await app.run("document.querySelector('[data-mode=trial]').click()");
  await probe(app, true, 3);
  await app.click("start-solo");
  await app.wait(isShown("results"), 60000);
  assert.match(await app.run(text("result-summary")), /New personal best|Best lap/);
  assert.ok(await app.run("Object.keys(localStorage).some(k => k.startsWith('apex-ghost-1-') && JSON.parse(localStorage[k]).samples.length > 20)"));
  await app.click("result-exit");
  assert.match(await app.run(text("solo-record")), /Personal best/);
  await probe(app, true, 3);
  await app.run(`(() => {
    const draw = RaceView.prototype.race;
    RaceView.prototype.race = function (snapshot, focus, dt, smoke, ghost) {
      if (ghost) qa.ghostDrawn = true;
      return draw.call(this, snapshot, focus, dt, smoke, ghost);
    };
  })()`);
  await app.click("start-solo");
  await app.wait("qa.ghostDrawn === true", 15000);
  await app.wait(isShown("results"), 60000);
  await app.click("result-exit");
  console.log(JSON.stringify({ timeTrial: "saved ghost rendered on a subsequent run" }));
  await benchmark(app);
}

async function benchmark(app) {
  await app.run("document.querySelector('nav [data-page=solo]').click()");
  await app.select("solo-laps", "1");
  await app.run("document.querySelector('[data-mode=race]').click()");
  await app.select("solo-bots", "5");
  for (const preset of ["0", "1"]) {
    await app.select("quality", preset);
    await probe(app, true);
    await app.click("start-solo");
    await app.wait(isShown("results"), 95000);
    assert.equal(await app.run("document.querySelectorAll('#result-list li').length"), 6);
    assert.equal(await app.run("qa.laps"), 1);
    assert.equal(await app.run("document.querySelectorAll('#result-list li').length === [...document.querySelectorAll('#result-list li')].filter(x => !x.textContent.includes('DNF')).length"), true);
    console.log(JSON.stringify({ preset: preset === "0" ? "Battery" : "Balanced",
      ...rates(await app.run("qa.frames")), results: await app.run(text("result-list")) }));
    if (preset === "1") await app.screenshot("build/qa-results.png");
    await app.click("result-exit");
  }
}

async function multiplayer(host, guest, fallback) {
  await host.select("quality", "0");
  await guest.select("quality", "0");
  await host.run("document.querySelector('nav [data-page=lan]').click()");
  await guest.run("document.querySelector('nav [data-page=lan]').click()");
  await host.select("driver-name", "Meridian Host");
  await guest.select("driver-name", "Meridian Guest");
  await host.click("create-room");
  await host.wait(isShown("lobby"));
  await host.select("lobby-bots", "0");
  await guest.click("scan-rooms");
  await guest.wait("!document.getElementById('scan-rooms').disabled");
  const discovery = await guest.run("document.querySelector('#rooms button')?.textContent || ''");
  console.log(JSON.stringify({ discoveredRoom: discovery || null, manualFallback: fallback }));
  if (discovery) await guest.run("document.querySelector('#rooms button').click()");
  else {
    await guest.select("host-ip", fallback);
    await guest.run("document.getElementById('manual').requestSubmit()");
  }
  try { await guest.wait(isShown("lobby"), 10000); }
  catch (error) { throw Error(error.message + " · " + await guest.run(text("lan-status"))); }
  await guest.run(`(() => {
    const base = window.apexNetwork;
    window.apexNetwork = function (event, id, value) {
      base(event, id, value);
      if (event !== "message") return;
      const message = JSON.parse(value);
      if (message.kind === "state") window.apexPadAxis(0, 1, 0);
    };
  })()`);

  for (const bots of [0, 4]) {
    await host.select("lobby-bots", String(bots));
    await host.click("ready");
    await guest.click("ready");
    await probe(host, true, 1, true);
    await host.wait("!document.getElementById('host-start').disabled");
    await host.click("host-start");
    await guest.wait(isShown("hud"));
    console.log(JSON.stringify({ raceStarted: true, humans: 2, bots }));
    await Promise.all([host.wait(isShown("results"), 95000), guest.wait(isShown("results"), 95000)]);
    const results = await host.run(text("result-list"));
    const remoteInputs = await host.run("qa.remoteInputs");
    assert.ok(remoteInputs > 120, "too few guest throttle instructions reached the host");
    assert.equal(results, await guest.run(text("result-list")));
    assert.equal(await host.run("document.querySelectorAll('#result-list li').length"), 2 + bots);
    assert.doesNotMatch(results, /DNF/);
    await guest.click("result-main");
    await host.wait(text("rematch-status") + ".includes('requested')");
    await host.click("result-main");
    await guest.wait(isShown("lobby"));
    assert.equal(await guest.run("document.querySelectorAll('#drivers li').length"), 2);
    console.log(JSON.stringify({ transport: discovery ? "emulated Wi-Fi discovery" : "manual IPv4",
      humans: 2, bots, remoteInputTicks: remoteInputs, results, rematch: true }));
  }
  await guest.click("leave");
  await host.wait("document.querySelectorAll('#drivers li').length === 1");
  if (discovery && fallback) {
    await guest.select("host-ip", fallback);
    await guest.run("document.getElementById('manual').requestSubmit()");
    await guest.wait(isShown("lobby"));
    await host.wait("document.querySelectorAll('#drivers li').length === 2");
    console.log(JSON.stringify({ manualJoin: fallback, connected: true }));
    await guest.click("leave");
    await host.wait("document.querySelectorAll('#drivers li').length === 1");
  }
  await host.click("leave");
}

async function main() {
  const [scenario, hostPort, guestPort, address] = process.argv.slice(2);
  assert.ok(["touch", "solo", "bench", "room"].includes(scenario), "Use touch, solo, bench or room followed by DevTools port(s).");
  const host = await connect(hostPort);
  let guest;
  try {
    if (scenario === "touch") await touch(host);
    if (scenario === "solo") await solo(host);
    if (scenario === "bench") await benchmark(host);
    if (scenario === "room") {
      guest = await connect(guestPort);
      await multiplayer(host, guest, address);
    }
    assert.deepEqual(host.errors, []);
    if (guest) assert.deepEqual(guest.errors, []);
  } finally {
    if (host.errors.length) console.error("Host WebView errors", host.errors.slice(0, 4));
    if (guest?.errors.length) console.error("Guest WebView errors", guest.errors.slice(0, 4));
    if (guest) guest.close();
    host.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

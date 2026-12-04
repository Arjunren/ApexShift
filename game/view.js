(function () {
  "use strict";
  const { ROAD, at, mix, angle } = RaceSim;
  const palette = (hex) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const length = Math.hypot(...a) || 1; return a.map((v) => v / length); };
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

  class Mesh {
    constructor() {
      this.vertices = [];
    }

    tri(a, b, c, hex, paint = 0) {
      const n = unit(cross(sub(b, a), sub(c, a)));
      const rgb = typeof hex === "string" ? palette(hex) : hex;
      for (const point of [a, b, c]) this.vertices.push(...point, ...n, ...rgb, paint);
    }

    quad(a, b, c, d, color, paint = 0) {
      this.tri(a, b, c, color, paint);
      this.tri(a, c, d, color, paint);
    }

    box(x, y, z, length, height, width, color, paint = 0) {
      const a = [x - length / 2, y, z - width / 2];
      const b = [x + length / 2, y, z - width / 2];
      const c = [x + length / 2, y, z + width / 2];
      const d = [x - length / 2, y, z + width / 2];
      const [e, f, g, h] = [a, b, c, d].map((p) => [p[0], p[1] + height, p[2]]);
      this.quad(a, b, f, e, color, paint);
      this.quad(b, c, g, f, color, paint);
      this.quad(c, d, h, g, color, paint);
      this.quad(d, a, e, h, color, paint);
      this.quad(e, h, g, f, color, paint);
    }
  }

  const location = (point, offset, height) =>
    [point.x - Math.sin(point.heading) * offset, height, point.z + Math.cos(point.heading) * offset];

  function strip(mesh, a, b, leftA, rightA, y, color) {
    mesh.quad(location(a, leftA, y), location(a, rightA, y),
      location(b, rightA, y), location(b, leftA, y), color);
  }

  function disk(mesh, radius, y, center, color) {
    for (let i = 0; i < 64; i++) {
      const a = i / 64 * Math.PI * 2;
      const b = (i + 1) / 64 * Math.PI * 2;
      mesh.tri([center[0], y, center[1]],
        [center[0] + radius * Math.cos(b), y, center[1] + radius * Math.sin(b)],
        [center[0] + radius * Math.cos(a), y, center[1] + radius * Math.sin(a)], color);
    }
  }

  function courseMesh(track) {
    const mesh = new Mesh();
    mesh.box(0, -1, 30, 1500, 0.93, 1500, "#3e504b");
    const total = Math.ceil(track.length / 1.8);
    for (let i = 0; i < total; i++) {
      const a = at(track, i * track.length / total);
      const b = at(track, (i + 1) * track.length / total);
      strip(mesh, a, b, -ROAD - 5.0, ROAD + 5.0, -0.045, i % 13 < 7 ? "#5c6454" : "#575f51");
      strip(mesh, a, b, -ROAD - 2.5, ROAD + 2.5, -0.022, "#535b68");
      strip(mesh, a, b, -ROAD, ROAD, 0, i % 27 < 13 ? "#383e49" : "#3b414a");
      for (const side of [-1, 1]) {
        const edge = side * ROAD;
        strip(mesh, a, b, Math.min(edge, edge + side * 0.72), Math.max(edge, edge + side * 0.72),
          0.055, i % 6 < 3 ? "#e26954" : "#d9dde0");
        const inside = edge - side * 0.28;
        strip(mesh, a, b, inside - 0.105, inside + 0.105, 0.016, "#d4d7cf");
        const rail = edge + side * 4.3;
        mesh.quad(location(a, rail, 0.20), location(b, rail, 0.20),
          location(b, rail, 0.87), location(a, rail, 0.87), "#737d8a");
        strip(mesh, a, b, rail - 0.08, rail + 0.08, 0.87, "#acbbc7");
        if (i % 4 === 0) {
          const p = location(a, rail, 0);
          mesh.box(p[0], 0, p[2], 0.17, 0.97, 0.17, "#8798a9");
        }
      }
      if (i % 10 < 4) strip(mesh, a, b, -0.07, 0.07, 0.018, "#797e85");
    }
    for (let row = 0; row < 2; row++) {
      const a = at(track, row * 0.56 - 0.56);
      const b = at(track, (row + 1) * 0.56 - 0.56);
      for (let column = 0; column < 22; column++) {
        const x = -ROAD + (column / 22) * ROAD * 2;
        strip(mesh, a, b, x, x + ROAD * 2 / 22, 0.027, (row + column) % 2 ? "#ede9de" : "#202a37");
      }
    }
    for (const z of [-11.8, 11.8]) {
      mesh.box(0, 0, z, 0.76, 6.2, 0.76, "#bfc9d4");
      mesh.box(0, 0, z, 1.48, 0.56, 1.55, "#e6734d");
    }
    mesh.box(0, 5.0, 0, 1.05, 1.25, 24, "#202a3b");
    mesh.box(-0.57, 5.95, 0, 0.12, 0.18, 23.6, "#f08153");
    for (let i = -2; i <= 2; i++) mesh.box(-0.63, 5.25, i * 1.3, 0.12, 0.32, 0.78, "#ff735b");

    for (const baseX of [16, 45, 74]) {
      mesh.box(baseX, 0, -23, 23, 1.4, 13, "#4e5769");
      for (let step = 0; step < 8; step++) {
        mesh.box(baseX, 1.35 + step * 0.52, -18 - step * 0.98, 22, 0.52, 1.15,
          [ "#6e7484", "#596173", "#8e6b62" ][(step + Math.round(baseX / 18)) % 3]);
      }
      for (const x of [baseX - 10.5, baseX + 10.5]) mesh.box(x, 0, -27.8, 0.4, 8.2, 0.4, "#77828d");
      mesh.box(baseX, 8.0, -22.8, 24, 0.35, 13.4, "#74859a");
      mesh.box(baseX, 7.8, -16.0, 24, 0.22, 0.28, "#ffd4af");
    }
    for (const x of [-37, 6, 48, 100, 147]) {
      for (const z of [-14.8, 102]) {
        if (RaceSim.nearest(track, x, z).distanceSquared < 14 ** 2) continue;
        mesh.box(x, 0, z, 0.30, 12, 0.30, "#617182");
        mesh.box(x, 11.6, z, 2.3, 0.55, 0.80, "#ffe7c5");
      }
    }
    let seed = 1327;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 36; i++) {
      const x = -198 + random() * 452;
      const z = i < 21 ? -82 - random() * 63 : 139 + random() * 65;
      const h = 5 + random() * 28;
      const w = 5 + random() * 14;
      mesh.box(x, 0, z, w, h, w * 0.85, i % 2 ? "#4b5973" : "#56647c");
      for (let floor = 1.7; floor < h - 1; floor += 2.8) {
        if (random() > 0.25) {
          mesh.box(x, floor, z + w * 0.425, w * 0.65, 0.43, 0.08, "#b99b7b");
          mesh.box(x, floor, z - w * 0.425, w * 0.65, 0.43, 0.08, "#a98c76");
        }
      }
    }
    for (let i = 0; i < 125; i++) {
      const x = -100 + random() * 264;
      const z = -55 + random() * 191;
      if (RaceSim.nearest(track, x, z).distanceSquared < 17 ** 2 || (x > 0 && x < 89 && z > -31 && z < 0)) continue;
      const height = 2.8 + random() * 4.3;
      mesh.box(x, 0, z, 0.33, height * 0.65, 0.33, "#625746");
      for (let spoke = 0; spoke < 7; spoke++) {
        const a = spoke * Math.PI * 2 / 7;
        const b = (spoke + 1) * Math.PI * 2 / 7;
        const r = height * 0.31;
        mesh.tri([x, height, z], [x + Math.cos(b) * r, height * 0.28, z + Math.sin(b) * r],
          [x + Math.cos(a) * r, height * 0.28, z + Math.sin(a) * r], i % 2 ? "#405850" : "#4d6659");
      }
    }
    return mesh;
  }

  function shell(mesh, rings, color, paint = 0) {
    for (let k = 1; k < rings.length; k++) {
      const a = rings[k - 1];
      const b = rings[k];
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length;
        mesh.quad(a[i], b[i], b[j], a[j], color, paint);
      }
    }
    const front = rings.at(-1);
    const rear = rings[0];
    for (let i = 1; i < rear.length - 1; i++) {
      mesh.tri(rear[0], rear[i], rear[i + 1], color, paint);
      mesh.tri(front[0], front[i + 1], front[i], color, paint);
    }
  }

  function wheel(mesh, x, z, radius) {
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      const b = (i + 1) * Math.PI / 8;
      const p = (theta, r, face) => [x + r * Math.cos(theta), radius + 0.02 + r * Math.sin(theta), z + face];
      mesh.quad(p(a, radius, -0.14), p(b, radius, -0.14), p(b, radius, 0.14), p(a, radius, 0.14), "#151b23");
      const edge = Math.sign(z) * 0.143;
      mesh.quad(p(a, radius, edge), p(a, radius * 0.67, edge), p(b, radius * 0.67, edge),
        p(b, radius, edge), "#28303a");
      mesh.tri([x, radius + 0.02, z + edge], p(a, radius * 0.67, edge),
        p(b, radius * 0.67, edge), i % 3 === 0 ? "#c2c9d4" : "#505e70");
    }
  }

  function carMesh(shape) {
    const mesh = new Mesh();
    const coupe = shape === "coupe";
    const body = coupe
      ? [[-2.18, .72, .61], [-1.67, .96, .87], [-.66, .92, .76], [.56, .91, .72], [1.57, .96, .64], [2.21, .77, .49]]
      : [[-1.94, .75, .63], [-1.48, .94, .83], [-.49, .88, .86], [.72, .88, .78], [1.45, .92, .69], [1.97, .74, .55]];
    shell(mesh, body.map(([x, w, y]) => [[x, .28, -w * .88], [x, y * .83, -w], [x, y, -w * .82],
      [x, y, w * .82], [x, y * .83, w], [x, .28, w * .88]]), "#ffffff", 1);
    const cabin = coupe
      ? [[-1.48, .68, .79], [-.67, .60, 1.27], [.20, .55, 1.26], [.99, .68, .72]]
      : [[-1.63, .64, .82], [-1.33, .60, 1.45], [.26, .57, 1.43], [.91, .66, .77]];
    const rings = cabin.map(([x, w, y]) => [[x, .69, -w], [x, y, -w * .84], [x, y, w * .84], [x, .69, w]]);
    shell(mesh, rings, "#395062");
    mesh.quad(rings[1][1], rings[2][1], rings[2][2], rings[1][2], "#ffffff", 1);
    for (const side of [-1, 1]) {
      const z = side * (coupe ? .88 : .86);
      for (const x of coupe ? [-1.38, 1.37] : [-1.25, 1.24]) wheel(mesh, x, z, coupe ? .39 : .37);
      mesh.box(coupe ? -2.15 : -1.94, .43, side * .53, .12, .135, coupe ? .32 : .35, "#ff493a");
      mesh.box(coupe ? 2.17 : 1.94, .40, side * .53, .14, .125, .34, "#fff3d1");
      mesh.box(.44, .83, side * .76, .28, .105, .19, "#dddddd", 1);
      mesh.box(-.06, .28, side * .79, 1.25, .09, .11, "#252d39");
    }
    mesh.box(coupe ? 2.18 : 1.96, .27, 0, .10, .115, .68, "#182332");
    mesh.box(coupe ? -2.18 : -1.94, .26, 0, .13, .115, 1.26, "#202734");
    if (coupe) {
      mesh.box(-1.88, .81, -.43, .18, .22, .13, "#292f3a");
      mesh.box(-1.88, .81, .43, .18, .22, .13, "#292f3a");
      mesh.box(-1.93, 1.01, 0, .25, .085, 1.6, "#262d39");
    } else {
      mesh.box(-1.43, 1.35, 0, .31, .10, 1.3, "#dddddd", 1);
    }
    return mesh;
  }

  function stageMesh() {
    const mesh = new Mesh();
    mesh.box(0, -.58, 0, 175, .39, 175, "#222e3c");
    disk(mesh, 4.25, -.16, [0, 0], "#769298");
    disk(mesh, 4.15, -.14, [0, 0], "#3c505d");
    disk(mesh, 3.92, -.11, [0, 0], "#566770");
    for (let i = -14; i <= 14; i++) {
      mesh.box(i * 2.5, -.185, 0, .025, .01, 70, "#344653");
      mesh.box(0, -.185, i * 2.5, 70, .01, .025, "#344653");
    }
    return mesh;
  }

  function compile(gl, type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  function program(gl) {
    const vertex = compile(gl, gl.VERTEX_SHADER, [
      "attribute vec3 aPosition; attribute vec3 aNormal; attribute vec3 aColor; attribute float aPaint;",
      "uniform mat4 uView; uniform mat4 uProjection; uniform vec4 uPose; uniform vec3 uPaint; uniform float uScale;",
      "varying vec3 vColor; varying float vDepth;",
      "void main(){",
      "float c=cos(uPose.w), s=sin(uPose.w);",
      "vec3 p=vec3(aPosition.x*c-aPosition.z*s,aPosition.y,aPosition.x*s+aPosition.z*c)*uScale+uPose.xyz;",
      "vec3 n=vec3(aNormal.x*c-aNormal.z*s,aNormal.y,aNormal.x*s+aNormal.z*c);",
      "float light=0.77+0.33*abs(dot(n,normalize(vec3(-0.48,0.8,-0.32))))+0.09*n.y;",
      "vColor=mix(aColor,aColor*uPaint,aPaint)*light;",
      "vec4 view=uView*vec4(p,1.0); vDepth=-view.z; gl_Position=uProjection*view;",
      "}"
    ].join("\n"));
    const fragment = compile(gl, gl.FRAGMENT_SHADER, [
      "precision mediump float; varying vec3 vColor; varying float vDepth; uniform vec3 uFog; uniform float uAlpha;",
      "void main(){float fog=smoothstep(56.0,230.0,vDepth); gl_FragColor=vec4(mix(vColor,uFog,fog),uAlpha);}"
    ].join("\n"));
    const result = gl.createProgram();
    gl.attachShader(result, vertex);
    gl.attachShader(result, fragment);
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(result));
    return result;
  }

  class View {
    constructor(canvas, track) {
      this.canvas = canvas;
      const gl = canvas.getContext("webgl", { antialias: true, alpha: true, powerPreference: "high-performance" });
      if (!gl) throw Error("WebGL is unavailable. Enable hardware acceleration and reopen the game.");
      this.gl = gl;
      this.program = program(gl);
      gl.useProgram(this.program);
      this.uniform = Object.fromEntries(["View", "Projection", "Pose", "Paint", "Scale", "Fog", "Alpha"]
        .map((name) => [name, gl.getUniformLocation(this.program, "u" + name)]));
      this.attributes = ["Position", "Normal", "Color", "Paint"]
        .map((name) => gl.getAttribLocation(this.program, "a" + name));
      this.attributes.forEach((attr) => gl.enableVertexAttribArray(attr));
      this.track = this.upload(courseMesh(track));
      this.stage = this.upload(stageMesh());
      this.cars = RaceSim.cars.map((car) => this.upload(carMesh(car.shape)));
      const shadow = new Mesh();
      for (let i = 0; i < 24; i++) {
        const pos = (j) => [2.18 * Math.cos(j * Math.PI / 12), 0, 1.10 * Math.sin(j * Math.PI / 12)];
        shadow.tri([0, 0, 0], pos(i + 1), pos(i), "#18212e");
      }
      this.shadow = this.upload(shadow);
      const puff = new Mesh();
      puff.box(0, 0, 0, .58, .47, .58, "#b1bec9");
      this.puff = this.upload(puff);
      this.smoke = [];
      this.emitterTime = 0;
      this.camera = null;
      this.scale = 1;
      this.geo = null;
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
    }

    upload(mesh) {
      const buffer = this.gl.createBuffer();
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(mesh.vertices), this.gl.STATIC_DRAW);
      return { buffer, count: mesh.vertices.length / 10 };
    }

    draw(mesh, x = 0, y = 0, z = 0, heading = 0, paint = [1, 1, 1], opacity = 1, scale = 1) {
      const { gl, uniform } = this;
      if (this.geo !== mesh) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
        this.attributes.forEach((attr, i) => gl.vertexAttribPointer(attr, i === 3 ? 1 : 3,
          gl.FLOAT, false, 40, i * 12));
        this.geo = mesh;
      }
      gl.uniform4f(uniform.Pose, x, y, z, heading);
      gl.uniform3fv(uniform.Paint, paint);
      gl.uniform1f(uniform.Alpha, opacity);
      gl.uniform1f(uniform.Scale, scale);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }

    cameraView(eye, target, fov, studio = false) {
      const { gl, uniform } = this;
      const ratio = Math.min(devicePixelRatio || 1, 1.75) * this.scale;
      const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
      const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const z = unit(sub(eye, target));
      const x = unit(cross([0, 1, 0], z));
      const y = cross(z, x);
      const view = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
        -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
      const near = 0.20;
      const far = 380;
      const f = 1 / Math.tan(fov / 2);
      const projection = [f / (width / height), 0, 0, 0, 0, f, 0, 0, 0, 0,
        (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
      if (studio) projection[8] = -0.36;
      gl.uniformMatrix4fv(uniform.View, false, view);
      gl.uniformMatrix4fv(uniform.Projection, false, projection);
      gl.uniform3fv(uniform.Fog, studio ? [0.16, 0.21, 0.28] : [0.37, 0.38, 0.46]);
    }

    garage(carIndex, colorIndex, turn) {
      this.camera = null;
      this.smoke.length = 0;
      this.cameraView([-7.3, 3.35, -5.7], [0, .38, 0], .74, true);
      this.draw(this.stage);
      this.draw(this.shadow, 0, -.094, 0, turn, [1, 1, 1], .7);
      this.draw(this.cars[carIndex], 0, -.10, 0, turn, palette(RaceSim.paints[colorIndex][1]));
    }

    race(snapshot, focus, dt, smokeLevel, ghost) {
      if (!focus) return;
      const moving = focus.speed > 2;
      const velocity = moving ? Math.atan2(focus.vz, focus.vx) : focus.heading;
      const follow = focus.heading + angle(velocity - focus.heading) * 0.40;
      if (!this.camera || this.camera.reset !== focus.resetCount ||
        Math.hypot(this.camera.x - focus.x, this.camera.z - focus.z) > 20) {
        this.camera = { x: focus.x, z: focus.z, heading: follow, reset: focus.resetCount };
        this.smoke.length = 0;
      }
      const camera = this.camera;
      camera.x = mix(camera.x, focus.x, 1 - Math.exp(-13 * dt));
      camera.z = mix(camera.z, focus.z, 1 - Math.exp(-13 * dt));
      camera.heading += angle(follow - camera.heading) * (1 - Math.exp(-5.4 * dt));
      const cx = Math.cos(camera.heading);
      const cz = Math.sin(camera.heading);
      const gap = 7.8 + focus.speed * 0.038;
      this.cameraView([camera.x - cx * gap, 4.5 + focus.speed * 0.016, camera.z - cz * gap],
        [camera.x + cx * 8.6, 0.95, camera.z + cz * 8.6], .95 + focus.speed * .003);
      this.draw(this.track);
      for (const d of snapshot.drivers) {
        if (d.retired) continue;
        this.draw(this.shadow, d.x, .032, d.z, d.heading, [1, 1, 1], .61);
        this.draw(this.cars[d.car], d.x, .015, d.z, d.heading, palette(RaceSim.paints[d.paint][1]));
      }
      this.gl.depthMask(false);
      if (ghost) this.draw(this.cars[ghost.car], ghost.x, .055, ghost.z, ghost.heading, [.57, .89, 1], .34);
      this.emitterTime += dt;
      if (smokeLevel && this.emitterTime >= .095) {
        this.emitterTime = 0;
        for (const d of snapshot.drivers) {
          if (d.retired || Math.abs(d.slip) < .22 || d.speed < 9 || this.smoke.length > 35 * smokeLevel) continue;
          this.smoke.push({ x: d.x - Math.cos(d.heading) * 1.4, z: d.z - Math.sin(d.heading) * 1.4,
            vx: d.vx * .11, vz: d.vz * .11, a: 0, heading: d.heading });
        }
      }
      this.smoke = this.smoke.filter((p) => {
        p.a += dt;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        if (p.a > .72 || !smokeLevel) return false;
        this.draw(this.puff, p.x, .12 + p.a * .86, p.z, p.heading + p.a, [1, 1, 1],
          (.22 + .07 * smokeLevel) * (1 - p.a / .72), 1 + p.a * 2.5);
        return true;
      });
      this.gl.depthMask(true);
    }
  }

  globalThis.RaceView = View;
})();

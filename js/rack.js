(function (global) {
  const REST_YAW = -0.69;
  const STEP = 1 / 120;
  const COLS = 9;
  const ROWS = 13;

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || "shader");
    }
    return sh;
  }

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || "program");
    }
    return p;
  }

  const VS = `#version 300 es
    in vec2 a_pos;
    in vec2 a_uv;
    in float a_shade;
    uniform vec2 u_view;
    out vec2 v_uv;
    out float v_shade;
    void main() {
      vec2 clip = vec2((a_pos.x / u_view.x) * 2.0 - 1.0, 1.0 - (a_pos.y / u_view.y) * 2.0);
      gl_Position = vec4(clip, 0.0, 1.0);
      v_uv = a_uv;
      v_shade = a_shade;
    }
  `;

  const FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    in float v_shade;
    uniform sampler2D u_tex;
    uniform float u_back;
    uniform float u_alpha;
    uniform vec3 u_cloth;
    out vec4 outColor;
    void main() {
      vec4 tex = texture(u_tex, v_uv);
      if (tex.a < 0.04) discard;
      vec3 color = mix(tex.rgb, u_cloth, u_back);
      float window = 0.78 + 0.28 * (1.0 - v_uv.x) + 0.08 * (1.0 - v_uv.y);
      color *= window * v_shade;
      outColor = vec4(color, tex.a * u_alpha);
    }
  `;

  const SHADOW_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    in float v_shade;
    uniform sampler2D u_tex;
    uniform float u_alpha;
    out vec4 outColor;
    void main() {
      float a = texture(u_tex, v_uv).a;
      if (a < 0.04) discard;
      outColor = vec4(0.02, 0.015, 0.01, a * u_alpha * v_shade);
    }
  `;

  class RackEngine {
    constructor(canvas, inspectCanvas) {
      this.canvas = canvas;
      this.inspectCanvas = inspectCanvas;
      this.gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: false,
        antialias: true,
        preserveDrawingBuffer: true
      });
      this.igl = inspectCanvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: false,
        antialias: true,
        preserveDrawingBuffer: true
      });
      this.ready = false;
      this.running = false;
      this.geom = null;
      this.garments = [];
      this.order = [];
      this.media = null;
      this.mode = "idle";
      this.inspectIndex = -1;
      this.inspectYaw = 0;
      this.inspectPull = 0;
      this.slideIndex = -1;
      this.targetHook = -1;
      this.acc = 0;
      this.last = 0;
      this.raf = 0;
      this.pointer = null;
      this.onCaption = null;
      this.onReturn = null;
      this.onMode = null;
      this.marker = document.getElementById("hook-marker");
    }

    async mount(geom, garments, mediaFn) {
      this.geom = geom;
      this.mediaFn = mediaFn;
      this.garments = garments.map((item, index) => this.makeGarment(item, geom.slots[index], index));
      this.garments.forEach((g) => this.solveCloth(g, this.hookPoint(g.hook)));
      this.order = this.garments.map((_, i) => i);
      if (!this.gl || !this.igl) {
        this.fallback2d = true;
        this.ready = true;
        return;
      }
      this.prog = program(this.gl, VS, FS);
      this.shadowProg = program(this.gl, VS, SHADOW_FS);
      this.iprog = program(this.igl, VS, FS);
      await Promise.all(this.garments.map((g) => this.loadTexture(g)));
      this.ready = true;
    }

    makeGarment(item, slot, index) {
      const nodes = [];
      for (let r = 0; r < ROWS; r += 1) {
        for (let c = 0; c < COLS; c += 1) {
          const u = c / (COLS - 1);
          const v = r / (ROWS - 1);
          nodes.push({
            u,
            v,
            x: 0,
            y: 0,
            px: 0,
            py: 0,
            pin: r === 0 && c === Math.floor(COLS / 2)
          });
        }
      }
      return {
        item,
        slot,
        index,
        hook: index,
        x: slot.x,
        vx: 0,
        yaw: REST_YAW,
        lift: 0,
        nodes,
        tex: null,
        itex: null,
        cloth: [0.12, 0.11, 0.1],
        image: null
      };
    }

    loadTexture(g) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          g.image = img;
          g.tex = this.makeTex(this.gl, img);
          g.itex = this.makeTex(this.igl, img);
          resolve();
        };
        img.onerror = reject;
        img.src = g.item.image;
      });
    }

    makeTex(gl, img) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      return tex;
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.last = performance.now();
      const tick = (now) => {
        if (!this.running) return;
        const dt = Math.min(0.05, (now - this.last) / 1000);
        this.last = now;
        this.acc += dt;
        while (this.acc >= STEP) {
          this.step(STEP);
          this.acc -= STEP;
        }
        this.draw();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }

    stop() {
      this.running = false;
      cancelAnimationFrame(this.raf);
    }

    destroy() {
      this.stop();
      this.ready = false;
    }

    plateToScreen(x, y) {
      const m = this.mediaFn();
      return { x: m.left + (x / this.geom.width) * m.width, y: m.top + (y / this.geom.height) * m.height };
    }

    screenToPlate(x, y) {
      const m = this.mediaFn();
      return {
        x: ((x - m.left) / m.width) * this.geom.width,
        y: ((y - m.top) / m.height) * this.geom.height
      };
    }

    hookPoint(hook) {
      const slot = this.geom.slots[hook];
      return { x: slot.x, y: slot.hookY, h: slot.garmentHeight };
    }

    garmentByHook(hook) {
      return this.garments.find((g) => g.hook === hook);
    }

    step() {
      const slots = this.geom.slots;
      this.garments.forEach((g) => {
        const home = this.hookPoint(g.hook);
        let target = home.x;
        if (this.mode === "slide" && g.index === this.slideIndex && this.pointer) {
          target = this.pointer.plateX;
        }
        if (this.mode === "slide" && g.index !== this.slideIndex) {
          const dragged = this.garments[this.slideIndex];
          const gap = 18;
          if (Math.abs(g.x - dragged.x) < gap) {
            target += (g.x < dragged.x ? -1 : 1) * (gap - Math.abs(g.x - dragged.x)) * 1.35;
          }
        }
        if (this.mode === "seat" && this.openingHook >= 0) {
          const hookX = this.hookPoint(this.openingHook).x;
          if (g.hook !== this.openingHook && Math.abs(g.x - hookX) < 28) {
            target += (g.x < hookX ? -1 : 1) * 16;
          }
        }
        const spring = this.mode === "slide" && g.index === this.slideIndex ? 0.28 : 0.16;
        g.vx += (target - g.x) * spring;
        g.vx *= 0.72;
        g.x += g.vx;
        const liftTarget = this.mode === "slide" && g.index === this.slideIndex ? 18 : this.mode === "seat" && g.index === this.slideIndex ? 10 : 0;
        g.lift += (liftTarget - g.lift) * 0.22;
        this.solveCloth(g, home);
      });
      for (let i = 0; i < this.garments.length; i += 1) {
        for (let j = i + 1; j < this.garments.length; j += 1) {
          const a = this.garments[i];
          const b = this.garments[j];
          const dx = b.x - a.x;
          const min = 16;
          if (Math.abs(dx) < min) {
            const push = (min - Math.abs(dx)) * 0.18 * (dx < 0 ? -1 : 1);
            a.x -= push;
            b.x += push;
          }
        }
      }
      if (this.mode === "inspect") {
        this.inspectPull += (1 - this.inspectPull) * 0.18;
      } else {
        this.inspectPull += (0 - this.inspectPull) * 0.2;
      }
    }

    solveCloth(g, home) {
      const h = home.h;
      const w = h * 0.72;
      const speed = g.vx;
      g.nodes.forEach((n) => {
        const restX = (n.u - 0.5) * w;
        const restY = n.v * h;
        const sleeve = Math.exp(-Math.pow((n.u - 0.5) / 0.28, 2) * 0.15) * Math.max(0, Math.abs(n.u - 0.5) - 0.22);
        const lag = sleeve * speed * 1.8;
        const stretch = n.v * speed * 0.12;
        const tx = restX + lag + stretch;
        const ty = restY + Math.abs(speed) * n.v * 0.04;
        if (n.pin) {
          n.x = 0;
          n.y = 0;
          n.px = 0;
          n.py = 0;
          return;
        }
        const vx = (n.x - n.px) * 0.86;
        const vy = (n.y - n.py) * 0.86;
        n.px = n.x;
        n.py = n.y;
        n.x += vx + (tx - n.x) * 0.28;
        n.y += vy + (ty - n.y) * 0.28 + 0.04;
      });
    }

    meshFor(g, inspect) {
      const home = this.hookPoint(g.hook);
      const viewW = this.inspectCanvas.clientWidth || this.canvas.clientWidth || window.innerWidth;
      const viewH = this.inspectCanvas.clientHeight || this.canvas.clientHeight || window.innerHeight;
      const isNarrow = viewW < 760 || viewW < viewH;
      const origin = inspect
        ? (isNarrow ? this.screenToPlate(viewW * 0.5, viewH * 0.15) : { x: this.geom.width * 0.5, y: this.geom.height * 0.18 })
        : { x: g.x, y: home.y - g.lift };
      const yaw = inspect ? this.inspectYaw : REST_YAW;
      const scale = inspect ? (isNarrow ? 0.94 : 1.18) : 1;
      const cy = inspect ? Math.cos(yaw) : 0.52;
      const sy = Math.sin(yaw);
      const positions = [];
      const idx = (r, c) => r * COLS + c;
      for (let r = 0; r < ROWS; r += 1) {
        for (let c = 0; c < COLS; c += 1) {
          const n = g.nodes[idx(r, c)];
          const lx = n.x * scale;
          const ly = n.y * scale;
          const x = origin.x + lx * cy;
          const y = origin.y + ly + lx * sy * 0.18;
          const shade = inspect ? 1.05 : 0.92 + (1 - g.hook / 7) * 0.1;
          positions.push({ x, y, u: n.u, v: n.v, shade, z: lx * sy });
        }
      }
      return positions;
    }

    hitGarment(clientX, clientY) {
      const p = this.screenToPlate(clientX, clientY);
      let best = -1;
      let bestScore = 1e9;
      this.order.forEach((index) => {
        const g = this.garments[index];
        const home = this.hookPoint(g.hook);
        const w = home.h * 0.38;
        const dx = Math.abs(p.x - g.x);
        const dy = p.y - home.y;
        if (dx < w && dy > -18 && dy < home.h + 8) {
          const score = dx + g.hook * 0.2;
          if (score < bestScore) {
            bestScore = score;
            best = index;
          }
        }
      });
      return best;
    }

    nearestHook(plateX) {
      let best = 0;
      let dist = 1e9;
      this.geom.slots.forEach((slot, i) => {
        const d = Math.abs(slot.x - plateX);
        if (d < dist) {
          dist = d;
          best = i;
        }
      });
      return best;
    }

    bind() {
      const el = this.canvas;
      el.addEventListener("pointerdown", (event) => this.onDown(event));
      el.addEventListener("pointermove", (event) => this.onMove(event));
      el.addEventListener("pointerup", (event) => this.onUp(event));
      el.addEventListener("pointercancel", (event) => this.onUp(event));
      this.inspectCanvas.addEventListener("pointerdown", (event) => this.onDown(event));
      this.inspectCanvas.addEventListener("pointermove", (event) => this.onMove(event));
      this.inspectCanvas.addEventListener("pointerup", (event) => this.onUp(event));
    }

    onDown(event) {
      if (!this.ready) return;
      const index = this.mode === "inspect" ? this.inspectIndex : this.hitGarment(event.clientX, event.clientY);
      this.pointer = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        plateX: this.screenToPlate(event.clientX, event.clientY).x,
        plateY: this.screenToPlate(event.clientX, event.clientY).y,
        index,
        decided: this.mode === "inspect" ? "inspect" : null,
        touch: event.pointerType !== "mouse",
        moved: 0
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch (err) {
        /* ignore */
      }
    }

    onMove(event) {
      if (!this.pointer || event.pointerId !== this.pointer.id) return;
      const dx = event.clientX - this.pointer.x;
      const dy = event.clientY - this.pointer.y;
      this.pointer.moved = Math.hypot(dx, dy);
      this.pointer.plateX = this.screenToPlate(event.clientX, event.clientY).x;
      this.pointer.plateY = this.screenToPlate(event.clientX, event.clientY).y;
      if (this.mode === "inspect") {
        this.inspectYaw = clamp(dx / 180, -0.64, 0.64);
        if (dy < -28) this.pointer.returning = true;
        return;
      }
      if (this.pointer.index < 0) return;
      if (!this.pointer.decided) {
        if (Math.abs(dx) >= 15 && Math.abs(dx) > Math.abs(dy) * 1.2) this.pointer.decided = "slide";
        else if (dy >= 16 || -dy >= 16) this.pointer.decided = "pull";
      }
      if (this.pointer.decided === "slide") {
        this.mode = "slide";
        this.slideIndex = this.pointer.index;
        this.targetHook = this.nearestHook(this.pointer.plateX);
        this.showMarker(this.targetHook);
        this.emitMode();
      }
    }

    onUp(event) {
      if (!this.pointer || event.pointerId !== this.pointer.id) return;
      const tapLimit = this.pointer.touch ? 12 : 7;
      const dx = event.clientX - this.pointer.x;
      const dy = event.clientY - this.pointer.y;
      if (this.mode === "inspect") {
        if (this.pointer.returning || dy < -36) this.returnInspect(this.nearestHook(this.pointer.plateX));
        else this.inspectYaw = 0;
        this.pointer = null;
        return;
      }
      if (this.pointer.index >= 0 && this.pointer.moved < tapLimit) {
        this.beginInspect(this.pointer.index);
      } else if (this.pointer.decided === "pull" || dy >= 18) {
        this.beginInspect(this.pointer.index);
      } else if (this.pointer.decided === "slide") {
        this.seatSlide(this.targetHook);
      }
      this.hideMarker();
      this.pointer = null;
    }

    beginInspect(index) {
      if (index < 0) return;
      this.mode = "inspect";
      this.inspectIndex = index;
      this.inspectYaw = 0;
      this.slideIndex = -1;
      document.body.dataset.inspect = "garment";
      document.body.dataset.rackMode = "inspect";
      document.body.dataset.product = this.garments[index].item.slug;
      this.inspectCanvas.hidden = false;
      if (this.onCaption) this.onCaption(this.garments[index].item);
      this.emitMode();
    }

    returnInspect(hook) {
      const g = this.garments[this.inspectIndex];
      if (g && hook >= 0 && hook !== g.hook) this.swapHooks(g.hook, hook);
      this.mode = "idle";
      this.inspectIndex = -1;
      this.inspectYaw = 0;
      document.body.dataset.inspect = "";
      document.body.dataset.rackMode = "idle";
      this.inspectCanvas.hidden = true;
      this.emitMode();
      if (this.onReturn) this.onReturn();
    }

    seatSlide(hook) {
      const g = this.garments[this.slideIndex];
      this.mode = "seat";
      this.openingHook = hook;
      this.emitMode();
      setTimeout(() => {
        if (g && hook !== g.hook) this.moveToHook(g, hook);
        this.mode = "idle";
        this.slideIndex = -1;
        this.openingHook = -1;
        document.body.dataset.rackMode = "idle";
        this.emitMode();
      }, 280);
    }

    moveToHook(garment, hook) {
      const other = this.garmentByHook(hook);
      if (other) other.hook = garment.hook;
      garment.hook = hook;
      this.order = this.garments.slice().sort((a, b) => b.hook - a.hook).map((g) => g.index);
    }

    swapHooks(a, b) {
      const ga = this.garmentByHook(a);
      const gb = this.garmentByHook(b);
      if (ga) ga.hook = b;
      if (gb) gb.hook = a;
    }

    showMarker(hook) {
      const slot = this.geom.slots[hook];
      const p = this.plateToScreen(slot.x, slot.hookY);
      this.marker.hidden = false;
      this.marker.style.left = p.x + "px";
      this.marker.style.top = p.y + "px";
    }

    hideMarker() {
      this.marker.hidden = true;
    }

    emitMode() {
      document.body.dataset.rackMode = this.mode;
      document.body.dataset.garmentCount = String(this.garments.length);
      if (this.onMode) this.onMode(this.mode);
    }

    resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      [this.canvas, this.inspectCanvas].forEach((c) => {
        c.width = Math.floor(c.clientWidth * dpr);
        c.height = Math.floor(c.clientHeight * dpr);
      });
      if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      if (this.igl) this.igl.viewport(0, 0, this.inspectCanvas.width, this.inspectCanvas.height);
    }

    draw() {
      if (!this.ready) return;
      this.resize();
      if (this.fallback2d) {
        this.drawFallback();
        return;
      }
      const gl = this.gl;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const view = [this.canvas.clientWidth, this.canvas.clientHeight];
      const sorted = this.garments.slice().sort((a, b) => b.hook - a.hook);
      sorted.forEach((g) => {
        if (this.mode === "inspect" && g.index === this.inspectIndex) return;
        this.drawShadow(gl, g, view);
        this.drawGarment(gl, this.prog, g, view, false, this.mode === "inspect" ? 0.72 : 1);
      });
      const igl = this.igl;
      igl.clearColor(0, 0, 0, 0);
      igl.clear(igl.COLOR_BUFFER_BIT);
      if (this.mode === "inspect" && this.inspectIndex >= 0) {
        igl.enable(igl.BLEND);
        igl.blendFunc(igl.SRC_ALPHA, igl.ONE_MINUS_SRC_ALPHA);
        this.drawGarment(igl, this.iprog, this.garments[this.inspectIndex], [this.inspectCanvas.clientWidth, this.inspectCanvas.clientHeight], true, 1);
      }
    }

    drawShadow(gl, g, view) {
      const mesh = this.meshFor(g, false);
      this.uploadAndDraw(gl, this.shadowProg, mesh, view, g.tex, { alpha: 0.28, back: 0, cloth: g.cloth, ox: 7, oy: 10 });
    }

    drawGarment(gl, prog, g, view, inspect, alpha) {
      const mesh = this.meshFor(g, inspect);
      const back = inspect && Math.abs(this.inspectYaw) > 0.52 ? 1 : 0;
      this.uploadAndDraw(gl, prog, mesh, view, inspect ? g.itex : g.tex, {
        alpha,
        back,
        cloth: g.cloth,
        ox: 0,
        oy: 0
      });
    }

    uploadAndDraw(gl, prog, mesh, view, tex, opt) {
      const verts = [];
      const pushTri = (a, b, c) => {
        [a, b, c].forEach((p) => {
          const s = this.plateToScreen(p.x + opt.ox, p.y + opt.oy);
          verts.push(s.x, s.y, p.u, p.v, p.shade);
        });
      };
      for (let r = 0; r < ROWS - 1; r += 1) {
        for (let c = 0; c < COLS - 1; c += 1) {
          const i = r * COLS + c;
          pushTri(mesh[i], mesh[i + 1], mesh[i + COLS]);
          pushTri(mesh[i + 1], mesh[i + COLS + 1], mesh[i + COLS]);
        }
      }
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW);
      gl.useProgram(prog);
      const stride = 20;
      const locPos = gl.getAttribLocation(prog, "a_pos");
      const locUv = gl.getAttribLocation(prog, "a_uv");
      const locShade = gl.getAttribLocation(prog, "a_shade");
      gl.enableVertexAttribArray(locPos);
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(locUv);
      gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(locShade);
      gl.vertexAttribPointer(locShade, 1, gl.FLOAT, false, stride, 16);
      gl.uniform2f(gl.getUniformLocation(prog, "u_view"), view[0], view[1]);
      const alphaLoc = gl.getUniformLocation(prog, "u_alpha");
      if (alphaLoc) gl.uniform1f(alphaLoc, opt.alpha);
      const backLoc = gl.getUniformLocation(prog, "u_back");
      if (backLoc) gl.uniform1f(backLoc, opt.back);
      const clothLoc = gl.getUniformLocation(prog, "u_cloth");
      if (clothLoc) gl.uniform3fv(clothLoc, opt.cloth);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(prog, "u_tex"), 0);
      gl.drawArrays(gl.TRIANGLES, 0, verts.length / 5);
      gl.deleteBuffer(buf);
    }

    drawFallback() {
      const ctx = this.canvas.getContext("2d");
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  global.RackEngine = RackEngine;
})(window);

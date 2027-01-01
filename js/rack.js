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

  function smooth(t) {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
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

  const INSPECT_FS = `#version 300 es
    precision highp float;
    in vec2 v_uv;
    in float v_shade;
    uniform sampler2D u_tex;
    uniform float u_back;
    uniform float u_alpha;
    uniform vec3 u_cloth;
    uniform vec2 u_tilt;
    uniform float u_time;
    out vec4 outColor;
    void main() {
      vec4 tex = texture(u_tex, v_uv);
      if (tex.a < 0.04) discard;
      vec3 color = mix(tex.rgb, u_cloth, u_back);

      // Warm overhead pendant key light matching the Pro Shop tungsten lamp
      vec2 keyPos = vec2(0.50 + u_tilt.x * 0.22, 0.08 + u_tilt.y * 0.10);
      float distKey = length((v_uv - keyPos) * vec2(0.85, 1.18));
      float keyLight = 0.82 + 0.34 * exp(-distKey * distKey * 1.9);

      // Subtle cylindrical torso/sleeve volume & vertical cloth-drape normal shading
      float cx = (v_uv.x - 0.5) * 2.0;
      float drapeWave = sin(v_uv.x * 19.0 + u_tilt.x * 2.8 + u_time * 0.9) * 0.028 * smoothstep(0.18, 0.85, v_uv.y);
      float cylNormal = sqrt(max(0.08, 1.0 - cx * cx * 0.52));
      float lightDirX = clamp(cx * (0.18 + u_tilt.x * 0.55), -0.35, 0.35);

      // Grazing warm rim highlight along shoulders and outer edges
      float edgeDist = abs(cx);
      float rim = pow(clamp((edgeDist - 0.48) / 0.52, 0.0, 1.0), 2.1) * (1.0 - v_uv.y * 0.45) * 0.22;

      // Subtle anisotropic cotton/fleece specular sheen that glides with tilt
      float specPos = 0.46 + u_tilt.x * 0.36;
      float spec = exp(-pow((v_uv.x - specPos) * 3.8, 2.0)) * exp(-pow((v_uv.y - 0.30) * 2.9, 2.0)) * 0.11;

      // Soft bottom hem ambient occlusion so garment reads grounded in 3D space
      float hemAO = 1.0 - smoothstep(0.76, 1.0, v_uv.y) * 0.14;

      vec3 warmKey = vec3(1.04, 0.98, 0.90);
      vec3 rimTint = vec3(1.08, 0.94, 0.74);
      vec3 lit = color * warmKey * (keyLight * (0.86 + 0.18 * cylNormal + drapeWave - lightDirX * 0.18)) * hemAO * v_shade;
      lit += rimTint * rim * (0.35 + dot(color, vec3(0.33))) + vec3(1.0, 0.96, 0.90) * spec;

      outColor = vec4(clamp(lit, 0.0, 1.0), tex.a * u_alpha);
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
      this.hoverYaw = 0;
      this.hoverTiltX = 0;
      this.hoverTiltY = 0;
      this.targetHoverYaw = 0;
      this.targetHoverTiltX = 0;
      this.targetHoverTiltY = 0;
      this.slideIndex = -1;
      this.targetHook = -1;
      this.acc = 0;
      this.last = 0;
      this.raf = 0;
      this.pointer = null;
      this.time = 0;
      this.hovered = -1;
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
        await Promise.all(this.garments.map((g) => this.loadImageOnly(g)));
        this.ready = true;
        return;
      }
      this.prog = program(this.gl, VS, FS);
      this.shadowProg = program(this.gl, VS, SHADOW_FS);
      this.iprog = program(this.igl, VS, INSPECT_FS);
      this.ishadowProg = program(this.igl, VS, SHADOW_FS);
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
        phase: index * 1.73,
        swing: 0,
        swingVel: 0,
        hover: 0,
        sep: 0,
        prevX: slot.x,
        nodes,
        tex: null,
        itex: null,
        cloth: [0.12, 0.11, 0.1],
        image: null
      };
    }

    loadImageOnly(g) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          g.image = img;
          const c = document.createElement("canvas");
          c.width = 152;
          c.height = 200;
          const actx = c.getContext("2d", { willReadFrequently: true });
          actx.drawImage(img, 0, 0, c.width, c.height);
          g.alphaData = actx.getImageData(0, 0, c.width, c.height).data;
          g.alphaW = c.width;
          g.alphaH = c.height;
          resolve();
        };
        img.onerror = () => resolve();
        img.src = g.item.image;
      });
    }

    loadTexture(g) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          g.image = img;
          const c = document.createElement("canvas");
          c.width = 152;
          c.height = 200;
          const actx = c.getContext("2d", { willReadFrequently: true });
          actx.drawImage(img, 0, 0, c.width, c.height);
          g.alphaData = actx.getImageData(0, 0, c.width, c.height).data;
          g.alphaW = c.width;
          g.alphaH = c.height;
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

    railYAt(x) {
      const slots = this.geom.slots;
      if (x <= slots[0].x) return slots[0].hookY;
      for (let i = 0; i < slots.length - 1; i += 1) {
        if (x <= slots[i + 1].x) {
          const t = (x - slots[i].x) / (slots[i + 1].x - slots[i].x);
          return lerp(slots[i].hookY, slots[i + 1].hookY, t);
        }
      }
      return slots[slots.length - 1].hookY;
    }

    step(dt) {
      const slots = this.geom.slots;
      const n = slots.length;
      const h = dt || STEP;
      this.time += h;
      const sliding = this.mode === "slide" ? this.slideIndex : -1;
      const inspecting = this.mode === "inspect" ? this.inspectIndex : -1;
      this.garments.forEach((g) => {
        const home = this.hookPoint(g.hook);
        const target = home.x;
        if (sliding === g.index && this.pointer) {
          const next = clamp(this.pointer.plateX, slots[0].x - 6, slots[n - 1].x + 6);
          g.vx = g.vx * 0.6 + ((next - g.x) / h) * 0.4;
          g.x = next;
        } else {
          // Slot spring (Benny: stiffness 65, damping 15.5 per second).
          g.vx += ((target - g.x) * 65 - g.vx * 15.5) * h;
          g.x += g.vx * h;
          if (Math.abs(target - g.x) < 0.01 && Math.abs(g.vx) < 0.05) {
            g.x = target;
            g.vx = 0;
          }
        }
        // Neighbours part to open the insertion point while a garment is carried.
        let neighbor = 0;
        if (sliding >= 0 && sliding !== g.index) {
          const dragged = this.garments[sliding];
          const delta = home.x - dragged.x;
          const reach = 64;
          if (Math.abs(delta) < reach) {
            neighbor = (delta < 0 ? -1 : 1) * (1 - Math.abs(delta) / reach) * 22;
          }
        }
        if (this.mode === "seat" && this.openingHook >= 0 && g.hook !== this.openingHook) {
          const hookX = this.hookPoint(this.openingHook).x;
          if (Math.abs(g.x - hookX) < 40) neighbor += (g.x < hookX ? -1 : 1) * 10;
        }
        g.sep += (neighbor - g.sep) * Math.min(1, h * 7);

        const hover = this.hovered === g.index && inspecting < 0 && sliding < 0 ? 1 : 0;
        g.hover += (hover - g.hover) * Math.min(1, h * 9);
        let yawTarget = sliding === g.index ? -0.30 : REST_YAW;
        if (inspecting !== g.index) yawTarget = lerp(yawTarget, -0.32, g.hover);
        g.yaw += (yawTarget - g.yaw) * Math.min(1, h * 8);

        const liftTarget = sliding === g.index ? 1 : this.mode === "seat" && g.index === this.slideIndex ? 0.55 : 0;
        g.lift += (liftTarget - g.lift) * Math.min(1, h * 12);

        // Pendulum swing driven by movement along the rail.
        const dxStep = g.x + g.sep - g.prevX;
        g.prevX = g.x + g.sep;
        g.swingVel += clamp(-dxStep * 0.09, -0.6, 0.6);
        g.swingVel += (-g.swing * 32 - g.swingVel * 5.2) * h;
        g.swing = clamp(g.swing + g.swingVel * h, -0.10, 0.10);

        this.solveCloth(g);
      });
      if (inspecting >= 0) {
        this.inspectPull += (1 - this.inspectPull) * 0.18;
      } else {
        this.inspectPull += (0 - this.inspectPull) * 0.2;
      }
    }

    solveCloth(g) {
      // Benny cloth: the hook and wooden shoulders stay rigid, only the fabric
      // below sways, with a slow ambient drift plus the pendulum swing.
      g.nodes.forEach((n) => {
        const f = smooth((n.v - 0.17) / 0.83);
        const sleeve = n.u < 0.18 || n.u > 0.82 ? 1.15 : 1;
        const ambient = Math.sin(this.time * 1.25 + g.phase - n.v * 1.8) * 0.0045
          + Math.sin(this.time * 0.73 + g.phase * 1.3 + n.u * 3) * 0.0025;
        const ox = f * f * (g.swing * sleeve + ambient);
        n.x = n.u - 0.5 + ox;
        n.y = n.v - Math.abs(ox) * 0.025 * f;
      });
    }

    inspectSilhouette(g) {
      if (g.inspectShape) return g.inspectShape;
      const raw = [];
      if (g.alphaData) {
        const W = g.alphaW;
        const H = g.alphaH;
        for (let y0 = 0; y0 < H; y0 += 4) {
          let l = W, r = -1, t = H, b = -1;
          for (let y = y0; y < Math.min(H, y0 + 4); y += 1) {
            for (let x = 0; x < W; x += 1) {
              if (g.alphaData[(y * W + x) * 4 + 3] > 0) {
                l = Math.min(l, x);
                r = Math.max(r, x);
                t = Math.min(t, y);
                b = Math.max(b, y);
              }
            }
          }
          if (r >= 0) {
            raw.push({
              l: Math.max(0, (l - 1) / W),
              r: Math.min(1, (r + 2) / W),
              t: Math.max(0, (t - 1) / H),
              b: Math.min(1, (b + 2) / H)
            });
          }
        }
      }
      if (!raw.length) raw.push({ l: 0, r: 1, t: 0, b: 1 });
      const strips = raw.map((s) => {
        const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
        // Reserve room for the full inspect twist so turning a garment never
        // moves it over the caption or makes the layout jump.
        for (let k = -4; k <= 4; k += 1) {
          const yaw = 0.64 * k / 4;
          for (const u of [s.l - 0.008, s.r + 0.008]) {
            for (const v of [s.t, s.b]) {
              const lx = (u - 0.5) * 0.72;
              const x = lx * Math.cos(yaw);
              const y = v + lx * Math.sin(yaw) * 0.18;
              box.left = Math.min(box.left, x);
              box.right = Math.max(box.right, x);
              box.top = Math.min(box.top, y);
              box.bottom = Math.max(box.bottom, y);
            }
          }
        }
        return box;
      });
      const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      strips.forEach((s) => {
        bounds.left = Math.min(bounds.left, s.left);
        bounds.right = Math.max(bounds.right, s.right);
        bounds.top = Math.min(bounds.top, s.top);
        bounds.bottom = Math.max(bounds.bottom, s.bottom);
      });
      const result = { strips, bounds };
      if (g.alphaData) g.inspectShape = result;
      return result;
    }

    inspectCaptionBounds() {
      const cap = document.getElementById("caption");
      if (!cap || cap.hidden || document.body.dataset.inspect !== "garment") return null;
      const c = this.inspectCanvas.getBoundingClientRect();
      const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      const add = (r) => {
        if (!r.width || !r.height) return;
        box.left = Math.min(box.left, r.left - c.left);
        box.right = Math.max(box.right, r.right - c.left);
        box.top = Math.min(box.top, r.top - c.top);
        box.bottom = Math.max(box.bottom, r.bottom - c.top);
      };
      add(cap.getBoundingClientRect());
      cap.querySelectorAll(".caption-eyebrow, .caption-title, .caption-secondary, .caption-links, a, button").forEach((el) => add(el.getBoundingClientRect()));
      return Number.isFinite(box.top) ? box : null;
    }

    inspectPosition(g, viewW, viewH, isNarrow) {
      const { strips, bounds } = this.inspectSilhouette(g);
      const cap = this.inspectCaptionBounds();
      const gap = isNarrow ? clamp(viewH * 0.024, 12, 28) : clamp(viewW * 0.018, 12, 32);
      const edge = Math.max(10, viewW * 0.025);
      let height = isNarrow ? viewH * 0.58 : viewH * 0.8;
      let top = isNarrow ? viewH * 0.15 : viewH * 0.085;
      let center = viewW * 0.5;

      const aboveCaption = (h, y, x) => {
        if (cap) {
          const limit = cap.top - gap;
          if (y + bounds.bottom * h > limit) {
            y = Math.max(Math.min(y, viewH * 0.07), limit - bounds.bottom * h);
            if (y + bounds.bottom * h > limit) h = Math.max(1, (limit - y) / bounds.bottom);
          }
        }
        h = Math.min(h, (viewW - edge * 2) / (bounds.right - bounds.left));
        x = clamp(x, edge - bounds.left * h, viewW - edge - bounds.right * h);
        return { height: h, top: y, center: x };
      };

      if (isNarrow) {
        // Portrait, as in Benny's boutique: the garment hangs centered above the caption.
        return aboveCaption(height, top, center);
      }

      // Landscape: keep a large, nearly centered hero and move it right only
      // as far as needed to clear the lower-left editorial caption.
      const base = height;
      for (let i = 0; i <= 20; i += 1) {
        const h = base * (1 - i * 0.02);
        let x = Math.max(center, edge - bounds.left * h);
        if (cap) {
          for (const s of strips) {
            if (top + s.bottom * h >= cap.top - gap && top + s.top * h <= cap.bottom + gap) {
              x = Math.max(x, cap.right + gap - s.left * h);
            }
          }
        }
        const fitsX = x + bounds.right * h <= viewW - edge;
        const fitsY = top + bounds.bottom * h <= viewH - 8;
        if (fitsX && fitsY) return { height: h, top, center: x };
      }
      return aboveCaption(viewH * 0.58, top, center);
    }

    layoutFor(g, inspect) {
      const home = this.hookPoint(g.hook);
      const viewW = this.inspectCanvas.clientWidth || this.canvas.clientWidth || window.innerWidth;
      const viewH = this.inspectCanvas.clientHeight || this.canvas.clientHeight || window.innerHeight;
      const isNarrow = viewW < 760 || viewW < viewH;
      const gh = home.h;
      const gw = home.h * 0.72;
      const gx = g.x + (g.sep || 0);
      let origin = { x: gx, y: this.railYAt(gx) - g.lift * 18 };
      let yaw = g.yaw;
      let scale = 1;
      if (inspect) {
        const idleSway = Math.sin(this.time * 1.15) * 0.032;
        yaw = this.inspectYaw + this.hoverYaw + idleSway;
        // Large hero, sized in screen pixels so every viewport matches Benny's inspect.
        const m = this.mediaFn();
        const pxPerPlate = m.height / this.geom.height;
        const pos = this.inspectPosition(g, viewW, viewH, isNarrow);
        origin = this.screenToPlate(pos.center, pos.top);
        scale = pos.height / (gh * pxPerPlate);
      }
      return { origin, yaw, scale, gh, gw };
    }

    meshFor(g, inspect) {
      const lay = this.layoutFor(g, inspect);
      const yaw = lay.yaw;
      // Rest keeps the Pass 9 side-on packing (0.52); turning toward the camera widens it.
      const cy = inspect ? Math.cos(yaw) : 0.52 * Math.cos(yaw) / Math.cos(REST_YAW);
      const sy = Math.sin(yaw);
      const swing = inspect ? (Math.sin(this.time * 0.85) * 0.012 + this.hoverTiltX * 0.018) : g.swing * 0.22;
      const cs = Math.cos(swing);
      const ss = Math.sin(swing);
      const positions = [];
      for (let r = 0; r < ROWS; r += 1) {
        for (let c = 0; c < COLS; c += 1) {
          const n = g.nodes[r * COLS + c];
          const lx = n.x * lay.gw * lay.scale;
          const ly = n.y * lay.gh * lay.scale;
          const drape = inspect ? Math.sin(this.time * 1.3 + n.u * 4.2 + n.v * 2.0) * 1.6 * n.v : 0;
          const x = lx * cy + drape;
          const y = ly + lx * sy * 0.18 + (inspect ? this.hoverTiltY * 4.0 * n.v : 0);
          const rx = x * cs + y * ss;
          const ry = y * cs - x * ss;
          const carried = this.slideIndex === g.index && this.mode === "slide" ? 0.08 : 0;
          const shade = inspect ? 1.05 : 0.92 + (1 - g.hook / 7) * 0.1 + carried + g.hover * 0.06;
          positions.push({ x: lay.origin.x + rx, y: lay.origin.y + ry, u: n.u, v: n.v, shade, z: lx * sy });
        }
      }
      return positions;
    }

    hitInspected(clientX, clientY) {
      const g = this.garments[this.inspectIndex];
      if (!g || !g.alphaData) return true;
      const p = this.screenToPlate(clientX, clientY);
      const lay = this.layoutFor(g, true);
      const cy = Math.max(0.25, Math.cos(this.inspectYaw));
      const u = (p.x - lay.origin.x) / (lay.gw * lay.scale * cy) + 0.5;
      const v = (p.y - lay.origin.y) / (lay.gh * lay.scale);
      if (v < 0.0 && v > -0.05 && Math.abs(u - 0.5) < 0.1) return true;
      if (u < 0 || u > 1 || v < 0 || v > 1) return false;
      const ax = Math.min(g.alphaW - 1, Math.floor(u * g.alphaW));
      const ay = Math.min(g.alphaH - 1, Math.floor(v * g.alphaH));
      return g.alphaData[(ay * g.alphaW + ax) * 4 + 3] > 100;
    }

    hitGarment(clientX, clientY) {
      const p = this.screenToPlate(clientX, clientY);
      const order = this.garments.slice().sort((a, b) => a.hook - b.hook);
      for (const g of order) {
        if (!g.alphaData) continue;
        const lay = this.layoutFor(g, false);
        const cy = Math.max(0.25, 0.52 * Math.cos(lay.yaw) / Math.cos(REST_YAW));
        const u = (p.x - lay.origin.x) / (lay.gw * cy) + 0.5;
        const v = (p.y - lay.origin.y + (u - 0.5) * lay.gw * Math.sin(lay.yaw) * 0.16) / lay.gh;
        if (Math.hypot(p.x - lay.origin.x, p.y - lay.origin.y) < 14) return g.index;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const ax = Math.min(g.alphaW - 1, Math.floor(u * g.alphaW));
        const ay = Math.min(g.alphaH - 1, Math.floor(v * g.alphaH));
        if (g.alphaData[(ay * g.alphaW + ax) * 4 + 3] > 100) return g.index;
      }
      return -1;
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
      el.addEventListener("pointerleave", () => {
        this.hovered = -1;
      });
      this.inspectCanvas.addEventListener("pointerdown", (event) => this.onDown(event));
      this.inspectCanvas.addEventListener("pointermove", (event) => this.onMove(event));
      this.inspectCanvas.addEventListener("pointerup", (event) => this.onUp(event));
      this.inspectCanvas.addEventListener("pointercancel", (event) => this.onUp(event));
    }

    onDown(event) {
      if (!this.ready) return;
      let hit = this.hitGarment(event.clientX, event.clientY);
      let index = hit;
      let decided = null;
      if (this.mode === "inspect") {
        // Grabbing the inspected garment twists it; pressing empty space returns it.
        index = this.inspectIndex;
        decided = this.hitInspected(event.clientX, event.clientY) ? "twist" : "empty";
      }
      const plate = this.screenToPlate(event.clientX, event.clientY);
      this.pointer = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        lx: event.clientX,
        plateX: plate.x,
        plateY: plate.y,
        grabOffset: index >= 0 ? this.garments[index].x - plate.x : 0,
        index,
        decided,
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
      if (!this.pointer || event.pointerId !== this.pointer.id) {
        if (!this.pointer && event.pointerType !== "touch" && this.mode === "inspect") {
          const rect = this.inspectCanvas.getBoundingClientRect();
          const nx = clamp(((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1, -1, 1);
          const ny = clamp(((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1, -1, 1);
          this.targetHoverYaw = nx * 0.16;
          this.targetHoverTiltX = nx;
          this.targetHoverTiltY = ny;
          return;
        }
        if (!this.pointer && event.pointerType !== "touch" && this.mode !== "inspect") {
          const hi = this.hitGarment(event.clientX, event.clientY);
          if (hi !== this.hovered) {
            this.hovered = hi;
            if (hi >= 0) this.garments[hi].swingVel += 0.055;
          }
          this.canvas.style.cursor = hi >= 0 ? "grab" : "";
        }
        return;
      }
      const dx = event.clientX - this.pointer.x;
      const dy = event.clientY - this.pointer.y;
      this.pointer.moved = Math.hypot(dx, dy);
      const plate = this.screenToPlate(event.clientX, event.clientY);
      this.pointer.plateY = plate.y;
      if (this.mode === "inspect") {
        if (this.pointer.decided === "twist") {
          this.inspectYaw = clamp(this.inspectYaw + (event.clientX - this.pointer.lx) * 0.0045, -0.64, 0.64);
          if (dy < -28) this.pointer.returning = true;
        }
        this.pointer.lx = event.clientX;
        this.pointer.plateX = plate.x;
        return;
      }
      this.pointer.plateX = plate.x + this.pointer.grabOffset;
      if (this.pointer.index < 0) return;
      if (!this.pointer.decided) {
        if (Math.abs(dx) >= 15 && Math.abs(dx) > Math.abs(dy) * 1.2) this.pointer.decided = "slide";
        else if (Math.abs(dy) >= 16 && Math.abs(dy) > Math.abs(dx)) this.pointer.decided = "pull";
      }
      if (this.pointer.decided === "slide") {
        if (this.mode !== "slide") {
          this.mode = "slide";
          this.slideIndex = this.pointer.index;
          this.hovered = -1;
          this.canvas.style.cursor = "grabbing";
        }
        this.targetHook = this.nearestHook(this.pointer.plateX);
        this.showMarker(this.targetHook);
        this.emitMode();
      }
    }

    onUp(event) {
      if (!this.pointer || event.pointerId !== this.pointer.id) return;
      const tapLimit = this.pointer.touch ? 12 : 7;
      const dy = event.clientY - this.pointer.y;
      const plate = this.screenToPlate(event.clientX, event.clientY);
      if (this.mode === "inspect") {
        if (this.pointer.decided === "empty") {
          if (this.pointer.moved < tapLimit) this.returnInspect(-1);
        } else {
          const g = this.garments[this.inspectIndex];
          const railY = g ? this.hookPoint(g.hook).y : 0;
          // Benny: release up near the rail puts the garment back on a hook.
          if ((this.pointer.returning || dy < -20) && plate.y < railY + 36 && dy < -20) {
            this.returnInspect(this.nearestHook(plate.x));
          } else if (dy < -36) {
            this.returnInspect(-1);
          } else {
            this.inspectYaw = 0;
          }
        }
        this.pointer = null;
        return;
      }
      if (this.pointer.index >= 0 && this.pointer.moved < tapLimit) {
        this.beginInspect(this.pointer.index);
      } else if (this.pointer.index >= 0 && this.pointer.decided === "pull") {
        this.beginInspect(this.pointer.index);
      } else if (this.pointer.decided === "slide") {
        this.seatSlide(this.targetHook);
      }
      this.hideMarker();
      this.canvas.style.cursor = "";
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
      if (g && hook >= 0 && hook !== g.hook) this.moveToHook(g, hook);
      if (g) g.swingVel += 0.12;
      this.mode = "idle";
      this.inspectIndex = -1;
      this.inspectYaw = 0;
      this.targetHoverYaw = 0;
      this.targetHoverTiltX = 0;
      this.targetHoverTiltY = 0;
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
      // Insert the garment at the target hook and shift the others along,
      // keeping every hook occupied (Benny endSlide / placeOnHook ordering).
      const order = this.garments.filter((g) => g !== garment).sort((a, b) => a.hook - b.hook);
      order.splice(clamp(hook, 0, order.length), 0, garment);
      order.forEach((g, i) => {
        g.hook = i;
      });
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
      const sorted = this.garments.slice().sort((a, b) => {
        if (this.mode === "slide" && a.index === this.slideIndex) return 1;
        if (this.mode === "slide" && b.index === this.slideIndex) return -1;
        return b.hook - a.hook;
      });
      sorted.forEach((g) => {
        if (this.mode === "inspect" && g.index === this.inspectIndex) return;
        this.drawShadow(gl, g, view);
        this.drawGarment(gl, this.prog, g, view, false, this.mode === "inspect" ? 0.52 : 1);
      });
      const igl = this.igl;
      igl.clearColor(0, 0, 0, 0);
      igl.clear(igl.COLOR_BUFFER_BIT);
      this.hoverYaw = lerp(this.hoverYaw, this.mode === "inspect" ? this.targetHoverYaw : 0, 0.08);
      this.hoverTiltX = lerp(this.hoverTiltX, this.mode === "inspect" ? this.targetHoverTiltX : 0, 0.08);
      this.hoverTiltY = lerp(this.hoverTiltY, this.mode === "inspect" ? this.targetHoverTiltY : 0, 0.08);
      if (this.mode === "inspect" && this.inspectIndex >= 0) {
        igl.enable(igl.BLEND);
        igl.blendFunc(igl.SRC_ALPHA, igl.ONE_MINUS_SRC_ALPHA);
        const iview = [this.inspectCanvas.clientWidth, this.inspectCanvas.clientHeight];
        const ig = this.garments[this.inspectIndex];
        const imesh = this.meshFor(ig, true);
        // Soft multi-layer depth shadow behind inspected garment
        const sx = 12 - this.hoverTiltX * 6;
        const sy = 18 - this.hoverTiltY * 4;
        this.uploadAndDraw(igl, this.ishadowProg, imesh, iview, ig.itex, { alpha: 0.14, back: 0, cloth: ig.cloth, ox: sx * 1.4, oy: sy * 1.4 });
        this.uploadAndDraw(igl, this.ishadowProg, imesh, iview, ig.itex, { alpha: 0.22, back: 0, cloth: ig.cloth, ox: sx, oy: sy });
        this.uploadAndDraw(igl, this.ishadowProg, imesh, iview, ig.itex, { alpha: 0.16, back: 0, cloth: ig.cloth, ox: sx * 0.5, oy: sy * 0.5 });
        this.drawGarment(igl, this.iprog, ig, iview, true, 1);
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
      const tiltLoc = gl.getUniformLocation(prog, "u_tilt");
      if (tiltLoc) gl.uniform2f(tiltLoc, this.hoverTiltX + this.inspectYaw * 0.8, this.hoverTiltY);
      const timeLoc = gl.getUniformLocation(prog, "u_time");
      if (timeLoc) gl.uniform1f(timeLoc, this.time);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(prog, "u_tex"), 0);
      gl.drawArrays(gl.TRIANGLES, 0, verts.length / 5);
      gl.deleteBuffer(buf);
    }

    drawFallback() {
      // No WebGL2: still draw the photographed garments on the rail in 2D so
      // the rack is never empty.
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const ctx = this.canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      const sorted = this.garments.slice().sort((a, b) => b.hook - a.hook);
      sorted.forEach((g) => {
        if (!g.image || (this.mode === "inspect" && g.index === this.inspectIndex)) return;
        const lay = this.layoutFor(g, false);
        const cy = 0.52 * Math.cos(lay.yaw) / Math.cos(REST_YAW);
        const a = this.plateToScreen(lay.origin.x - (lay.gw * cy) / 2, lay.origin.y);
        const b = this.plateToScreen(lay.origin.x + (lay.gw * cy) / 2, lay.origin.y + lay.gh);
        ctx.drawImage(g.image, a.x, a.y, b.x - a.x, b.y - a.y);
      });
      const ictx = this.inspectCanvas.getContext("2d");
      if (!ictx) return;
      ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ictx.clearRect(0, 0, this.inspectCanvas.width, this.inspectCanvas.height);
      if (this.mode === "inspect" && this.inspectIndex >= 0) {
        const g = this.garments[this.inspectIndex];
        if (!g.image) return;
        const lay = this.layoutFor(g, true);
        const cy = Math.cos(lay.yaw);
        const a = this.plateToScreen(lay.origin.x - (lay.gw * lay.scale * cy) / 2, lay.origin.y);
        const b = this.plateToScreen(lay.origin.x + (lay.gw * lay.scale * cy) / 2, lay.origin.y + lay.gh * lay.scale);
        ictx.drawImage(g.image, a.x, a.y, b.x - a.x, b.y - a.y);
      }
    }
  }

  global.RackEngine = RackEngine;
})(window);

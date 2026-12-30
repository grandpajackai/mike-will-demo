(function (global) {
  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function smootherstep(t) {
    t = clamp(t, 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function adj(m) {
    return [
      m[4] * m[8] - m[5] * m[7],
      m[2] * m[7] - m[1] * m[8],
      m[1] * m[5] - m[2] * m[4],
      m[5] * m[6] - m[3] * m[8],
      m[0] * m[8] - m[2] * m[6],
      m[2] * m[3] - m[0] * m[5],
      m[3] * m[7] - m[4] * m[6],
      m[1] * m[6] - m[0] * m[7],
      m[0] * m[4] - m[1] * m[3]
    ];
  }

  function multmm(a, b) {
    const c = [];
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        let sum = 0;
        for (let k = 0; k < 3; k += 1) sum += a[3 * i + k] * b[3 * k + j];
        c.push(sum);
      }
    }
    return c;
  }

  function multmv(m, v) {
    return [
      m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
      m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
      m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
    ];
  }

  function basisToPoints(x1, y1, x2, y2, x3, y3, x4, y4) {
    const m = [x1, x2, x3, y1, y2, y3, 1, 1, 1];
    const v = multmv(adj(m), [x4, y4, 1]);
    return multmm(m, [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]]);
  }

  function general2DProjection(s, d) {
    const sm = basisToPoints(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]);
    const dm = basisToPoints(d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7]);
    return multmm(dm, adj(sm));
  }

  function matrix3dFromQuad(w, h, tl, tr, br, bl) {
    const src = [0, 0, w, 0, 0, h, w, h];
    const dst = [tl.x, tl.y, tr.x, tr.y, bl.x, bl.y, br.x, br.y];
    let t = general2DProjection(src, dst);
    for (let i = 0; i < 9; i += 1) t[i] /= t[8];
    return (
      "matrix3d(" +
      t[0] + "," + t[3] + ",0," + t[6] + "," +
      t[1] + "," + t[4] + ",0," + t[7] + "," +
      "0,0,1,0," +
      t[2] + "," + t[5] + ",0," + t[8] +
      ")"
    );
  }

  function slotQuad(slot) {
    const [x0, y0, x1, y1, lean, height] = slot;
    return {
      tl: { x: x0, y: y0 },
      tr: { x: x1, y: y1 },
      bl: { x: x0 + lean, y: y0 + height },
      br: { x: x1 + lean, y: y1 + height }
    };
  }

  function mixQuad(a, b, t) {
    const m = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    return { tl: m(a.tl, b.tl), tr: m(a.tr, b.tr), br: m(a.br, b.br), bl: m(a.bl, b.bl) };
  }

  class VaultEngine {
    constructor(layer) {
      this.layer = layer;
      this.geom = null;
      this.covers = [];
      this.mediaFn = null;
      this.offset = 0;
      this.lift = {};
      this.openSlug = null;
      this.handoffFrom = null;
      this.dragLift = null;
      this.mode = "idle";
      this.pointer = null;
      this.onCaption = null;
      this.onClose = null;
      this.raf = 0;
    }

    mount(geom, covers, mediaFn, plateSrc) {
      this.geom = geom;
      this.covers = covers;
      this.mediaFn = mediaFn;
      this.plateSrc = plateSrc;
      this.offset = 0;
      this.lift = {};
      this.openSlug = null;
      this.handoffFrom = null;
      this.dragLift = null;
      this.mode = "idle";
      this.pointer = null;
      this.layer.innerHTML = "";
      if (!this.layerBound) {
        this.layerBound = true;
        this.layer.addEventListener("pointerdown", (event) => {
          if (!this.openSlug) return;
          if (event.target.closest(".shop-cover, .vault-hotspot")) return;
          this.closeOpen();
          if (this.onClose) this.onClose();
        });
      }
      this.nodes = covers.map((cover, index) => {
        const bin = document.createElement("div");
        bin.className = "shop-bin";
        const img = document.createElement("img");
        img.className = "shop-cover";
        img.src = cover.image;
        img.alt = cover.title;
        img.dataset.slug = cover.slug;
        img.dataset.coverIndex = String(index);
        img.draggable = false;
        this.layer.appendChild(bin);
        this.layer.appendChild(img);
        this.bindCover(img, index);
        return { cover, bin, img, index };
      });
      const edge = document.createElement("img");
      edge.className = "shop-edge";
      edge.src = plateSrc;
      edge.alt = "";
      edge.draggable = false;
      this.edge = edge;
      this.layer.appendChild(edge);
      this.hotspots = (geom.hotspots || []).map((spot) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "vault-hotspot";
        btn.dataset.hotspot = spot.id;
        btn.setAttribute("aria-label", spot.label);
        btn.addEventListener("click", () => {
          if (this.onCaption) this.onCaption({ type: "hotspot", spot });
        });
        this.layer.appendChild(btn);
        return { spot, btn };
      });
      this.layout();
      this.tick();
    }

    visibleCount() {
      return window.matchMedia("(max-width: 820px), (max-aspect-ratio: 1/1)").matches ? 3 : 5;
    }

    visibleSlots() {
      const count = this.visibleCount();
      const slots = this.geom.crateSlots;
      if (count === 5) return slots;
      return [slots[1], slots[2], slots[3]];
    }

    coverAtSlot(slotIndex) {
      const n = this.covers.length;
      return (this.offset + slotIndex) % n;
    }

    plateToScreen(pt) {
      const m = this.mediaFn();
      return {
        x: m.left + (pt.x / this.geom.width) * m.width,
        y: m.top + (pt.y / this.geom.height) * m.height
      };
    }

    openQuad() {
      const viewW = this.layer.clientWidth || window.innerWidth;
      const viewH = this.layer.clientHeight || window.innerHeight;
      const isNarrow = viewW < 760 || viewW < viewH;
      const size = isNarrow
        ? Math.min(viewW * 0.78, viewH * 0.44)
        : Math.min(viewW, viewH) * 0.46;
      const cx = viewW * 0.5;
      const cy = isNarrow ? viewH * 0.41 : viewH * 0.46;
      return {
        tl: { x: cx - size / 2, y: cy - size / 2 },
        tr: { x: cx + size / 2, y: cy - size / 2 },
        br: { x: cx + size / 2, y: cy + size / 2 },
        bl: { x: cx - size / 2, y: cy + size / 2 }
      };
    }

    screenQuad(quad) {
      return {
        tl: this.plateToScreen(quad.tl),
        tr: this.plateToScreen(quad.tr),
        br: this.plateToScreen(quad.br),
        bl: this.plateToScreen(quad.bl)
      };
    }

    bindCover(img, index) {
      img.addEventListener("pointerdown", (event) => {
        this.pointer = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          index,
          touch: event.pointerType !== "mouse",
          decided: null
        };
        try {
          img.setPointerCapture(event.pointerId);
        } catch (err) {
          /* ignore */
        }
      });
      img.addEventListener("pointermove", (event) => {
        if (!this.pointer || this.pointer.id !== event.pointerId) return;
        const dx = event.clientX - this.pointer.x;
        const dy = event.clientY - this.pointer.y;
        if (!this.pointer.decided) {
          if (-dy > 34 && Math.abs(dy) > Math.abs(dx)) this.pointer.decided = "lift";
          else if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) this.pointer.decided = "browse";
        }
        if (this.pointer.decided === "lift") {
          this.startLift(index, clamp(-dy / 88, 0, 1));
        }
      });
      img.addEventListener("pointerup", (event) => {
        if (!this.pointer || this.pointer.id !== event.pointerId) return;
        const dx = event.clientX - this.pointer.x;
        const dy = event.clientY - this.pointer.y;
        if (this.pointer.decided === "browse" || (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy))) {
          this.browse(dx < 0 ? 1 : -1);
        } else if (
          this.pointer.decided === "lift" ||
          (-dy > 34 && Math.abs(dy) > Math.abs(dx)) ||
          (Math.abs(dx) < (this.pointer.touch ? 14 : 10) && Math.abs(dy) < (this.pointer.touch ? 14 : 10))
        ) {
          this.openCover(index);
        } else if (this.dragLift && this.openSlug !== this.dragLift) {
          this.lift[this.dragLift] = 0;
          this.mode = this.openSlug ? "open" : "idle";
        }
        this.dragLift = null;
        this.pointer = null;
      });
    }

    startLift(index, amount) {
      const slug = this.covers[index].slug;
      this.dragLift = slug;
      if (this.openSlug && this.openSlug !== slug) {
        this.mode = "handoff";
        this.handoffFrom = this.openSlug;
      } else {
        this.mode = "lift";
      }
      this.lift[slug] = Math.max(this.lift[slug] || 0, amount);
      this.syncMode();
    }

    openCover(index) {
      const slug = this.covers[index].slug;
      if (this.openSlug && this.openSlug !== slug) {
        this.mode = "handoff";
        this.handoffFrom = this.openSlug;
      }
      this.openSlug = slug;
      this.dragLift = null;
      if (this.lift[slug] == null) this.lift[slug] = 0;
      this.mode = this.handoffFrom ? "handoff" : "lift";
      if (this.onCaption) this.onCaption({ type: "cover", cover: this.covers[index] });
      this.syncMode();
    }

    browse(dir) {
      const n = this.covers.length;
      this.offset = (this.offset + dir + n) % n;
      this.syncMode();
    }

    closeOpen() {
      this.openSlug = null;
      this.handoffFrom = null;
      this.dragLift = null;
      this.mode = "idle";
      this.syncMode();
    }

    syncMode() {
      document.body.dataset.vaultMode = this.mode;
      document.body.dataset.vaultOpen = this.openSlug || "";
      document.body.dataset.coverCount = String(this.visibleCount());
    }

    layout() {
      if (!this.geom) return;
      const m = this.mediaFn();
      const slots = this.visibleSlots();
      const shown = new Set();
      this.nodes.forEach((node) => {
        node.img.style.display = "none";
        node.bin.style.display = "none";
      });
      slots.forEach((slot, slotIndex) => {
        const coverIndex = this.coverAtSlot(slotIndex);
        const node = this.nodes[coverIndex];
        shown.add(coverIndex);
        const rest = this.screenQuad(slotQuad(slot));
        const progress = this.lift[node.cover.slug] || 0;
        const rise = smootherstep(progress);
        const flatten = smootherstep(clamp((progress - 0.12) / 0.88, 0, 1));
        const lifted = mixQuad(rest, this.openQuadScreen(), flatten);
        const posed = mixQuad(rest, lifted, rise);
        const light = 0.78 + slotIndex * 0.03;
        node.img.style.display = "block";
        node.img.style.setProperty("--light", String(light));
        node.img.style.zIndex = String(progress > 0.04 ? 34 + slotIndex : 10 + slotIndex);
        node.img.style.transform = matrix3dFromQuad(600, 600, posed.tl, posed.tr, posed.br, posed.bl);
        node.img.classList.toggle("is-lifted", progress > 0.05 && progress < 0.98);
        node.img.classList.toggle("is-open", progress >= 0.98);
        const binQuad = this.screenQuad(slotQuad(slot));
        node.bin.style.display = progress > 0.92 ? "none" : "block";
        node.bin.style.zIndex = String(8 + slotIndex);
        node.bin.style.width = "600px";
        node.bin.style.height = "600px";
        node.bin.style.transform = matrix3dFromQuad(600, 600, binQuad.tl, binQuad.tr, binQuad.br, binQuad.bl);
      });
      if (this.openSlug && !shown.has(this.covers.findIndex((c) => c.slug === this.openSlug))) {
        const node = this.nodes.find((n) => n.cover.slug === this.openSlug);
        if (node) {
          const progress = this.lift[this.openSlug] || 0;
          const posed = mixQuad(this.openQuadScreen(), this.openQuadScreen(), 1);
          node.img.style.display = "block";
          node.img.style.zIndex = "36";
          node.img.style.transform = matrix3dFromQuad(600, 600, posed.tl, posed.tr, posed.br, posed.bl);
        }
      }
      this.edge.style.objectPosition = getComputedStyle(document.querySelector("[data-plate]")).objectPosition;
      const viewW = this.layer.clientWidth || window.innerWidth;
      const viewH = this.layer.clientHeight || window.innerHeight;
      const poly = this.geom.frontLipPolygon
        .map((pt) => {
          const s = this.plateToScreen({ x: pt[0], y: pt[1] });
          const x = clamp(s.x, 0, viewW);
          const y = clamp(s.y, 0, viewH);
          return x + "px " + y + "px";
        })
        .join(", ");
      this.edge.style.clipPath = "polygon(" + poly + ")";
      this.hotspots.forEach(({ spot, btn }) => {
        const tl = this.plateToScreen({ x: spot.bbox.x, y: spot.bbox.y });
        const br = this.plateToScreen({ x: spot.bbox.x + spot.bbox.w, y: spot.bbox.y + spot.bbox.h });
        btn.style.left = tl.x + "px";
        btn.style.top = tl.y + "px";
        btn.style.width = Math.max(24, br.x - tl.x) + "px";
        btn.style.height = Math.max(24, br.y - tl.y) + "px";
        btn.style.zIndex = "31";
      });
      this.layer.dataset.mediaLeft = String(m.left);
    }

    openQuadScreen() {
      return this.openQuad();
    }

    tick() {
      const step = () => {
        Object.keys(this.lift).forEach((slug) => {
          if (this.dragLift === slug) return;
          const target = this.openSlug === slug ? 1 : 0;
          const cur = this.lift[slug] || 0;
          const next = cur + (target - cur) * 0.14;
          this.lift[slug] = Math.abs(next - target) < 0.01 ? target : next;
        });
        if (this.mode === "handoff" && this.handoffFrom && (this.lift[this.handoffFrom] || 0) < 0.04) {
          this.handoffFrom = null;
          this.mode = this.openSlug ? "open" : "idle";
          this.syncMode();
        } else if (this.mode === "lift" && this.openSlug && (this.lift[this.openSlug] || 0) > 0.98) {
          this.mode = "open";
          this.syncMode();
        }
        this.layout();
        this.raf = requestAnimationFrame(step);
      };
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(step);
    }

    destroy() {
      cancelAnimationFrame(this.raf);
      this.layer.innerHTML = "";
    }
  }

  global.VaultEngine = VaultEngine;
  global.VaultEngine.matrix3dFromQuad = matrix3dFromQuad;
})(window);

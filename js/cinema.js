(function (global) {
  const DISSOLVE_MS = 380;

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function once(el, event) {
    return new Promise((resolve) => {
      const handler = () => {
        el.removeEventListener(event, handler);
        resolve();
      };
      el.addEventListener(event, handler, { once: true });
    });
  }

  async function decodeImage(img, src) {
    if (img.getAttribute("src") === src && img.complete && img.naturalWidth > 0) {
      return;
    }
    img.src = src;
    if (img.decode) {
      try {
        await img.decode();
        return;
      } catch (err) {
        /* fall through to load event */
      }
    }
    if (!img.complete) await once(img, "load");
  }

  function waitForDecodedFrame(video) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        video.removeEventListener("error", onError);
        video.removeEventListener("loadeddata", finish);
        video.removeEventListener("canplay", finish);
      };
      const finish = () => {
        if (settled) return;
        if (video.readyState >= 2 && video.videoWidth > 0) {
          settled = true;
          cleanup();
          resolve();
        }
      };
      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Video failed to decode"));
      };
      video.addEventListener("error", onError, { once: true });
      video.addEventListener("loadeddata", finish);
      video.addEventListener("canplay", finish);
      finish();
      setTimeout(() => {
        if (settled) return;
        if (video.readyState >= 2 && video.videoWidth > 0) finish();
        else {
          settled = true;
          cleanup();
          reject(new Error("Video decode timeout"));
        }
      }, 8000);
    });
  }

  function waitForPresentedFrame(video) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      if (typeof video.requestVideoFrameCallback === "function" && !video.paused) {
        video.requestVideoFrameCallback(() => done());
        setTimeout(done, 240);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }
    });
  }

  class CinemaEngine {
    constructor(root) {
      this.root = root;
      this.plate = root.querySelector("[data-plate]");
      this.hold = root.querySelector("[data-hold]");
      this.videos = [
        root.querySelector("[data-video='a']"),
        root.querySelector("[data-video='b']")
      ];
      this.active = 0;
      this.mode = "plate";
      this.loopToken = 0;
      this.gen = 0;
      this.busy = false;
      this.preloadedVideos = new Map();
      this.videos.forEach((video) => {
        video.muted = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "");
        video.preload = "auto";
        video.controls = false;
        video.disablePictureInPicture = true;
        video.style.pointerEvents = "none";
      });
      this.plate.style.pointerEvents = "none";
      this.hold.style.pointerEvents = "none";
    }

    get live() {
      return this.videos[this.active];
    }

    get idle() {
      return this.videos[1 - this.active];
    }

    stale(gen) {
      return gen !== this.gen;
    }

    preloadVideo(src) {
      if (!src || this.preloadedVideos.has(src)) return;
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = src;
      this.preloadedVideos.set(src, v);
    }

    abort() {
      this.gen += 1;
      this.loopToken += 1;
      this.busy = false;
      this.videos.forEach((video) => {
        try {
          video.pause();
        } catch (err) {
          /* ignore */
        }
      });
    }

    currentPlateSrc() {
      return this.plate.getAttribute("src") || "";
    }

    async setPlate(src) {
      await decodeImage(this.plate, src);
      this.plate.classList.add("is-on");
    }

    async freezeLiveFrame() {
      const live = this.live;
      if (this.mode !== "video" || live.readyState < 2 || live.videoWidth < 2) {
        return false;
      }
      try {
        live.pause();
      } catch (err) {
        /* ignore */
      }
      const canvas = document.createElement("canvas");
      canvas.width = live.videoWidth;
      canvas.height = live.videoHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(live, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL("image/jpeg", 0.92);
      this.hold.src = src;
      await decodeImage(this.hold, src);
      this.hold.classList.add("is-on");
      return true;
    }

    async holdCurrentLook() {
      if (await this.freezeLiveFrame()) return;
      const src = this.currentPlateSrc();
      if (!src) return;
      this.hold.src = src;
      await decodeImage(this.hold, src);
      this.hold.classList.add("is-on");
    }

    hideVideo(video) {
      video.classList.remove("is-on", "is-front", "is-fast");
      video.pause();
    }

    async prepare(video, src, loop) {
      video.classList.remove("is-on", "is-front", "is-fast");
      video.loop = Boolean(loop);
      video.playbackRate = 1;
      if (video.getAttribute("src") !== src) {
        video.src = src;
        video.load();
      } else {
        try {
          video.currentTime = 0;
        } catch (err) {
          /* ignore */
        }
      }
      await waitForDecodedFrame(video);
      try {
        await video.play();
      } catch (err) {
        video.muted = true;
        await video.play();
      }
      await waitForDecodedFrame(video);
      await waitForPresentedFrame(video);
    }

    async dissolveTo(video, gen, dissolveMs, matchedCut) {
      const ms = typeof dissolveMs === "number" ? dissolveMs : DISSOLVE_MS;
      const outgoing = this.live;
      if (matchedCut) document.body.classList.add("is-matched-cut");
      else document.body.classList.remove("is-matched-cut");
      if (ms < DISSOLVE_MS) video.classList.add("is-fast");
      video.classList.add("is-front");
      video.classList.add("is-on");
      if (ms > 0) await wait(ms);
      if (this.stale(gen)) return;
      if (outgoing !== video) this.hideVideo(outgoing);
      video.classList.remove("is-fast");
      this.active = this.videos.indexOf(video);
      this.mode = "video";
      this.hold.classList.remove("is-on");
      this.plate.classList.add("is-on");
    }

    async playCutscene(src, nextPlate, opts) {
      const options = opts || {};
      const gen = ++this.gen;
      this.loopToken += 1;
      this.busy = true;
      await this.holdCurrentLook();
      if (this.stale(gen)) return;
      if (nextPlate) await decodeImage(this.plate, nextPlate);
      if (this.stale(gen)) return;
      this.plate.classList.add("is-on");
      const incoming = this.mode === "video" ? this.idle : this.live;
      await this.prepare(incoming, src, false);
      if (this.stale(gen)) return;
      await this.dissolveTo(incoming, gen, options.dissolveMs, options.matchedCut);
      if (this.stale(gen)) return;
      const pan = options.portraitPan ? this.trackPortraitArrival(incoming) : null;
      await new Promise((resolve) => {
        const done = () => {
          incoming.removeEventListener("ended", done);
          resolve();
        };
        if (incoming.ended) resolve();
        else incoming.addEventListener("ended", done);
        const ms = Math.max(1200, ((incoming.duration || 6) + 0.4) * 1000);
        setTimeout(done, ms);
      });
      if (this.stale(gen)) return;
      incoming.pause();
      if (pan) pan();
      if (options.portraitPan) {
        document.body.style.setProperty("--arrival-x", "50%");
      }
      if (options.matchedCut) requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("is-matched-cut")));
      await this.freezeLiveFrame();
      this.busy = false;
    }

    trackPortraitArrival(video) {
      let stopped = false;
      const tick = () => {
        if (stopped) return;
        const dur = video.duration || 6;
        const t = Math.max(0, Math.min(1, (video.currentTime || 0) / dur));
        const eased = t * t * (3 - 2 * t);
        const x = 74 + (50 - 74) * eased;
        document.body.style.setProperty("--arrival-x", x.toFixed(2) + "%");
        requestAnimationFrame(tick);
      };
      document.body.style.setProperty("--arrival-x", "74%");
      requestAnimationFrame(tick);
      return () => {
        stopped = true;
        document.body.style.setProperty("--arrival-x", "50%");
      };
    }

    async showPlateScene(src, opts) {
      const options = opts || {};
      const gen = ++this.gen;
      this.loopToken += 1;
      await this.holdCurrentLook();
      if (this.stale(gen)) return;
      if (options.hardCut) document.body.classList.add("is-matched-cut");
      await this.setPlate(src);
      if (this.stale(gen)) return;
      this.plate.classList.add("is-on");
      this.videos.forEach((video) => this.hideVideo(video));
      if (!options.hardCut) await wait(DISSOLVE_MS);
      if (this.stale(gen)) return;
      this.hold.classList.remove("is-on");
      this.mode = "plate";
      if (options.hardCut) requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("is-matched-cut")));
    }

    async startIdle(src, plateSrc, opts) {
      const options = opts || {};
      const gen = ++this.gen;
      const token = ++this.loopToken;
      try {
        if (options.hardCut) await this.holdCurrentLook();
        if (this.stale(gen) || token !== this.loopToken) return;
        if (plateSrc) await this.setPlate(plateSrc);
        if (this.stale(gen) || token !== this.loopToken) return;
        this.plate.classList.add("is-on");
        const incoming = this.mode === "video" ? this.idle : this.live;
        // Native forward-only loop: all idle clips have verified <2.0 MAE wrap continuity,
        // avoiding any dual-video crossfade double-exposure ghosting on wrap.
        await this.prepare(incoming, src, true);
        if (this.stale(gen) || token !== this.loopToken) return;
        incoming.playbackRate = 1;
        await this.dissolveTo(incoming, gen, options.hardCut ? 0 : undefined, Boolean(options.hardCut));
        if (this.stale(gen) || token !== this.loopToken) return;
        this.plate.classList.add("is-on");
        if (options.hardCut) {
          this.hold.classList.remove("is-on");
          requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("is-matched-cut")));
        }
      } catch (err) {
        if (this.stale(gen) || token !== this.loopToken) return;
        this.videos.forEach((video) => this.hideVideo(video));
        this.plate.classList.add("is-on");
        this.mode = "plate";
        throw err;
      }
    }

    stopLoop() {
      this.loopToken += 1;
    }
  }

  global.CinemaEngine = CinemaEngine;
  global.CinemaEngine.decodeImage = decodeImage;
})(window);

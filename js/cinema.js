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
      video.classList.remove("is-on", "is-front");
      video.pause();
    }

    async prepare(video, src, loop) {
      video.classList.remove("is-on", "is-front");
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

    async dissolveTo(video, gen) {
      const outgoing = this.live;
      video.classList.add("is-front");
      video.classList.add("is-on");
      await wait(DISSOLVE_MS);
      if (this.stale(gen)) return;
      if (outgoing !== video) this.hideVideo(outgoing);
      this.active = this.videos.indexOf(video);
      this.mode = "video";
      this.hold.classList.remove("is-on");
      this.plate.classList.add("is-on");
    }

    async playCutscene(src, nextPlate) {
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
      await this.dissolveTo(incoming, gen);
      if (this.stale(gen)) return;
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
      await this.freezeLiveFrame();
      this.busy = false;
    }

    async showPlateScene(src) {
      const gen = ++this.gen;
      this.loopToken += 1;
      await this.holdCurrentLook();
      if (this.stale(gen)) return;
      await this.setPlate(src);
      if (this.stale(gen)) return;
      this.plate.classList.add("is-on");
      this.videos.forEach((video) => this.hideVideo(video));
      await wait(DISSOLVE_MS);
      if (this.stale(gen)) return;
      this.hold.classList.remove("is-on");
      this.mode = "plate";
    }

    async startIdle(src, plateSrc) {
      const gen = ++this.gen;
      const token = ++this.loopToken;
      try {
        if (plateSrc) await this.setPlate(plateSrc);
        if (this.stale(gen) || token !== this.loopToken) return;
        this.plate.classList.add("is-on");
        const incoming = this.mode === "video" ? this.idle : this.live;
        await this.prepare(incoming, src, false);
        if (this.stale(gen) || token !== this.loopToken) return;
        incoming.playbackRate = 1;
        await this.dissolveTo(incoming, gen);
        if (this.stale(gen) || token !== this.loopToken) return;
        this.plate.classList.add("is-on");
        this.watchLoop(incoming, src, token, gen);
      } catch (err) {
        if (this.stale(gen) || token !== this.loopToken) return;
        this.videos.forEach((video) => this.hideVideo(video));
        this.plate.classList.add("is-on");
        this.mode = "plate";
        throw err;
      }
    }

    watchLoop(video, src, token, gen) {
      const tick = async () => {
        if (token !== this.loopToken || this.stale(gen)) return;
        if (video.duration && video.currentTime >= video.duration - 0.42) {
          const incoming = this.idle;
          try {
            await this.prepare(incoming, src, false);
            if (token !== this.loopToken || this.stale(gen)) return;
            incoming.playbackRate = 1;
            await this.dissolveTo(incoming, gen);
            this.plate.classList.add("is-on");
            this.watchLoop(incoming, src, token, gen);
          } catch (err) {
            video.loop = true;
            video.playbackRate = 1;
            video.play().catch(() => {});
          }
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    stopLoop() {
      this.loopToken += 1;
    }
  }

  global.CinemaEngine = CinemaEngine;
  global.CinemaEngine.decodeImage = decodeImage;
})(window);

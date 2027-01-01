(function () {
  const DATA = window.EARDRUMMERS;
  const stage = document.getElementById("stage");
  const frame = document.getElementById("frame");
  const engine = new window.CinemaEngine(stage);
  const hotspotsEl = document.getElementById("hotspots");
  const interactEl = document.getElementById("interact");
  const rackCanvas = document.getElementById("rack");
  const inspectCanvas = document.getElementById("inspect-canvas");
  const vaultLayer = document.getElementById("vault-layer");
  const backBtn = document.getElementById("back");
  const viewAllBtn = document.getElementById("view-all");
  const mwmBtn = document.getElementById("mwm");
  const roomsDialog = document.getElementById("rooms");
  const collectionEl = document.getElementById("collection");
  const collectionGrid = document.getElementById("collection-grid");
  const collectionCloseBtn = document.getElementById("collection-close");
  const preloadImages = [];
  const captionEl = document.getElementById("caption");
  const hintEl = document.getElementById("hint");

  const state = {
    scene: "exterior",
    mobile: false,
    transitioning: false,
    boardStory: 0,
    hintGone: false
  };

  let navToken = 0;
  let ignorePop = false;
  let rack = null;
  let vault = null;
  let rackGeom = null;
  let vaultGeom = null;
  let boardGeom = null;
  let boardPan = 0.5;

  function boardDefaultPan() {
    return 0.5;
  }

  function boardIdleSrc() {
    return state.mobile && DATA.videos.idleBoardMobile ? DATA.videos.idleBoardMobile : DATA.videos.idleBoard;
  }

  function activeBoardGeom() {
    if (!boardGeom) return null;
    if (state.mobile && boardGeom.mobile) return boardGeom.mobile;
    return boardGeom;
  }
  const audio = { ctx: null, timer: 0 };

  function isMobile() {
    return window.matchMedia("(max-width: 820px), (max-aspect-ratio: 1/1)").matches;
  }

  function arrivalSrc() {
    return state.mobile && DATA.videos.arrivalMobile ? DATA.videos.arrivalMobile : DATA.videos.arrival;
  }

  function plateFor(scene) {
    const pack = DATA.plates[scene] || DATA.plates.exterior;
    return state.mobile ? pack.mobile : pack.desktop;
  }

  function framingMedia() {
    if (engine.mode === "video" && engine.live && engine.live.classList.contains("is-on") && engine.live.videoWidth > 0) {
      return engine.live;
    }
    return engine.plate;
  }

  function objectPosition() {
    const media = framingMedia();
    const parts = String(getComputedStyle(media).objectPosition || "50% 50%").split(/\s+/);
    const parse = (value, fallback) => {
      if (!value) return fallback;
      if (value.endsWith("%")) return Math.min(1, Math.max(0, parseFloat(value) / 100));
      return fallback;
    };
    return { x: parse(parts[0], 0.5), y: parse(parts[1] || parts[0], 0.5) };
  }

  function mediaRect() {
    const media = framingMedia();
    const natW = media.videoWidth || media.naturalWidth || 1280;
    const natH = media.videoHeight || media.naturalHeight || 720;
    const vw = frame.clientWidth || window.innerWidth;
    const vh = frame.clientHeight || window.innerHeight;
    const scale = Math.max(vw / natW, vh / natH);
    const width = natW * scale;
    const height = natH * scale;
    const pos = objectPosition();
    return {
      left: (vw - width) * pos.x,
      top: (vh - height) * pos.y,
      width,
      height
    };
  }

  function lockStageScroll() {
    if (stage.scrollLeft || stage.scrollTop) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  }

  function placeBox(el, box) {
    const rect = mediaRect();
    el.style.left = rect.left + (box.x / 100) * rect.width + "px";
    el.style.top = rect.top + (box.y / 100) * rect.height + "px";
    el.style.width = (box.width / 100) * rect.width + "px";
    el.style.height = (box.height / 100) * rect.height + "px";
  }

  function placePlateBox(el, bbox, plateW, plateH) {
    const rect = mediaRect();
    el.style.left = rect.left + (bbox.x / plateW) * rect.width + "px";
    el.style.top = rect.top + (bbox.y / plateH) * rect.height + "px";
    el.style.width = (bbox.w / plateW) * rect.width + "px";
    el.style.height = (bbox.h / plateH) * rect.height + "px";
  }

  function layoutFrame() {
    state.mobile = isMobile();
    document.body.dataset.viewport = state.mobile ? "mobile" : "desktop";
  }

  function setHint(text) {
    if (state.hintGone) {
      hintEl.hidden = true;
      return;
    }
    hintEl.textContent = text || "";
    hintEl.hidden = !text;
    hintEl.classList.remove("is-gone");
  }

  function fadeHint() {
    if (state.hintGone) return;
    state.hintGone = true;
    hintEl.classList.add("is-gone");
    setTimeout(() => {
      hintEl.hidden = true;
    }, 500);
  }

  function showCaption(pack) {
    if (!pack) {
      captionEl.hidden = true;
      return;
    }
    captionEl.hidden = false;
    captionEl.querySelector(".caption-eyebrow").textContent = pack.eyebrow || "";
    captionEl.querySelector(".caption-title").textContent = pack.title || "";
    captionEl.querySelector(".caption-secondary").textContent = pack.secondary || "";
    const links = captionEl.querySelector(".caption-links");
    links.innerHTML = "";
    (pack.links || []).forEach((link) => {
      if (link.href) {
        const a = document.createElement("a");
        a.href = link.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = link.label;
        links.appendChild(a);
      } else if (link.action) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = link.label;
        b.addEventListener("click", link.action);
        links.appendChild(b);
      }
    });
  }

  function roomCaption(scene) {
    showCaption(DATA.roomCaptions[scene] || null);
  }

  function setChrome() {
    document.body.dataset.scene = state.scene;
    const inWorld = state.scene !== "exterior";
    backBtn.hidden = !inWorld;
    viewAllBtn.hidden = state.scene !== "proshop";
    if (state.scene === "exterior") setHint("Swipe up or open the door");
    else if (state.scene === "atrium") setHint("Enter a doorway");
    else if (state.scene === "board") setHint(state.mobile ? "Swipe or touch the room" : "Touch the room");
    else if (state.scene === "vault") setHint("Lift a sleeve");
    else if (state.scene === "proshop") setHint("Slide the rail");
    else setHint("");
  }

  function sceneHash(scene) {
    return scene === "exterior" ? "" : "#" + scene;
  }

  function writeHistory(scene, replace) {
    const url = location.pathname + location.search + sceneHash(scene);
    ignorePop = true;
    if (replace) history.replaceState({ scene }, "", url);
    else history.pushState({ scene }, "", url);
    setTimeout(() => {
      ignorePop = false;
    }, 0);
  }

  function clearLayers() {
    hotspotsEl.innerHTML = "";
    interactEl.innerHTML = "";
    collectionEl.hidden = true;
    inspectCanvas.hidden = true;
    // Keep the rack visible until the next scene is actually on screen.
    // Hiding it at navigation start left the empty proshop plate on screen
    // for a beat before the cut back to the atrium.
    vaultLayer.hidden = true;
    document.body.dataset.inspect = "";
    document.body.dataset.rackMode = "";
    document.body.dataset.vaultMode = "";
    document.body.style.removeProperty("--board-x");
    document.body.style.removeProperty("--board-y");
    document.body.dataset.boardPanning = "";
    boardPan = boardDefaultPan();
    if (rack) rack.stop();
    if (vault) vault.destroy();
    stopPulse();
  }

  function addHotspot(id, box, label, onActivate) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "hotspot";
    btn.dataset.hotspot = id;
    btn.setAttribute("aria-label", label);
    placeBox(btn, box);
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      fadeHint();
      onActivate();
    });
    hotspotsEl.appendChild(btn);
  }

  function renderExterior() {
    const spots = DATA.hotspots.exteriorArrival[state.mobile ? "mobile" : "desktop"];
    addHotspot("enter874", spots.enter874, "Enter 874", enterAtrium);
    roomCaption("exterior");
  }

  function renderAtrium() {
    const spots = DATA.hotspots.atriumHub[state.mobile ? "mobile" : "desktop"];
    addHotspot("board", spots.board, "Enter Control Room A", () => enterRoom("board"));
    addHotspot("vault", spots.vault, "Enter The Vault", () => enterRoom("vault"));
    addHotspot("proshop", spots.proshop, "Enter The Pro Shop", () => enterRoom("proshop"));
    roomCaption("atrium");
  }

  function ensureAudio() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audio.ctx) audio.ctx = new Ctor();
    if (audio.ctx.state === "suspended") audio.ctx.resume().catch(() => {});
    return audio.ctx;
  }

  function stopPulse() {
    if (audio.timer) {
      clearInterval(audio.timer);
      audio.timer = 0;
    }
  }

  function pulseStory(story) {
    stopPulse();
    const ctx = ensureAudio();
    if (!ctx || !story.bpm) return;
    const interval = 60000 / story.bpm;
    const beat = () => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 92;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.exponentialRampToValueAtTime(0.03, ctx.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    };
    beat();
    audio.timer = setInterval(beat, interval);
  }

  function showBoardStory(index) {
    state.boardStory = (index + DATA.boardStories.length) % DATA.boardStories.length;
    const story = DATA.boardStories[state.boardStory];
    document.body.dataset.channel = story.id;
    showCaption({
      eyebrow: "SSL 4000 G+ · " + story.year,
      title: story.title,
      secondary: story.artist + ". " + story.story,
      links: [
        { label: "Open on Spotify", href: story.href },
        {
          label: "Next record",
          action: () => showBoardStory(state.boardStory + 1)
        }
      ]
    });
    pulseStory(story);
  }

  function renderBoard() {
    if (!activeBoardGeom()) return;
    activeBoardGeom().hotspots.forEach((spot) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "board-hotspot";
      btn.dataset.hotspot = spot.id;
      btn.setAttribute("aria-label", spot.label);
      placePlateBox(btn, spot.bbox, activeBoardGeom().width, activeBoardGeom().height);
      btn.addEventListener("click", () => {
        fadeHint();
        if (spot.id === "mike-will") {
          document.body.style.setProperty("--board-x", spot.headX * 100 + "%");
          document.body.style.setProperty("--board-y", spot.headY * 100 + "%");
          boardPan = spot.headX;
          placeSceneLayers();
          window.setTimeout(placeSceneLayers, 540);
          showCaption({
            eyebrow: spot.role,
            title: "Mike WiLL Made-It",
            secondary: "Founder of EarDrummers, seated in Control Room A at 874. The whispered tag still finds the record."
          });
        } else if (spot.id === "ssl-console") {
          showBoardStory(state.boardStory);
        } else if (spot.id === "plaque-wall") {
          showCaption({
            eyebrow: spot.role,
            title: "The plaque wall",
            secondary: "Gold and platinum for the records that left this room: HUMBLE., Formation, Black Beatles, Pour It Up, and the R3SET year."
          });
        } else if (spot.id === "studio-monitors") {
          showCaption({
            eyebrow: spot.role,
            title: "Main monitors",
            secondary: "Flush-mounted Control Room A acoustics. The room is tuned so the pocket stays honest."
          });
        }
      });
      interactEl.appendChild(btn);
      if (spot.secondaryBbox) {
        const extra = btn.cloneNode(true);
        extra.dataset.hotspot = spot.id + "-b";
        placePlateBox(extra, spot.secondaryBbox, activeBoardGeom().width, activeBoardGeom().height);
        extra.addEventListener("click", () => btn.click());
        interactEl.appendChild(extra);
      }
    });
    roomCaption("board");
  }

  function garmentCaption(item) {
    showCaption({
      eyebrow: item.house + " · " + item.color,
      title: item.title,
      secondary: (item.price ? item.price + ". " : "") + item.story,
      links: [
        { label: "Shop", href: item.href },
        { label: "Return to rack", action: () => { if (rack && rack.mode === "inspect") rack.returnInspect(-1); } }
      ]
    });
  }

  async function prepareProshopRack() {
    // Lay out and draw the garments before the room is revealed, so the rack
    // is already on screen on the first proshop frame instead of popping in.
    rackCanvas.classList.add("is-preparing");
    rackCanvas.hidden = false;
    if (!rack) {
      rack = new window.RackEngine(rackCanvas, inspectCanvas);
      rack.onCaption = (item) => {
        fadeHint();
        garmentCaption(item);
      };
      rack.onReturn = () => roomCaption("proshop");
      rack.bind();
      rackCanvas.addEventListener("pointerdown", fadeHint);
      inspectCanvas.addEventListener("pointerdown", fadeHint);
      await rack.mount(rackGeom, DATA.garments, mediaRect);
    }
    rack.start();
    if (typeof rack.draw === "function") rack.draw();
  }

  function revealProshopRack() {
    rackCanvas.classList.remove("is-preparing");
    rackCanvas.hidden = false;
  }

  async function renderProshop() {
    rackCanvas.classList.add("is-entering");
    if (rackCanvas.hidden || rackCanvas.classList.contains("is-preparing") || !rack) {
      await prepareProshopRack();
    }
    revealProshopRack();
    rack.start();
    rack.emitMode();
    requestAnimationFrame(() => rackCanvas.classList.remove("is-entering"));
    roomCaption("proshop");
    fillCollection();
  }

  function fillCollection() {
    collectionGrid.innerHTML = "";
    DATA.garments.forEach((item, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "collection-card";
      btn.innerHTML = '<img alt="" src="' + item.image + '" /><span>' + item.title + "</span>";
      btn.addEventListener("click", () => {
        collectionEl.hidden = true;
        if (rack) rack.beginInspect(index);
      });
      collectionGrid.appendChild(btn);
    });
  }

  function renderVault() {
    vaultLayer.hidden = false;
    if (!vault) {
      vault = new window.VaultEngine(vaultLayer);
      vaultLayer.addEventListener("pointerdown", fadeHint);
    }
    vault.onClose = () => roomCaption("vault");
    vault.onCaption = (payload) => {
      fadeHint();
      if (payload.type === "cover") {
        const cover = payload.cover;
        showCaption({
          eyebrow: cover.artist + " · " + cover.year,
          title: cover.title,
          secondary: cover.story,
          links: [{ label: "Open on Spotify", href: cover.href }]
        });
      } else if (payload.type === "hotspot") {
        const story = DATA.vaultStories[payload.spot.id];
        if (story) showCaption(story);
      }
    };
    vault.mount(vaultGeom, DATA.covers, mediaRect, plateFor("vault"));
    vault.syncMode();
    roomCaption("vault");
  }

  function placeSceneLayers() {
    if (state.scene === "exterior") {
      const spots = DATA.hotspots.exteriorArrival[state.mobile ? "mobile" : "desktop"];
      const btn = hotspotsEl.querySelector("[data-hotspot='enter874']");
      if (btn) placeBox(btn, spots.enter874);
    }
    if (state.scene === "atrium") {
      const spots = DATA.hotspots.atriumHub[state.mobile ? "mobile" : "desktop"];
      ["board", "vault", "proshop"].forEach((id) => {
        const btn = hotspotsEl.querySelector("[data-hotspot='" + id + "']");
        if (btn) placeBox(btn, spots[id]);
      });
    }
    if (state.scene === "board" && activeBoardGeom()) {
      activeBoardGeom().hotspots.forEach((spot) => {
        const btn = interactEl.querySelector("[data-hotspot='" + spot.id + "']");
        if (btn) placePlateBox(btn, spot.bbox, activeBoardGeom().width, activeBoardGeom().height);
        if (spot.secondaryBbox) {
          const extra = interactEl.querySelector("[data-hotspot='" + spot.id + "-b']");
          if (extra) placePlateBox(extra, spot.secondaryBbox, activeBoardGeom().width, activeBoardGeom().height);
        }
      });
    }
    if (state.scene === "vault" && vault) vault.layout();
  }

  function renderSceneChrome() {
    clearLayers();
    if (state.scene !== "proshop") {
      rackCanvas.hidden = true;
      rackCanvas.classList.remove("is-preparing");
      if (rack) rack.stop();
    }
    setChrome();
    if (state.scene === "exterior") renderExterior();
    if (state.scene === "atrium") renderAtrium();
    if (state.scene === "board") renderBoard();
    if (state.scene === "vault") renderVault();
    if (state.scene === "proshop") renderProshop();
  }

  async function settleScene(scene, opts) {
    const options = opts || {};
    state.scene = scene;
    document.body.dataset.scene = scene;
    const hardCut = Boolean(options.hardCut);
    if (!options.silentHistory) writeHistory(scene, Boolean(options.replace));
    const plate = plateFor(scene);
    if (scene === "board" && state.mobile) {
      boardPan = boardDefaultPan();
      document.body.style.setProperty("--board-x", boardDefaultPan() * 100 + "%");
      document.body.style.setProperty("--board-y", "46%");
    }
    if (scene === "board") {
      try {
        await engine.startIdle(boardIdleSrc(), plate, { hardCut });
      } catch (err) {
        await engine.showPlateScene(plate, { hardCut });
      }
    } else if (!state.mobile && scene === "atrium") {
      await engine.startIdle(DATA.videos.idleAtrium, plate, { hardCut });
    } else {
      await engine.showPlateScene(plate, { hardCut });
    }
    await renderSceneChrome();
    lockStageScroll();
    state.transitioning = false;
    document.body.dataset.ready = "true";
  }

  async function enterAtrium(opts) {
    if (state.scene === "atrium") return;
    const token = ++navToken;
    engine.abort();
    state.transitioning = true;
    document.body.dataset.ready = "false";
    document.body.dataset.cutscene = "arrival";
    clearLayers();
    showCaption(null);
    setHint("");
    try {
      await engine.playCutscene(arrivalSrc(), plateFor("atrium"), {
        dissolveMs: state.mobile ? 0 : 380,
        matchedCut: state.mobile,
        portraitPan: state.mobile
      });
      if (token !== navToken) return;
      if (state.mobile) document.body.dataset.scene = "atrium";
      document.body.dataset.cutscene = "";
      await settleScene("atrium", opts);
    } catch (err) {
      if (token !== navToken) return;
      document.body.dataset.cutscene = "";
      await settleScene("atrium", opts);
    }
  }

  async function enterRoom(room, opts) {
    if (state.scene === room) return;
    const token = ++navToken;
    engine.abort();
    state.transitioning = true;
    document.body.dataset.ready = "false";
    clearLayers();
    setHint("");
    try {
      if (state.scene === "exterior") {
        document.body.dataset.cutscene = "arrival";
        showCaption(null);
        await engine.playCutscene(arrivalSrc(), plateFor("atrium"), {
          dissolveMs: state.mobile ? 0 : 380,
          matchedCut: state.mobile,
        portraitPan: state.mobile
        });
        if (state.mobile) document.body.dataset.scene = "atrium";
        document.body.dataset.cutscene = "";
        if (token !== navToken) return;
        state.scene = "atrium";
      }
      // Enter clips contain baked double-exposures, and the board clip ends on an empty console
      // before Mike appears. A matched hard cut lands on the settled room with no ghosting.
      if (room === "proshop") await prepareProshopRack();
      if (token !== navToken) return;
      await engine.showPlateScene(plateFor(room), { hardCut: true });
      if (token !== navToken) return;
      if (room === "proshop") revealProshopRack();
      await settleScene(room, Object.assign({}, opts, { hardCut: true }));
    } catch (err) {
      if (token !== navToken) return;
      await settleScene(room, opts);
    }
  }

  async function goTo(scene, opts) {
    const options = opts || {};
    if (scene === "walkthrough") {
      window.location.href = "walkthrough/";
      return;
    }
    if (scene === state.scene && !options.force) return;
    if (scene === "exterior") {
      const token = ++navToken;
      engine.abort();
      state.transitioning = true;
      document.body.dataset.ready = "false";
      clearLayers();
      await settleScene("exterior", options);
      if (token !== navToken) return;
      return;
    }
    if (scene === "atrium") {
      if (state.scene === "exterior") return enterAtrium(options);
      const token = ++navToken;
      engine.abort();
      state.transitioning = true;
      document.body.dataset.ready = "false";
      clearLayers();
      await settleScene("atrium", Object.assign({}, options, { hardCut: true }));
      if (token !== navToken) return;
      return;
    }
    return enterRoom(scene, options);
  }

  function bindStageGestures() {
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let vaultPan = 0.42;
    let vaultPanStart = 0.42;
    let boardPanStart = 0.5;
    let suppressClick = false;
    stage.addEventListener("pointerdown", (event) => {
      const boardHotspot = event.target.closest(".board-hotspot");
      const blocked = event.target.closest("button, a, dialog, .collection, .caption, .shop-cover, .rack-canvas");
      if (blocked && !(state.mobile && state.scene === "board" && boardHotspot)) return;
      fadeHint();
      tracking = true;
      suppressClick = false;
      startX = event.clientX;
      startY = event.clientY;
      vaultPanStart = vaultPan;
      boardPanStart = boardPan;
    });
    stage.addEventListener("pointermove", (event) => {
      if (!tracking || !state.mobile) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
      if (state.scene === "vault") {
        vaultPan = Math.max(0.28, Math.min(0.82, vaultPanStart - dx / window.innerWidth));
        document.body.style.setProperty("--vault-pan", vaultPan * 100 + "%");
        if (vault) vault.layout();
        return;
      }
      if (state.scene !== "board") return;
      suppressClick = true;
      document.body.dataset.boardPanning = "true";
      boardPan = Math.max(0.18, Math.min(0.86, boardPanStart - dx / window.innerWidth));
      document.body.style.setProperty("--board-x", boardPan * 100 + "%");
      placeSceneLayers();
    });
    stage.addEventListener("pointerup", (event) => {
      if (!tracking) return;
      tracking = false;
      document.body.dataset.boardPanning = "";
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (state.scene === "exterior" && dy < -56 && Math.abs(dy) > Math.abs(dx)) {
        fadeHint();
        enterAtrium();
      }
      lockStageScroll();
    });
    stage.addEventListener(
      "click",
      (event) => {
        if (!suppressClick) return;
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
      },
      true
    );
  }

  function sceneFromLocation() {
    const hash = (location.hash || "").replace("#", "");
    return ["atrium", "board", "vault", "proshop"].includes(hash) ? hash : "exterior";
  }

  async function loadGeometry() {
    const [rackRes, vaultRes, boardRes] = await Promise.all([
      fetch("assets/rack-geometry.json"),
      fetch("assets/vault-geometry.json"),
      fetch("assets/board-hotspots.json")
    ]);
    rackGeom = await rackRes.json();
    vaultGeom = await vaultRes.json();
    boardGeom = await boardRes.json();
  }

  async function boot() {
    layoutFrame();
    await loadGeometry();
    const start = sceneFromLocation();
    await engine.setPlate(plateFor(start === "exterior" ? "exterior" : start));
    if (start === "exterior") await settleScene("exterior", { replace: true });
    else if (start === "atrium") await settleScene("atrium", { replace: true });
    else await settleScene(start, { replace: true });
    preload();
  }

  function preload() {
    const pushImg = (src) => {
      if (!src) return;
      const img = new Image();
      img.src = src;
      preloadImages.push(img);
    };
    Object.values(DATA.plates).forEach((pack) => {
      pushImg(state.mobile ? pack.mobile : pack.desktop);
    });
    engine.preloadVideo(state.mobile && DATA.videos.arrivalMobile ? DATA.videos.arrivalMobile : DATA.videos.arrival);
    if (!state.mobile && DATA.videos.idleAtrium) engine.preloadVideo(DATA.videos.idleAtrium);
    if (boardIdleSrc()) engine.preloadVideo(boardIdleSrc());
    DATA.garments.forEach((item) => pushImg(item.image));
    DATA.covers.forEach((item) => pushImg(item.image));
  }

  if (collectionCloseBtn) {
    collectionCloseBtn.addEventListener("click", () => {
      collectionEl.hidden = true;
    });
  }

  backBtn.addEventListener("click", (event) => {
    event.preventDefault();
    fadeHint();
    if (!collectionEl.hidden) {
      collectionEl.hidden = true;
      return;
    }
    if (state.scene === "proshop" && rack && rack.mode === "inspect") {
      rack.returnInspect(rack.garments[rack.inspectIndex].hook);
      roomCaption("proshop");
      return;
    }
    if (vault && vault.openSlug) {
      vault.closeOpen();
      roomCaption("vault");
      return;
    }
    if (["board", "vault", "proshop"].includes(state.scene)) goTo("atrium");
    else goTo("exterior");
  });

  viewAllBtn.addEventListener("click", () => {
    fadeHint();
    collectionEl.hidden = false;
  });

  mwmBtn.addEventListener("click", () => {
    fadeHint();
    if (roomsDialog.open) roomsDialog.close();
    else roomsDialog.showModal();
  });

  roomsDialog.addEventListener("click", (event) => {
    if (event.target === roomsDialog || event.target.closest("#rooms-close")) {
      roomsDialog.close();
      return;
    }
    const go = event.target.closest("[data-go]");
    if (!go) return;
    roomsDialog.close();
    goTo(go.dataset.go);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      collectionEl.hidden = true;
      if (roomsDialog.open) roomsDialog.close();
      else if (state.scene === "proshop" && rack && rack.mode === "inspect") {
        rack.returnInspect(rack.garments[rack.inspectIndex].hook);
        roomCaption("proshop");
      } else if (state.scene === "vault" && vault && vault.openSlug) {
        vault.closeOpen();
        roomCaption("vault");
      }
      else if (["board", "vault", "proshop"].includes(state.scene)) goTo("atrium");
      else if (state.scene === "atrium") goTo("exterior");
    }
  });

  window.addEventListener("resize", () => {
    const wasMobile = state.mobile;
    layoutFrame();
    setChrome();
    if (wasMobile !== state.mobile) settleScene(state.scene, { replace: true, silentHistory: true });
    else placeSceneLayers();
    lockStageScroll();
  });

  window.addEventListener("popstate", () => {
    if (ignorePop) return;
    const next = sceneFromLocation();
    if (next === state.scene) return;
    goTo(next, { silentHistory: true, force: true });
  });

  stage.addEventListener("scroll", lockStageScroll);
  bindStageGestures();
  boot();
})();

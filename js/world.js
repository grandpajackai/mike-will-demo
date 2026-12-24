(function () {
  const DATA = window.EARDRUMMERS;
  const stage = document.getElementById("stage");
  const frame = document.getElementById("frame");
  const engine = new window.CinemaEngine(stage);
  const hotspotsEl = document.getElementById("hotspots");
  const interactEl = document.getElementById("interact");
  const drawerEl = document.getElementById("drawer");
  const backBtn = document.getElementById("back");
  const menuBtn = document.getElementById("menu-btn");
  const menuEl = document.getElementById("menu");
  const muteBtn = document.getElementById("mute-btn");
  const hintEl = document.getElementById("hint");
  const stripEl = document.getElementById("strip");

  const state = {
    scene: "exterior",
    mobile: false,
    transitioning: false,
    boardIndex: 5,
    vaultIndex: 6,
    shopIndex: 0,
    fader: [0.42, 0.55, 0.72, 0.48, 0.63, 0.8],
    drawerOpen: false
  };

  let navToken = 0;
  let ignorePop = false;
  const audio = { ctx: null, muted: false };

  function isMobile() {
    return window.matchMedia("(max-width: 820px), (max-aspect-ratio: 1/1)").matches;
  }

  function plateFor(scene) {
    const pack = DATA.plates[scene] || DATA.plates.exterior;
    return state.mobile ? pack.mobile : pack.desktop;
  }

  function idleFor(scene) {
    return {
      atrium: DATA.videos.idleAtrium,
      board: DATA.videos.idleBoard,
      vault: DATA.videos.idleVault,
      proshop: DATA.videos.idleProshop
    }[scene];
  }

  function zonePack(room) {
    const pack = DATA.zones[room];
    return pack[state.mobile ? "mobile" : "desktop"];
  }

  function objectPosition() {
    const parts = String(getComputedStyle(engine.plate).objectPosition || "50% 50%").split(/\s+/);
    const parse = (value, fallback) => {
      if (!value) return fallback;
      if (value.endsWith("%")) return Math.min(1, Math.max(0, parseFloat(value) / 100));
      return fallback;
    };
    return { x: parse(parts[0], 0.5), y: parse(parts[1] || parts[0], 0.5) };
  }

  function mediaRect() {
    const plate = engine.plate;
    const natW = plate.naturalWidth || (state.mobile ? 720 : 1280);
    const natH = plate.naturalHeight || (state.mobile ? 1280 : 720);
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
    if (frame.scrollLeft || frame.scrollTop) {
      frame.scrollLeft = 0;
      frame.scrollTop = 0;
    }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  }

  function placeBox(el, box) {
    const rect = mediaRect();
    const vw = frame.clientWidth || window.innerWidth;
    const vh = frame.clientHeight || window.innerHeight;
    let left = rect.left + (box.x / 100) * rect.width;
    let top = rect.top + (box.y / 100) * rect.height;
    let width = (box.width / 100) * rect.width;
    let height = (box.height / 100) * rect.height;
    const right = Math.min(vw, left + width);
    const bottom = Math.min(vh, top + height);
    left = Math.max(0, left);
    top = Math.max(0, top);
    el.style.left = left + "px";
    el.style.top = top + "px";
    el.style.width = Math.max(0, right - left) + "px";
    el.style.height = Math.max(0, bottom - top) + "px";
  }

  function layoutFrame() {
    state.mobile = isMobile();
    document.body.dataset.viewport = state.mobile ? "mobile" : "desktop";
  }

  function setHint(text) {
    hintEl.textContent = text || "";
    hintEl.hidden = !text;
  }

  function syncBodyState() {
    document.body.dataset.scene = state.scene;
    document.body.dataset.era = DATA.vaultTimeline[state.vaultIndex].id;
    document.body.dataset.product = DATA.products[state.shopIndex].id;
    document.body.dataset.channel = DATA.boardChannels[state.boardIndex].id;
    document.body.dataset.fader = String(Math.round(state.fader[state.boardIndex] * 100) / 100);
  }

  function setChrome() {
    syncBodyState();
    const inRoom = ["board", "vault", "proshop"].includes(state.scene);
    backBtn.hidden = state.scene === "exterior";
    backBtn.textContent = inRoom ? "Back to Atrium" : "Back to 874";
    muteBtn.hidden = state.scene !== "board";
    muteBtn.textContent = audio.muted ? "Muted" : "Sound on";
    muteBtn.setAttribute("aria-pressed", String(audio.muted));
    stripEl.querySelectorAll("[data-go]").forEach((btn) => {
      btn.classList.toggle("is-here", btn.dataset.go === state.scene);
    });
    if (state.scene === "exterior") setHint(state.mobile ? "Swipe up or open the door" : "Swipe up or open the door");
    else if (state.scene === "atrium") setHint("Enter a doorway");
    else if (state.scene === "board") setHint("Ride a fader");
    else if (state.scene === "vault") setHint("Swipe the archive");
    else if (state.scene === "proshop") setHint("Slide the rack");
    else setHint("");
  }

  function sceneHash(scene) {
    return scene === "exterior" ? "" : "#" + scene;
  }

  function writeHistory(scene, replace) {
    const url = location.pathname + location.search + sceneHash(scene);
    const payload = { scene: scene };
    ignorePop = true;
    if (replace) history.replaceState(payload, "", url);
    else history.pushState(payload, "", url);
    setTimeout(() => {
      ignorePop = false;
    }, 0);
  }

  function clearLayers() {
    hotspotsEl.innerHTML = "";
    interactEl.innerHTML = "";
    closeDrawer();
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
      onActivate();
    });
    hotspotsEl.appendChild(btn);
  }

  function openDrawer(html) {
    drawerEl.innerHTML = html;
    drawerEl.hidden = false;
    drawerEl.classList.add("is-open");
    state.drawerOpen = true;
    lockStageScroll();
  }

  function closeDrawer() {
    drawerEl.classList.remove("is-open", "is-quiet");
    drawerEl.hidden = true;
    drawerEl.innerHTML = "";
    state.drawerOpen = false;
  }

  function renderExterior() {
    const spots = DATA.hotspots.exteriorArrival[state.mobile ? "mobile" : "desktop"];
    addHotspot("enter874", spots.enter874, "Enter 874", enterAtrium);
  }

  function renderAtrium() {
    const spots = DATA.hotspots.atriumHub[state.mobile ? "mobile" : "desktop"];
    addHotspot("board", spots.board, "Enter THE BOARD", () => enterRoom("board"));
    addHotspot("vault", spots.vault, "Enter THE VAULT", () => enterRoom("vault"));
    addHotspot("proshop", spots.proshop, "Enter THE PRO SHOP", () => enterRoom("proshop"));
  }

  function ensureAudio() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audio.ctx) audio.ctx = new Ctor();
    if (audio.ctx.state === "suspended") audio.ctx.resume().catch(() => {});
    return audio.ctx;
  }

  function pingChannel(index, level) {
    if (audio.muted) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const freqs = [196, 220, 247, 262, 294, 330];
    osc.type = "triangle";
    osc.frequency.value = freqs[index] || 220;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    gain.gain.exponentialRampToValueAtTime(0.035 + level * 0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  function paintVu() {
    interactEl.querySelectorAll(".vu-col").forEach((col, index) => {
      const level = state.fader[index];
      const leds = col.querySelectorAll(".vu-led");
      leds.forEach((led, ledIndex) => {
        const threshold = (ledIndex + 1) / leds.length;
        led.classList.toggle("is-on", level >= threshold - 0.08);
        led.classList.toggle("is-hot", level >= 0.86 && ledIndex >= leds.length - 2);
      });
    });
  }

  function paintFaders() {
    interactEl.querySelectorAll(".fader").forEach((el, index) => {
      el.style.setProperty("--level", String(state.fader[index]));
      el.dataset.level = String(Math.round(state.fader[index] * 100) / 100);
      el.classList.toggle("is-lit", index === state.boardIndex);
      el.setAttribute("aria-pressed", String(index === state.boardIndex));
    });
    paintVu();
    syncBodyState();
  }

  function renderBoard() {
    const zones = zonePack("board");
    const vu = document.createElement("div");
    vu.className = "vu-bridge";
    vu.dataset.zone = "vu";
    DATA.boardChannels.forEach(() => {
      const col = document.createElement("div");
      col.className = "vu-col";
      for (let i = 0; i < 8; i += 1) {
        const led = document.createElement("span");
        led.className = "vu-led";
        col.appendChild(led);
      }
      vu.appendChild(col);
    });
    placeBox(vu, zones.vuMeterBridge);
    interactEl.appendChild(vu);

    const bank = document.createElement("div");
    bank.className = "fader-bank";
    bank.dataset.zone = "console";
    placeBox(bank, zones.consoleFaderBank);
    DATA.boardChannels.forEach((channel, index) => {
      const col = document.createElement("button");
      col.type = "button";
      col.className = "fader" + (index === state.boardIndex ? " is-lit" : "");
      col.dataset.channel = channel.id;
      col.setAttribute("aria-label", channel.title);
      col.innerHTML =
        '<span class="fader-track"></span><span class="fader-cap"></span><span class="fader-label">' +
        channel.label +
        "</span>";
      bindFader(col, index);
      bank.appendChild(col);
    });
    interactEl.appendChild(bank);

    const plaques = document.createElement("button");
    plaques.type = "button";
    plaques.className = "plaque-hit";
    plaques.dataset.zone = "plaques";
    plaques.setAttribute("aria-label", "Open catalog credits");
    placeBox(plaques, zones.plaqueWallRight);
    plaques.addEventListener("click", () => showBoardDrawer(state.boardIndex));
    interactEl.appendChild(plaques);
    paintFaders();
  }

  function bindFader(col, index) {
    let dragging = false;
    let moved = false;
    const apply = (clientY) => {
      const rect = col.getBoundingClientRect();
      const level = 1 - Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      state.fader[index] = level;
      state.boardIndex = index;
      paintFaders();
    };
    col.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      dragging = true;
      moved = false;
      col.setPointerCapture(event.pointerId);
      state.boardIndex = index;
      paintFaders();
      pingChannel(index, state.fader[index]);
    });
    col.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      moved = true;
      apply(event.clientY);
    });
    col.addEventListener("pointerup", (event) => {
      dragging = false;
      if (moved) apply(event.clientY);
      showBoardDrawer(index, !moved);
      lockStageScroll();
    });
    col.addEventListener("click", (event) => {
      event.preventDefault();
      state.boardIndex = index;
      paintFaders();
      showBoardDrawer(index);
    });
  }

  function showBoardDrawer(index, quiet) {
    const channel = DATA.boardChannels[index];
    const rows = DATA.boardCredits
      .slice(0, 6)
      .map(
        (row) =>
          '<a class="credit-row" href="' +
          row.dsp +
          '" target="_blank" rel="noopener noreferrer"><span>' +
          row.title +
          "</span><span>" +
          row.artist +
          "</span><span>" +
          row.note +
          "</span></a>"
      )
      .join("");
    openDrawer(
      '<p class="drawer-kicker">Control Room A</p>' +
        "<h2>" +
        channel.title +
        "</h2>" +
        '<p class="drawer-meta">' +
        channel.year +
        "</p>" +
        "<p>" +
        channel.credit +
        "</p>" +
        '<p><button type="button" class="hairline-btn" data-close>Close</button></p>' +
        '<p class="drawer-links"><a href="' +
        channel.dsp +
        '" target="_blank" rel="noopener noreferrer">Open on Spotify</a>' +
        '<a href="' +
        DATA.r3setAlbum +
        '" target="_blank" rel="noopener noreferrer">R3SET</a>' +
        '<a href="' +
        DATA.artistSpotify +
        '" target="_blank" rel="noopener noreferrer">Artist page</a></p>' +
        '<div class="credit-list">' +
        rows +
        "</div>"
    );
    if (quiet) drawerEl.classList.add("is-quiet");
    else drawerEl.classList.remove("is-quiet");
    syncBodyState();
  }

  function centerTrack(scroller, track, index) {
    const node = track.children[index];
    if (!node) return;
    const shift = scroller.clientWidth / 2 - node.offsetLeft - node.offsetWidth / 2;
    track.style.setProperty("--shift", shift + "px");
    track.style.setProperty("--drag", "0px");
  }

  function bindCarousel(scroller, track, getIndex, setIndex, count) {
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let dragging = false;
    let moved = false;
    scroller.addEventListener("pointerdown", (event) => {
      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      dx = 0;
    });
    scroller.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
        moved = true;
        scroller.classList.add("is-dragging");
        try {
          scroller.setPointerCapture(event.pointerId);
        } catch (err) {
          /* ignore */
        }
      }
      if (moved) track.style.setProperty("--drag", dx + "px");
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      scroller.classList.remove("is-dragging");
      track.style.setProperty("--drag", "0px");
      if (moved && Math.abs(dx) > 36) {
        if (dx < 0) setIndex(Math.min(count - 1, getIndex() + 1));
        else setIndex(Math.max(0, getIndex() - 1));
      } else {
        centerTrack(scroller, track, getIndex());
      }
    };
    scroller.addEventListener("pointerup", () => {
      endDrag();
      lockStageScroll();
    });
    scroller.addEventListener("pointercancel", () => {
      endDrag();
      lockStageScroll();
    });
    scroller.addEventListener(
      "click",
      (event) => {
        if (moved) {
          event.preventDefault();
          event.stopPropagation();
          moved = false;
        }
      },
      true
    );
  }

  function paintVault() {
    const timeline = interactEl.querySelector(".vault-timeline");
    if (!timeline) return;
    timeline.dataset.activeEra = DATA.vaultTimeline[state.vaultIndex].id;
    timeline.querySelectorAll(".vault-node").forEach((el, i) => {
      el.classList.toggle("is-lit", i === state.vaultIndex);
    });
    centerTrack(timeline, timeline.querySelector(".vault-track"), state.vaultIndex);
    syncBodyState();
  }

  function renderVault() {
    const zones = zonePack("vault");
    const timeline = document.createElement("div");
    timeline.className = "vault-timeline";
    timeline.dataset.zone = "timeline";
    const track = document.createElement("div");
    track.className = "vault-track";
    DATA.vaultTimeline.forEach((item, index) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "vault-node" + (index === state.vaultIndex ? " is-lit" : "");
      node.dataset.era = item.id;
      node.innerHTML = "<span>" + item.year + "</span><strong>" + item.title + "</strong>";
      node.addEventListener("click", () => selectVault(index));
      track.appendChild(node);
    });
    timeline.appendChild(track);
    interactEl.appendChild(timeline);

    const left = document.createElement("button");
    left.type = "button";
    left.className = "shelf-hit shelf-hit-left";
    left.dataset.zone = "left-shelves";
    left.setAttribute("aria-label", "Previous archive era");
    placeBox(left, zones.leftShelves);
    left.addEventListener("click", () => selectVault(Math.max(0, state.vaultIndex - 1)));
    interactEl.appendChild(left);

    const right = document.createElement("button");
    right.type = "button";
    right.className = "shelf-hit shelf-hit-right";
    right.dataset.zone = "right-shelves";
    right.setAttribute("aria-label", "Next archive era");
    placeBox(right, zones.rightShelves);
    right.addEventListener("click", () =>
      selectVault(Math.min(DATA.vaultTimeline.length - 1, state.vaultIndex + 1))
    );
    interactEl.appendChild(right);

    const pedestal = document.createElement("button");
    pedestal.type = "button";
    pedestal.className = "pedestal-hit";
    pedestal.dataset.zone = "pedestal";
    pedestal.setAttribute("aria-label", "2018 pedestal drive");
    placeBox(pedestal, zones.pedestal);
    pedestal.addEventListener("click", () => selectVault(5));
    interactEl.appendChild(pedestal);

    bindCarousel(
      timeline,
      track,
      () => state.vaultIndex,
      (index) => selectVault(index),
      DATA.vaultTimeline.length
    );
    paintVault();
  }

  function selectVault(index, quiet) {
    state.vaultIndex = Math.max(0, Math.min(DATA.vaultTimeline.length - 1, index));
    paintVault();
    const item = DATA.vaultTimeline[state.vaultIndex];
    const roster = DATA.roster
      .map((person) => "<li><strong>" + person.name + "</strong> · " + person.role + "</li>")
      .join("");
    openDrawer(
      '<p class="drawer-kicker">EarDrummers Archive · ' +
        item.era +
        "</p>" +
        "<h2>" +
        item.title +
        "</h2>" +
        '<p class="drawer-meta">' +
        item.year +
        "</p>" +
        "<p>" +
        item.body +
        "</p>" +
        '<p class="drawer-kicker">Roster</p><ul class="plain-list">' +
        roster +
        "</ul>" +
        '<p class="drawer-meta">In-house: ' +
        DATA.producers.join(" · ") +
        "</p>" +
        '<p><button type="button" class="hairline-btn" data-close>Close</button></p>'
    );
    if (quiet) drawerEl.classList.add("is-quiet");
    else drawerEl.classList.remove("is-quiet");
  }

  function lookbookItems() {
    const seen = {};
    const items = [];
    DATA.products.forEach((product, index) => {
      const key = product.group || product.id;
      if (seen[key] != null) return;
      seen[key] = index;
      items.push({ product: product, index: index, key: key });
    });
    return items;
  }

  function paintShop() {
    const lookbook = interactEl.querySelector(".shop-lookbook");
    if (!lookbook) return;
    const product = DATA.products[state.shopIndex];
    lookbook.dataset.activeProduct = product.id;
    const items = lookbookItems();
    const activeKey = product.group || product.id;
    let activeCard = 0;
    lookbook.querySelectorAll(".shop-card").forEach((el, i) => {
      const lit = el.dataset.group === activeKey;
      el.classList.toggle("is-lit", lit);
      if (lit) activeCard = i;
    });
    centerTrack(lookbook, lookbook.querySelector(".shop-track"), activeCard);
    const row = interactEl.querySelector(".colorway-row");
    if (row) {
      row.innerHTML = "";
      const siblings = DATA.products
        .map((item, index) => ({ item: item, index: index }))
        .filter((entry) => (entry.item.group || entry.item.id) === activeKey);
      if (siblings.length > 1) {
        siblings.forEach((entry) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "colorway" + (entry.index === state.shopIndex ? " is-lit" : "");
          chip.dataset.product = entry.item.id;
          chip.textContent = entry.item.colorway || entry.item.detail;
          chip.addEventListener("click", () => selectProduct(entry.index));
          row.appendChild(chip);
        });
        row.hidden = false;
      } else {
        row.hidden = true;
      }
    }
    syncBodyState();
  }

  function renderProshop() {
    const zones = zonePack("proshop");
    const lookbook = document.createElement("div");
    lookbook.className = "shop-lookbook";
    lookbook.dataset.zone = "lookbook";
    const track = document.createElement("div");
    track.className = "shop-track";
    lookbookItems().forEach((entry) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "shop-card";
      card.dataset.product = entry.product.id;
      card.dataset.group = entry.key;
      card.innerHTML =
        "<span>" +
        entry.product.house +
        "</span><strong>" +
        entry.product.name +
        "</strong><em>" +
        (entry.product.colorway || entry.product.detail) +
        " · " +
        entry.product.price +
        "</em>";
      card.addEventListener("click", () => selectProduct(entry.index));
      track.appendChild(card);
    });
    lookbook.appendChild(track);
    interactEl.appendChild(lookbook);

    const colors = document.createElement("div");
    colors.className = "colorway-row";
    colors.dataset.zone = "colorways";
    interactEl.appendChild(colors);

    const counter = document.createElement("button");
    counter.type = "button";
    counter.className = "counter-hit";
    counter.dataset.zone = "counter";
    counter.setAttribute("aria-label", "Glass display counter");
    placeBox(counter, zones.counter);
    counter.addEventListener("click", () => {
      const mwm = DATA.products.findIndex((item) => item.rail === "counter");
      selectProduct(mwm < 0 ? 0 : mwm);
    });
    interactEl.appendChild(counter);

    const items = lookbookItems();
    bindCarousel(
      lookbook,
      track,
      () => {
        const product = DATA.products[state.shopIndex];
        const key = product.group || product.id;
        return Math.max(
          0,
          items.findIndex((entry) => entry.key === key)
        );
      },
      (cardIndex) => {
        const entry = items[cardIndex];
        if (entry) selectProduct(entry.index);
      },
      items.length
    );
    paintShop();
  }

  function selectProduct(index, quiet) {
    state.shopIndex = (index + DATA.products.length) % DATA.products.length;
    paintShop();
    const product = DATA.products[state.shopIndex];
    const shopHome = product.house === "MWM" ? DATA.mwmShop : DATA.madeItPro;
    openDrawer(
      '<p class="drawer-kicker">' +
        product.house +
        "</p>" +
        "<h2>" +
        product.name +
        "</h2>" +
        '<p class="drawer-meta">' +
        (product.colorway || product.detail) +
        " · " +
        product.price +
        "</p>" +
        "<p>" +
        (product.fabric ? product.fabric + ". " : "") +
        "Stay Down Til You Come Up. Atlanta, 2026.</p>" +
        '<p class="drawer-links"><a href="' +
        product.href +
        '" target="_blank" rel="noopener noreferrer">View at the shop</a>' +
        '<a href="' +
        shopHome +
        '" target="_blank" rel="noopener noreferrer">' +
        product.house +
        "</a></p>" +
        '<p><button type="button" class="hairline-btn" data-close>Close</button></p>'
    );
    if (quiet) drawerEl.classList.add("is-quiet");
    else drawerEl.classList.remove("is-quiet");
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
    if (state.scene === "board") {
      const zones = zonePack("board");
      const bank = interactEl.querySelector(".fader-bank");
      const vu = interactEl.querySelector(".vu-bridge");
      const plaques = interactEl.querySelector(".plaque-hit");
      if (bank) placeBox(bank, zones.consoleFaderBank);
      if (vu) placeBox(vu, zones.vuMeterBridge);
      if (plaques) placeBox(plaques, zones.plaqueWallRight);
    }
    if (state.scene === "vault") {
      const zones = zonePack("vault");
      const left = interactEl.querySelector(".shelf-hit-left");
      const right = interactEl.querySelector(".shelf-hit-right");
      const pedestal = interactEl.querySelector(".pedestal-hit");
      if (left) placeBox(left, zones.leftShelves);
      if (right) placeBox(right, zones.rightShelves);
      if (pedestal) placeBox(pedestal, zones.pedestal);
      paintVault();
    }
    if (state.scene === "proshop") {
      const zones = zonePack("proshop");
      const counter = interactEl.querySelector(".counter-hit");
      if (counter) placeBox(counter, zones.counter);
      paintShop();
    }
  }

  function renderSceneChrome() {
    clearLayers();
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
    if (!options.silentHistory) writeHistory(scene, Boolean(options.replace));
    const plate = plateFor(scene);
    if (!state.mobile && idleFor(scene)) {
      await engine.startIdle(idleFor(scene), plate);
    } else {
      await engine.showPlateScene(plate);
    }
    renderSceneChrome();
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
    clearLayers();
    setHint("");
    try {
      await engine.playCutscene(DATA.videos.arrival, plateFor("atrium"));
      if (token !== navToken) return;
      await settleScene("atrium", opts);
    } catch (err) {
      if (token !== navToken) return;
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
    const video = {
      board: DATA.videos.enterBoard,
      vault: DATA.videos.enterVault,
      proshop: DATA.videos.enterProshop
    }[room];
    try {
      if (state.scene === "exterior") {
        await engine.playCutscene(DATA.videos.arrival, plateFor("atrium"));
        if (token !== navToken) return;
        state.scene = "atrium";
      }
      if ((state.scene === "atrium" || state.scene === "exterior") && video) {
        await engine.playCutscene(video, plateFor(room));
      } else {
        await engine.showPlateScene(plateFor(room));
      }
      if (token !== navToken) return;
      await settleScene(room, opts);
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
      await settleScene("atrium", options);
      if (token !== navToken) return;
      return;
    }
    return enterRoom(scene, options);
  }

  function bindStageGestures() {
    let startX = 0;
    let startY = 0;
    let tracking = false;
    stage.addEventListener("pointerdown", (event) => {
      if (
        event.target.closest(
          "button, a, .drawer, .menu, .fader, .shop-lookbook, .vault-timeline, .colorway-row, .topbar, .strip"
        )
      ) {
        return;
      }
      tracking = true;
      startX = event.clientX;
      startY = event.clientY;
    });
    stage.addEventListener("pointerup", (event) => {
      if (!tracking) return;
      tracking = false;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (state.scene === "exterior" && dy < -56 && Math.abs(dy) > Math.abs(dx)) enterAtrium();
      if (["board", "vault", "proshop"].includes(state.scene) && startY < 90 && dy > 64) goTo("atrium");
      if (state.scene === "atrium" && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) enterRoom("board");
        else enterRoom("proshop");
      }
      if (state.scene === "vault" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) selectVault(Math.min(DATA.vaultTimeline.length - 1, state.vaultIndex + 1));
        else selectVault(Math.max(0, state.vaultIndex - 1));
      }
      if (state.scene === "proshop" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        const items = lookbookItems();
        const product = DATA.products[state.shopIndex];
        const key = product.group || product.id;
        const cardIndex = Math.max(
          0,
          items.findIndex((entry) => entry.key === key)
        );
        const next = dx < 0 ? Math.min(items.length - 1, cardIndex + 1) : Math.max(0, cardIndex - 1);
        if (items[next]) selectProduct(items[next].index);
      }
      lockStageScroll();
    });
  }

  function sceneFromLocation() {
    const hash = (location.hash || "").replace("#", "");
    return ["atrium", "board", "vault", "proshop"].includes(hash) ? hash : "exterior";
  }

  async function boot() {
    layoutFrame();
    const start = sceneFromLocation();
    await engine.setPlate(plateFor(start === "exterior" ? "exterior" : start));
    if (start === "exterior") await settleScene("exterior", { replace: true });
    else if (start === "atrium") await settleScene("atrium", { replace: true });
    else await settleScene(start, { replace: true });
    preload();
  }

  function preload() {
    Object.values(DATA.plates).forEach((pack) => {
      const img = new Image();
      img.src = state.mobile ? pack.mobile : pack.desktop;
    });
    Object.values(DATA.videos).forEach((src) => {
      const video = document.createElement("video");
      video.preload = "auto";
      video.muted = true;
      video.src = src;
    });
  }

  backBtn.addEventListener("click", () => {
    if (history.state && history.state.scene) {
      history.back();
      return;
    }
    if (["board", "vault", "proshop"].includes(state.scene)) goTo("atrium");
    else goTo("exterior");
  });
  menuBtn.addEventListener("click", () => {
    const open = menuEl.hidden;
    menuEl.hidden = !open;
    menuBtn.setAttribute("aria-expanded", String(open));
  });
  menuEl.addEventListener("click", (event) => {
    const go = event.target.closest("[data-go]");
    if (!go) return;
    menuEl.hidden = true;
    goTo(go.dataset.go);
  });
  stripEl.addEventListener("click", (event) => {
    const go = event.target.closest("[data-go]");
    if (!go) return;
    goTo(go.dataset.go);
  });
  muteBtn.addEventListener("click", () => {
    audio.muted = !audio.muted;
    setChrome();
  });
  drawerEl.addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) closeDrawer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!drawerEl.hidden) closeDrawer();
      else if (history.state && history.state.scene) history.back();
      else if (["board", "vault", "proshop"].includes(state.scene)) goTo("atrium");
      else if (state.scene === "atrium") goTo("exterior");
    }
    if (state.scene === "vault" && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      if (event.key === "ArrowRight") selectVault(Math.min(DATA.vaultTimeline.length - 1, state.vaultIndex + 1));
      else selectVault(Math.max(0, state.vaultIndex - 1));
    }
    if (state.scene === "proshop" && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const items = lookbookItems();
      const product = DATA.products[state.shopIndex];
      const key = product.group || product.id;
      const cardIndex = Math.max(
        0,
        items.findIndex((entry) => entry.key === key)
      );
      const next =
        event.key === "ArrowRight" ? Math.min(items.length - 1, cardIndex + 1) : Math.max(0, cardIndex - 1);
      if (items[next]) selectProduct(items[next].index);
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
  frame.addEventListener("scroll", lockStageScroll);

  bindStageGestures();
  boot();
})();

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
  const hintEl = document.getElementById("hint");
  const stripEl = document.getElementById("strip");

  const state = {
    scene: "exterior",
    mobile: false,
    transitioning: false,
    boardIndex: 5,
    vaultIndex: 6,
    shopIndex: 0,
    fader: [0.42, 0.55, 0.72, 0.48, 0.63, 0.8]
  };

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

  function layoutFrame() {
    state.mobile = isMobile();
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    const ar = state.mobile ? 9 / 16 : 16 / 9;
    let w;
    let h;
    if (vw / vh > ar) {
      h = vh;
      w = h * ar;
    } else {
      w = vw;
      h = w / ar;
    }
    frame.style.width = w + "px";
    frame.style.height = h + "px";
    document.body.dataset.viewport = state.mobile ? "mobile" : "desktop";
  }

  function setHint(text) {
    hintEl.textContent = text || "";
    hintEl.hidden = !text;
  }

  function setChrome() {
    document.body.dataset.scene = state.scene;
    const inRoom = ["board", "vault", "proshop"].includes(state.scene);
    backBtn.hidden = state.scene === "exterior";
    backBtn.textContent = inRoom ? "Back to Atrium" : "Back to 874";
    stripEl.querySelectorAll("[data-go]").forEach((btn) => {
      btn.classList.toggle("is-here", btn.dataset.go === state.scene);
    });
    if (state.scene === "exterior") setHint("Swipe up or open the door");
    else if (state.scene === "atrium") setHint("Enter a doorway");
    else if (state.scene === "board") setHint("Ride a fader");
    else if (state.scene === "vault") setHint("Swipe the archive");
    else if (state.scene === "proshop") setHint("Slide the rack");
    else setHint("");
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
    btn.style.left = box.x + "%";
    btn.style.top = box.y + "%";
    btn.style.width = box.width + "%";
    btn.style.height = box.height + "%";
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
  }

  function closeDrawer() {
    drawerEl.classList.remove("is-open");
    drawerEl.hidden = true;
    drawerEl.innerHTML = "";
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

  function renderBoard() {
    const bank = document.createElement("div");
    bank.className = "fader-bank";
    bank.dataset.zone = "console";
    DATA.boardChannels.forEach((channel, index) => {
      const col = document.createElement("button");
      col.type = "button";
      col.className = "fader" + (index === state.boardIndex ? " is-lit" : "");
      col.dataset.channel = channel.id;
      col.setAttribute("aria-label", channel.title);
      col.innerHTML = '<span class="fader-label">' + channel.label + "</span>";
      bindFader(col, index);
      bank.appendChild(col);
    });
    interactEl.appendChild(bank);

    const plaques = document.createElement("button");
    plaques.type = "button";
    plaques.className = "plaque-hit";
    plaques.dataset.zone = "plaques";
    plaques.setAttribute("aria-label", "Open catalog credits");
    plaques.addEventListener("click", () => showBoardDrawer(state.boardIndex));
    interactEl.appendChild(plaques);
  }

  function bindFader(col, index) {
    let dragging = false;
    const apply = (clientY) => {
      const rect = col.getBoundingClientRect();
      const level = 1 - Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      state.fader[index] = level;
      col.style.setProperty("--level", level);
      if (level > 0.58) {
        state.boardIndex = index;
        interactEl.querySelectorAll(".fader").forEach((el, i) => {
          el.classList.toggle("is-lit", i === index);
        });
        showBoardDrawer(index, true);
      }
    };
    col.addEventListener("pointerdown", (event) => {
      dragging = true;
      col.setPointerCapture(event.pointerId);
      apply(event.clientY);
    });
    col.addEventListener("pointermove", (event) => {
      if (dragging) apply(event.clientY);
    });
    col.addEventListener("pointerup", () => {
      dragging = false;
      showBoardDrawer(index);
    });
    col.addEventListener("click", () => {
      state.boardIndex = index;
      showBoardDrawer(index);
    });
  }

  function showBoardDrawer(index, quiet) {
    const channel = DATA.boardChannels[index];
    const rows = DATA.boardCredits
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
  }

  function renderVault() {
    const timeline = document.createElement("div");
    timeline.className = "vault-timeline";
    timeline.dataset.zone = "timeline";
    DATA.vaultTimeline.forEach((item, index) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "vault-node" + (index === state.vaultIndex ? " is-lit" : "");
      node.dataset.era = item.id;
      node.innerHTML = "<span>" + item.year + "</span><strong>" + item.title + "</strong>";
      node.addEventListener("click", () => selectVault(index));
      timeline.appendChild(node);
    });
    interactEl.appendChild(timeline);

    const left = document.createElement("button");
    left.type = "button";
    left.className = "shelf-hit shelf-hit-left";
    left.dataset.zone = "left-shelves";
    left.setAttribute("aria-label", "Left archive shelves");
    left.addEventListener("click", () => selectVault(Math.max(0, state.vaultIndex - 1)));
    interactEl.appendChild(left);

    const right = document.createElement("button");
    right.type = "button";
    right.className = "shelf-hit shelf-hit-right";
    right.dataset.zone = "right-shelves";
    right.setAttribute("aria-label", "Right archive shelves");
    right.addEventListener("click", () =>
      selectVault(Math.min(DATA.vaultTimeline.length - 1, state.vaultIndex + 1))
    );
    interactEl.appendChild(right);

    const pedestal = document.createElement("button");
    pedestal.type = "button";
    pedestal.className = "pedestal-hit";
    pedestal.dataset.zone = "pedestal";
    pedestal.setAttribute("aria-label", "2018 pedestal drive");
    pedestal.addEventListener("click", () => selectVault(5));
    interactEl.appendChild(pedestal);

    const roster = document.createElement("div");
    roster.className = "roster-line";
    roster.innerHTML = DATA.roster.map((person) => "<span>" + person.name + "</span>").join("");
    interactEl.appendChild(roster);

    interactEl.querySelectorAll(".vault-node").forEach((el, i) => {
      el.classList.toggle("is-lit", i === state.vaultIndex);
    });
    bindSwipe(timeline, (dir) => {
      if (dir === "left") selectVault(Math.min(DATA.vaultTimeline.length - 1, state.vaultIndex + 1));
      if (dir === "right") selectVault(Math.max(0, state.vaultIndex - 1));
    });
  }

  function selectVault(index, quiet) {
    state.vaultIndex = index;
    interactEl.querySelectorAll(".vault-node").forEach((el, i) => {
      el.classList.toggle("is-lit", i === index);
    });
    const item = DATA.vaultTimeline[index];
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

  function renderProshop() {
    const rail = document.createElement("div");
    rail.className = "shop-rail";
    rail.dataset.zone = "rails";
    DATA.products.forEach((product, index) => {
      const tag = document.createElement("button");
      tag.type = "button";
      tag.className = "shop-tag" + (index === state.shopIndex ? " is-lit" : "");
      tag.dataset.product = product.id;
      tag.innerHTML =
        "<span>" +
        product.house +
        "</span><strong>" +
        product.name +
        "</strong><em>" +
        product.detail +
        "</em>";
      tag.addEventListener("click", () => selectProduct(index));
      rail.appendChild(tag);
    });
    interactEl.appendChild(rail);

    const counter = document.createElement("button");
    counter.type = "button";
    counter.className = "counter-hit";
    counter.dataset.zone = "counter";
    counter.setAttribute("aria-label", "Glass display counter");
    counter.addEventListener("click", () => {
      const mwm = DATA.products.findIndex((item) => item.rail === "counter");
      selectProduct(mwm < 0 ? 0 : mwm);
    });
    interactEl.appendChild(counter);

    interactEl.querySelectorAll(".shop-tag").forEach((el, i) => {
      el.classList.toggle("is-lit", i === state.shopIndex);
    });
    bindSwipe(rail, (dir) => {
      if (dir === "left") selectProduct((state.shopIndex + 1) % DATA.products.length);
      if (dir === "right") selectProduct((state.shopIndex - 1 + DATA.products.length) % DATA.products.length);
    });
  }

  function selectProduct(index, quiet) {
    state.shopIndex = index;
    interactEl.querySelectorAll(".shop-tag").forEach((el, i) => {
      el.classList.toggle("is-lit", i === index);
    });
    const product = DATA.products[index];
    const shopHome = product.house === "MWM" ? DATA.mwmShop : DATA.madeItPro;
    openDrawer(
      '<p class="drawer-kicker">' +
        product.house +
        "</p>" +
        "<h2>" +
        product.name +
        "</h2>" +
        '<p class="drawer-meta">' +
        product.detail +
        " · " +
        product.price +
        "</p>" +
        "<p>Stay Down Til You Come Up. Atlanta, 2026.</p>" +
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

  function bindSwipe(el, onDir) {
    let x = 0;
    let y = 0;
    el.addEventListener("pointerdown", (event) => {
      x = event.clientX;
      y = event.clientY;
    });
    el.addEventListener("pointerup", (event) => {
      const dx = event.clientX - x;
      const dy = event.clientY - y;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) onDir(dx < 0 ? "left" : "right");
    });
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

  async function settleScene(scene) {
    state.scene = scene;
    location.hash = scene === "exterior" ? "" : scene;
    const plate = plateFor(scene);
    if (!state.mobile && idleFor(scene)) {
      await engine.startIdle(idleFor(scene), plate);
    } else {
      await engine.showPlateScene(plate);
    }
    renderSceneChrome();
    state.transitioning = false;
    document.body.dataset.ready = "true";
  }

  async function enterAtrium() {
    if (state.transitioning || state.scene === "atrium") return;
    state.transitioning = true;
    document.body.dataset.ready = "false";
    clearLayers();
    setHint("");
    try {
      await engine.playCutscene(DATA.videos.arrival, plateFor("atrium"));
      await settleScene("atrium");
    } catch (err) {
      await settleScene("atrium");
    }
  }

  async function enterRoom(room) {
    if (state.transitioning) return;
    if (state.scene === room) return;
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
        state.scene = "atrium";
      }
      if (state.scene === "atrium" && video) {
        await engine.playCutscene(video, plateFor(room));
      } else {
        await engine.showPlateScene(plateFor(room));
      }
      await settleScene(room);
    } catch (err) {
      await settleScene(room);
    }
  }

  async function goTo(scene) {
    if (state.transitioning) return;
    if (scene === "walkthrough") {
      window.location.href = "walkthrough/";
      return;
    }
    if (scene === state.scene) return;
    if (scene === "exterior") {
      state.transitioning = true;
      document.body.dataset.ready = "false";
      clearLayers();
      await settleScene("exterior");
      return;
    }
    if (scene === "atrium") {
      if (state.scene === "exterior") return enterAtrium();
      state.transitioning = true;
      document.body.dataset.ready = "false";
      clearLayers();
      await settleScene("atrium");
      return;
    }
    return enterRoom(scene);
  }

  function bindStageGestures() {
    let startX = 0;
    let startY = 0;
    let tracking = false;
    stage.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button, a, .drawer, .menu, .fader, .shop-rail, .vault-timeline")) return;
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
        if (dx < 0) selectProduct((state.shopIndex + 1) % DATA.products.length);
        else selectProduct((state.shopIndex - 1 + DATA.products.length) % DATA.products.length);
      }
    });
  }

  async function boot() {
    layoutFrame();
    const hash = (location.hash || "").replace("#", "");
    const start = ["atrium", "board", "vault", "proshop"].includes(hash) ? hash : "exterior";
    await engine.setPlate(plateFor(start === "exterior" ? "exterior" : start));
    if (start === "exterior") await settleScene("exterior");
    else if (start === "atrium") await settleScene("atrium");
    else await settleScene(start);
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
  drawerEl.addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) closeDrawer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!drawerEl.hidden && !drawerEl.classList.contains("is-quiet")) closeDrawer();
      else if (["board", "vault", "proshop"].includes(state.scene)) goTo("atrium");
      else if (state.scene === "atrium") goTo("exterior");
    }
  });
  window.addEventListener("resize", () => {
    const wasMobile = state.mobile;
    layoutFrame();
    if (wasMobile !== state.mobile && !state.transitioning) settleScene(state.scene);
    else renderSceneChrome();
  });

  bindStageGestures();
  boot();
})();

// Toss Up phone page.
// The box sends its own names, colors and text (from config.json on the box), so this file
// rarely needs editing. The defaults below are only shown until the box's settings arrive.
(function () {
  "use strict";

  // Public relays. The page connects to all of them at once, so it finds the box
  // whichever one the box ended up on.
  const DEFAULT_BROKERS = [
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://broker.emqx.io:8084/mqtt",
  ];
  // ?relay=wss://your-own-relay/mqtt overrides the list (for testing or a private relay)
  const relayParam = new URLSearchParams(location.search).get("relay");
  const BROKERS = relayParam ? [relayParam] : DEFAULT_BROKERS;
  const HELLO_EVERY_MS = 5000;

  const DEFAULTS = {
    box_name: "Toss Up",
    ask_names: false,
    modes: {
      jackpot: { label: "Jackpot" },
      last_one_standing: { label: "Last One Standing" },
    },
    theme: {
      lobby_bg: "#FF6FAE", lobby_text: "#1A1A1A",
      in_bg: "#FF6FAE", in_text: "#1A1A1A",
      out_bg: "#000000", out_mark: "#FFFFFF",
      winner_bg: "#F5C542", winner_text: "#1A1A1A",
      not_picked_bg: "#FF6FAE", not_picked_text: "#1A1A1A",
    },
    text: {
      join_button: "Tap to join",
      name_prompt: "Your first name",
      lobby: "You're in. Waiting for a toss…",
      waiting: "Round in progress. You're in the next one.",
      rolling: "…",
      in: "Still in",
      out: "Out",
      winner: "Winner",
      not_picked: "Not this time",
      offline: "Waiting for the box…",
      keep_awake: "Keep this screen open. If it dims, set Auto-Lock to Never.",
    },
  };

  // ---------- small helpers ----------

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const boxId = (params.get("box") || "").trim();
  const base = "tossup/" + boxId + "/";

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, val);
    } catch (e) { /* storage can be unavailable; fine */ }
    return null;
  }

  function randomId() {
    const a = "abcdefghjkmnpqrstuvwxyz23456789";
    let s = "";
    const r = (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(10)) : null;
    for (let i = 0; i < 10; i++) s += a[(r ? r[i] : Math.floor(Math.random() * 256)) % a.length];
    return s;
  }

  const myId = store("tossup-id") || randomId();
  store("tossup-id", myId);

  function merge(a, b) {
    const out = Object.assign({}, a);
    for (const k in b) {
      if (b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a[k] && typeof a[k] === "object") {
        out[k] = merge(a[k], b[k]);
      } else if (b[k] !== undefined) {
        out[k] = b[k];
      }
    }
    return out;
  }

  // ---------- state ----------

  let cfg = DEFAULTS;
  let joined = store("tossup-joined-" + boxId) === "1";
  let myName = store("tossup-name") || "";
  let lastMine = null;     // my last status, to play a sound only when it changes
  let lastSeq = null;

  // per relay: { client, online, state, stateAt }
  const links = [];

  function activeLink() {
    let best = null;
    for (const l of links) {
      if (!l.online || !l.state) continue;
      if (!best || l.stateAt > best.stateAt) best = l;
    }
    return best;
  }

  // ---------- relay ----------

  function connectAll() {
    if (!boxId || !window.mqtt) return;
    BROKERS.forEach((url) => {
      const link = { url, client: null, online: false, state: null, stateAt: 0 };
      links.push(link);
      const client = mqtt.connect(url, {
        clientId: "tossup-phone-" + myId + "-" + Math.random().toString(16).slice(2, 6),
        keepalive: 30,
        reconnectPeriod: 3000,
        connectTimeout: 8000,
        clean: true,
      });
      link.client = client;
      client.on("connect", () => {
        client.subscribe([base + "state", base + "config", base + "status"]);
        if (joined) sendHello();
      });
      client.on("message", (topic, payload) => {
        const name = topic.slice(base.length);
        const text = payload.toString();
        if (name === "status") {
          link.online = text === "online";
        } else if (name === "config") {
          try { cfg = merge(DEFAULTS, JSON.parse(text)); } catch (e) { return; }
        } else if (name === "state") {
          try { link.state = JSON.parse(text); } catch (e) { return; }
          link.stateAt = Date.now();
        }
        render();
      });
      client.on("close", () => { render(); });
    });
  }

  function publish(name, obj) {
    const msg = JSON.stringify(obj);
    links.forEach((l) => { if (l.client && l.client.connected) l.client.publish(base + name, msg); });
  }

  function sendHello() {
    publish("hello", { id: myId, name: cfg.ask_names ? myName : "" });
  }

  // ---------- keep the screen on ----------

  let wakeLock = null;
  async function keepAwake() {
    try {
      if ("wakeLock" in navigator && document.visibilityState === "visible") {
        wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch (e) { /* not allowed or not supported; the hint covers it */ }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (joined) { keepAwake(); sendHello(); }
    }
  });
  window.addEventListener("pagehide", () => { if (joined) publish("bye", { id: myId }); });

  // ---------- sound and buzz ----------

  let audio = null;
  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = audio || new AC();
      if (audio.state === "suspended") audio.resume();
      tone(0, 0.01, 0.001); // silent blip to unlock on iOS
    } catch (e) { audio = null; }
  }
  function tone(freq, dur, vol, when) {
    if (!audio) return;
    const t = audio.currentTime + (when || 0);
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = "triangle";
    o.frequency.value = freq || 440;
    g.gain.setValueAtTime(vol === undefined ? 0.25 : vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function soundWinner() {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 0.3, i * 0.12));
    if (navigator.vibrate) navigator.vibrate([80, 60, 80, 60, 240]);
  }
  function soundOut() {
    tone(196, 0.5, 0.3);
    if (navigator.vibrate) navigator.vibrate(300);
  }

  // ---------- drawing ----------

  function paint(screen, bg, fg, headline, sub, accent) {
    document.body.className = "screen-" + screen;
    const root = document.documentElement.style;
    root.setProperty("--bg", bg);
    root.setProperty("--fg", fg);
    root.setProperty("--accent", accent || cfg.theme.winner_bg);
    document.querySelector('meta[name="theme-color"]').setAttribute("content", bg);
    $("headline").textContent = headline;
    $("sub").textContent = sub || "";
  }

  function render() {
    const T = cfg.theme, X = cfg.text;
    document.title = cfg.box_name;
    $("bar-name").textContent = cfg.box_name;

    const link = activeLink();
    const st = link ? link.state : null;

    $("bar-mode").textContent = st && st.mode && cfg.modes[st.mode] ? cfg.modes[st.mode].label : "";
    $("bar-count").textContent = st ? st.players + (st.players === 1 ? " phone" : " phones") : "";

    // join button
    const showJoin = !joined;
    $("join").hidden = !showJoin;
    $("join-btn").textContent = X.join_button;
    $("name").hidden = !(showJoin && cfg.ask_names);
    $("name").placeholder = X.name_prompt;
    if (myName && !$("name").value) $("name").value = myName;
    $("hint").textContent = joined && (!st || st.phase === "lobby") ? X.keep_awake : "";

    if (!boxId) {
      paint("offline", T.lobby_bg, T.lobby_text, "No box ID", "Open this page from the card's link or QR code.");
      return;
    }
    if (!st) {
      paint("offline", T.lobby_bg, T.lobby_text, X.offline, "");
      return;
    }
    if (!joined) {
      paint("lobby", T.lobby_bg, T.lobby_text, cfg.box_name, st.players ? st.players + " in the game" : "");
      return;
    }

    const mine = st.status ? st.status[myId] : undefined;
    const names = st.names || {};
    const lastName = st.last && names[st.last.id] ? names[st.last.id] : "";
    const left = typeof st.left === "number" ? st.left + " left" : "";

    if (st.phase === "rolling" && mine !== "out") {
      paint("rolling", T.in_bg, T.in_text, X.rolling, "", T.winner_bg);
    } else if (mine === "winner") {
      paint("winner", T.winner_bg, T.winner_text, X.winner, myName || "");
    } else if (mine === "out") {
      paint("out", T.out_bg, T.out_mark, X.out, "");
    } else if (mine === "in") {
      const sub = st.last && st.last.event === "out"
        ? (lastName ? lastName + " is out · " : "") + left
        : left;
      paint("in", T.in_bg, T.in_text, X.in, sub);
    } else if (mine === "not_picked") {
      paint("not_picked", T.not_picked_bg, T.not_picked_text, X.not_picked, lastName ? lastName + " won" : "");
    } else {
      const midRound = st.mode === "last_one_standing" && (st.phase === "result" || st.phase === "rolling");
      paint("lobby", T.lobby_bg, T.lobby_text, midRound ? X.waiting : X.lobby, "");
    }

    // sounds only when my status changes because of a new result
    if (st.seq !== lastSeq) {
      if (lastSeq !== null && mine !== lastMine && st.phase !== "rolling") {
        if (mine === "winner") soundWinner();
        else if (mine === "out") soundOut();
      }
      lastSeq = st.seq;
      lastMine = st.phase === "rolling" ? lastMine : mine;
    }
  }

  // ---------- join ----------

  $("join-btn").addEventListener("click", () => {
    if (cfg.ask_names) {
      myName = ($("name").value || "").trim().slice(0, 20);
      if (!myName) { $("name").focus(); return; }
      store("tossup-name", myName);
    }
    unlockAudio();
    keepAwake();
    joined = true;
    store("tossup-joined-" + boxId, "1");
    sendHello();
    render();
  });

  // returning visitors who already joined still need one tap for sound/keep-awake
  document.addEventListener("click", () => { if (joined) { unlockAudio(); keepAwake(); } }, { once: true });

  setInterval(() => { if (joined) sendHello(); }, HELLO_EVERY_MS);

  render();
  connectAll();
})();

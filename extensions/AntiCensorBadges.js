// Reuse Spotify's own Explicit tag wherever it is present.
(function () {
  "use strict";
  if (window.__AC_BADGES) return;
  window.__AC_BADGES = 1;

  const TITLE = '.main-trackList-rowMainContentTitle,[class*="legacy-list-row-title"],[data-testid="tracklist-row-title"]';
  const SUB = '.main-trackList-rowMainContentSubTitle,[class*="legacy-list-row-details"],[data-testid="tracklist-row-subtitle"]';
  const ROW = '.main-trackList-trackListRow,[role="row"],[data-encore-id="listRow"],[data-testid="tracklist-row"],li[data-uri^="spotify:track:"]';
  const PLAYER = '[data-testid="now-playing-widget-v2"],[data-testid="now-playing-widget"],.main-nowPlayingWidget-container,.main-nowPlayingView-container,.main-nowPlayingView';
  const ICON = '[data-encore-id="tagIcon"],[data-encore-id="tag"],[data-testid*="explicit" i],[class*="explicit" i],[aria-label*="explicit" i],[aria-label*="ненорматив" i],[aria-label*="нецензур" i],[title="Explicit" i]';
  const OWN = "[data-ac-explicit]", FAKE = "[data-ac-added-e]";
  const LINK = 'a[href*="/track/"]';

  let byName = null;
  let indexedList = null;
  let dbIds = null;
  let dbTs = 0;

  function norm(s) {
    return (s || "").toLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{Nd}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function indexReady() {
    const list = window.__AC_INDEX;
    if (!Array.isArray(list) || !list.length) return false;
    if (byName && indexedList === list) return true;
    indexedList = list;
    byName = new Map();
    for (const r of list) {
      const title = norm(r.t);
      if (!byName.has(title)) byName.set(title, []);
      byName.get(title).push(r);
    }
    return true;
  }

  function dbReady() {
    if (dbIds && Date.now() - dbTs < 3000) return dbIds;
    dbTs = Date.now();
    dbIds = new Set();
    try {
      const raw = localStorage.getItem("anticensor_db_cache");
      const parsed = raw && JSON.parse(raw);
      const tracks = parsed && parsed.data && !Array.isArray(parsed.data) && parsed.data.tracks;
      if (tracks) for (const k of Object.keys(tracks)) for (const s of k.split(",")) dbIds.add(s.trim());
    } catch (e) { /* кэш может отсутствовать */ }
    return dbIds;
  }

  function hasReplacement(id, title, artists, durationMs) {
    if (window.__AC_LOOKUP) return !!window.__AC_LOOKUP(id,title,artists,durationMs);
    if (id && dbReady().has(id)) return true;
    const hits = indexReady() && byName.get(norm(title));
    const matches=(hits||[]).filter(r=>r.a.some(a=>artists.some(x=>norm(x)===norm(a))));
    return new Set(matches.map(r=>r.u)).size===1;
  }

  function trackId(value) {
    return /(?:spotify:track:|\/track\/)([A-Za-z0-9]{22})(?![A-Za-z0-9])/.exec(value)?.[1];
  }
  function rowId(scope, title) {
    const direct = trackId(scope.dataset.uri) || trackId(scope.querySelector(LINK)?.href) ||
      trackId(scope.querySelector('[data-uri^="spotify:track:"]')?.dataset.uri);
    if (direct) return direct;
    // Do not walk the React owner tree. Virtual rows can be reused for a different song.
    function fromProps(obj, depth) {
      if (!obj || depth>5 || typeof obj!=="object") return;
      const id = trackId(obj.uri) || trackId(obj["data-uri"]) || trackId(obj.href);
      if (id) return id;
      for (const key of Array.isArray(obj) ? [0,1,2] : ["track","item","props","children"]) {
        const found = fromProps(obj[key],depth+1);
        if (found) return found;
      }
    }
    for (let node=title;node;node=node.parentElement) {
      const key = Object.keys(node).find(k=>k.startsWith("__reactProps"));
      const id = key && fromProps(node[key],0);
      if (id || node===scope) return id;
    }
  }

  function explicit(node) {
    const text = node.textContent.trim();
    if (/^[EЕ]$/i.test(text)) return true;
    const labels = [node.dataset.testid,node.getAttribute("class"),node.getAttribute("aria-label"),node.title].join(" ");
    return /explicit|нецензур|ненорматив/i.test(labels) &&
      (!text || /^explicit$/i.test(text) || !!node.querySelector("svg"));
  }
  function paint(scope, host, state) {
    const icons = state ? [...scope.querySelectorAll(ICON)].filter(explicit) : [];
    // Some releases nest an aria-labelled span and an SVG inside a tag.
    const native = icons.filter(node=>!icons.some(parent=>parent!==node && parent.contains(node)));
    for (const old of scope.querySelectorAll(OWN)) {
      if (!native.includes(old)) {
        old.removeAttribute("data-ac-explicit");
        old.removeAttribute("data-ac-svg");
      }
    }
    for (const node of native) {
      node.dataset.acExplicit=state;
      node.toggleAttribute("data-ac-svg",node.matches("svg") || !!node.querySelector("svg"));
    }
    let added=scope.querySelector(FAKE);
    if (!state || native.length || !host) { added?.remove(); return; }
    if (!added) {
      added=document.createElement("span");
      added.textContent="E";
      added.title="Есть версия без цензуры";
    }
    added.dataset.acAddedE=state;
    if (added.parentElement!==host || added!==host.firstChild) host.prepend(added);
  }

  function mark(scope) {
    if (!scope?.isConnected || scope.closest(PLAYER)) return;
    const title = scope.querySelector(TITLE) || scope.querySelector(LINK);
    if (!title) return paint(scope,null,null);
    const sub = scope.querySelector(SUB);
    const artists = [...(sub||scope).querySelectorAll('a[href*="/artist/"]')].map(a=>a.textContent.trim()).filter(Boolean);
    if (!artists.length && sub) {
      const copy=sub.cloneNode(true);
      for (const n of copy.querySelectorAll(ICON+","+FAKE)) if (n.matches(FAKE) || explicit(n)) n.remove();
      const credit=copy.textContent.split(/[•·‧∙⋅]/).pop().trim().replace(/^(?:Explicit|Song|Трек),\s*/i,"");
      if (credit) artists.push(credit);
    }
    const duration=scope.querySelector('[data-testid="duration"],.main-trackList-rowDuration')?.textContent.trim().match(/^(\d+):(\d\d)$/);
    const ms=duration && (Number(duration[1])*60+Number(duration[2]))*1000;
    const available=hasReplacement(rowId(scope,title),title.textContent.trim(),artists,ms);
    paint(scope,sub,available?"available":null);
  }

  function markPlayer() {
    const item=window.Spicetify?.Player?.data?.item;
    const id=trackId(item?.uri);
    const available=id && hasReplacement(id,item.name,(item.artists||[]).map(a=>a?.name||a),item.duration?.milliseconds||item.durationMs||item.duration_ms||item.duration);
    const state=available ? (window.__AC_M?.().ses?"live":"available") : null;
    for (const root of document.querySelectorAll(PLAYER)) {
      if (root.querySelector(PLAYER)) continue;
      const title=root.querySelector('.main-trackInfo-name,[data-testid="context-item-info-title"]');
      const sub=root.querySelector('.main-trackInfo-artists,[data-testid="context-item-info-artist"]');
      const host=sub?.matches("a") ? sub.parentElement : sub || title?.parentElement;
      const box=title?.closest('.main-trackInfo-container,[data-testid="context-item-info"]') || root;
      paint(box,host && box.contains(host) ? host : null,state);
    }
  }

  function start() {
    const style=document.createElement("style");
    style.id="ac-badge-style";
    style.textContent=`
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit]{--ac-e:var(--ac-native-e,#ff6175);opacity:1!important}
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit="live"]{--ac-e:var(--ac-native-live,#1ed760)}
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit]:not([data-ac-svg]){background:var(--ac-e)!important;color:#000!important;border:0!important;box-shadow:none!important}
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit]:not([data-ac-svg]) *{background:transparent!important;color:#000!important}
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit][data-ac-svg],
      body:not([data-ac-show-badge-outline="0"]) [data-ac-explicit][data-ac-svg] :is(svg,path,use){color:var(--ac-e)!important;fill:var(--ac-e)!important;background:transparent!important}
      [data-ac-added-e]{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:14px;height:14px;border-radius:2px;background:var(--ac-added-e,#ff6175);color:#000!important;font:700 10px/1 Arial,sans-serif;vertical-align:middle;margin-inline-end:4px;flex:none;user-select:none}
      [data-ac-added-e="live"]{background:var(--ac-added-live,#1ed760)}
      body[data-ac-show-fake-e="0"] [data-ac-added-e]{display:none}
    `;
    document.head.appendChild(style);
    const queue=new Set();
    function collect(node) {
      const scope=node.closest(ROW) || node.closest(TITLE)?.parentElement;
      if (scope) queue.add(scope);
    }
    function scan(root) {
      for (const title of root.querySelectorAll(TITLE+","+LINK)) collect(title);
    }
    let timer;
    function flush() {
      timer=0;
      const batch=[...queue];
      queue.clear();
      for (const scope of batch) mark(scope);
      markPlayer();
    }
    function refresh() { scan(document); flush(); }
    new MutationObserver(records=>{
      for (const record of records) {
        const el=record.target.nodeType===1 ? record.target : record.target.parentElement;
        if (!el) continue;
        collect(el);
        for (const node of record.addedNodes) {
          if (node.nodeType!==1 || node.matches(FAKE)) continue;
          if (node.matches(TITLE+","+LINK)) collect(node);
          if (node.childElementCount) scan(node);
        }
      }
      if (queue.size && !timer) timer=setTimeout(flush,90);
    }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:["data-uri","href","aria-label","data-testid","data-encore-id"]});
    window.addEventListener("anticensor:index-changed",refresh);
    window.addEventListener("anticensor:recognition",refresh);
    window.addEventListener("anticensor:playback",markPlayer);
    refresh();
    let db=window.__AC_DB;
    setInterval(()=>{
      if (db!==window.__AC_DB) { db=window.__AC_DB; refresh(); }
      else markPlayer();
    },1000);
  }
  if (document.readyState==="loading") document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();
})();

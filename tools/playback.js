// Spotify owns the timeline. Keep its stream audible until the second source
// is playing at the right position and Spotify confirms the mute.
var acAutomatic = localStorage.getItem("ac_mode") !== "spotify";
var acFinished = null, acPlayingUrl = null, acState = "Spotify", acIssue = "", acOffset = 0, acTrackId = null;
function acPosition() {
  return Spicetify.Player.getProgress()/1000 + acOffset/1000;
}
function acDispose(audio) {
  if (!audio || audio.native) return;
  audio.muted = true;
  audio.pause();
  audio.removeAttribute("src");
  audio.replaceChildren();
  audio.load();
  audio.remove();
}
function acAudio(url) {
  const audio = document.createElement("audio");
  audio.preload = "auto";
  audio.hidden = true;
  audio.muted = true;
  audio.src = url;
  document.body.appendChild(audio);
  return audio;
}
function acQueueItem() {
  const data=Spicetify.Player.data;
  const unwrap=x=>x?.contextTrack || x?.track || x;
  const listed=acTrackInfo(unwrap(data?.nextItems?.[0]));
  let queue;
  try { queue=Spicetify.Queue; } catch { return listed; }
  const current=unwrap(queue?.track)?.uri;
  if (current && current!==data?.item?.uri) return listed;
  const queued=acTrackInfo(unwrap(queue?.nextTracks?.[0]));
  if (!queued?.uri) return listed;
  if (listed?.uri===queued.uri) return acSupplement(listed,queued);
  return queued;
}
function acPreload() {
  const item=acSupplement(acQueueItem(),acUpcoming);
  acUpcoming=item;
  const id=item && f(item.uri || "");
  const url=acAutomatic && id && !isNoSwap(id) && LA(item,id);
  if (acSignal) {
    const before=acNextKey;
    acNextKey=acSource(url);
    // Standby commands do not open the audio device. A paused track keeps
    // its decoded buffer, including across long pauses, until explicit release.
    if (r?.native && r.suspended) acStopSignal(r.source);
    else if (!r && (acNextKey!=="-" || before!==acNextKey)) acStopSignal(acNextKey);
    return;
  }
  if (s && m===url) return;
  acDispose(s);
  s = m = null;
  if (url) {
    s = acAudio(url);
    s.dataset.acPreload = "1";
    m = url;
  }
}
function acOriginal() {
  if (r) r.muted = true;
  if (!SES) return;
  SES = null;
  try { J(); } catch (e) { console.warn("[AntiCensor] Volume UI",e); }
  if (r?.native && !USER_MUTED) {
    LMUT=Date.now();
    const restore=++VGEN;
    try { Spicetify.Player.setVolume(u); } catch { volTo(u,5); }
    // A delayed mute acknowledgement can arrive after a seek or a pause.
    setTimeout(()=>{
      if (restore===VGEN && !SES && !USER_MUTED && isMuted()) volTo(u,3);
    },350);
  } else if (!USER_MUTED) volTo(u, 5);
  else setNative(true);
}
function release(preserveRetry=false) {
  if (!preserveRetry && !acRetryLaunching) acCancelRetry();
  ++GEN;
  clearTimeout(ST);
  if (c) c();
  c = null;
  acOriginal();
  acDispose(r);
  r = null;
  acPlayingUrl = null;
  acFinished = null;
  acState = "Spotify";
  acIssue = "";
  paintSwap();
  paintTrackToggle();
}
function toggleSwap() {
  if (r) return release();
  const url = swapUrl();
  if (url && !isNoSwap(v())) x(url);
}
function x(url, useTimerOnce=false) {
  release();
  const id = v(), gen = GEN, player = Spicetify.Player;
  if (!id || !url || isNoSwap(id) || isKnownNoReplace(id)) return;
  acPlayingUrl=url;
  if (acSignal && !useTimerOnce) return acStartSignal(url,id);
  if (s && m===url && !s.error) {
    r=s;
    s=m=null;
    delete r.dataset.acPreload;
  } else r = acAudio(url);
  const audio = r;
  audio.dataset.acReplacement = "1";
  acState = "Загрузка";
  let playing = false, retried = false, starting = false, muteStart = 0, confirmTimer;
  let deadline = Date.now()+15000;
  const live = () => gen===GEN && r===audio;
  function fail() {
    if (!live()) return;
    release();
    acState = "Замена недоступна";
  }
  function wait() {
    if (!live()) return;
    clearTimeout(confirmTimer);
    if (acState==="Подмена") deadline=Date.now()+15000;
    playing=false;
    muteStart=0;
    acOriginal();
    acState="Синхронизация";
  }
  function error() {
    if (!live()) return;
    if (retried || audio.error?.code!==4 || !/^https:\/\/raw\.githubusercontent\.com\//i.test(url)) return fail();
    // Some extensionless AAC files need an explicit container type.
    retried=true;
    wait();
    const source=document.createElement("source");
    source.src=url;
    source.type="audio/mp4";
    source.addEventListener("error",fail,{once:true});
    audio.removeAttribute("src");
    audio.replaceChildren(source);
    audio.load();
  }
  function tick() {
    if (!live()) return;
    try {
      if (v()!==id) return release();
      const position=acPosition();
      if (!player.isPlaying() || player.data?.isBuffering || position<0) {
        if (!audio.paused) audio.pause();
        wait();
        deadline=Date.now()+15000;
        acState=position<0 ? "Ожидание" : "Пауза";
        return;
      }
      if (acState!=="Подмена" && Date.now()>deadline) return fail();
      if (audio.readyState<1) return;
      if (Number.isFinite(audio.duration) && position>=audio.duration) return release();
      const drift=audio.currentTime-position;
      if (!audio.seeking && Math.abs(drift)>.32) {
        wait();
        audio.playbackRate=1;
        audio.currentTime=position;
        return;
      }
      if (audio.seeking || audio.readyState<3) return wait();
      if (audio.paused && !starting) {
        starting=true;
        audio.play().catch(err=>{
          if (err.name!=="AbortError" && player.isPlaying()) fail();
        }).finally(()=>{starting=false});
        return;
      }
      if (!playing || audio.paused) return;
      audio.playbackRate = Math.abs(drift)<.045 ? 1 : 1-Math.max(-.04,Math.min(.04,drift*.25));
      if (!SES) {
        if (Math.abs(drift)>.12) {
          wait();
          audio.currentTime=position;
          return;
        }
        const level=player.getVolume();
        if (level>0) u=level;
        if (Date.now()-LMUT>600) USER_MUTED=isMuted();
        ++VGEN;
        SES={userMuted:!!USER_MUTED,manual:false,base:u,lastVol:u};
        muteStart=Date.now();
        if (!setNative(true)) return fail();
      }
      if (!isMuted()) {
        audio.muted=true;
        if (Date.now()-muteStart>900) return fail();
        if (Date.now()-LMUT>250) setNative(true);
        clearTimeout(confirmTimer);
        confirmTimer=setTimeout(tick,16);
        return;
      }
      if (acState!=="Подмена") {
        setRepAudioVolume(u);
        audio.muted=!!USER_MUTED;
        document.body.classList.add("anticensor-replaced");
        _r(3);
        repPaint(USER_MUTED?0:u);
        acState="Подмена";
        paintSwap();
      }
    } catch (e) {
      console.warn("[AntiCensor] Playback",e);
      fail();
    }
  }
  function started() {
    if (!live()) return;
    playing=true;
    tick();
  }
  function resumed() {
    if (live() && !playing && !audio.paused && !audio.seeking && audio.readyState>=3) started();
  }
  const events={playing:started,waiting:wait,seeking:wait,canplay:tick,timeupdate:resumed,ended:()=>{if (live()) {release();if (player.getProgress()>=2000) acFinished=id}},error};
  for (const [name,fn] of Object.entries(events)) audio.addEventListener(name,fn);
  player.addEventListener("onplaypause",tick);
  const timer=setInterval(tick,120);
  c=()=>{
    clearTimeout(confirmTimer);
    clearInterval(timer);
    player.removeEventListener("onplaypause",tick);
    for (const [name,fn] of Object.entries(events)) audio.removeEventListener(name,fn);
  };
  tick();
}
function V() {
  let trackUid="", queueRevision, nextUri, refreshed=0;
  let lastInfo="", lastMatch=null;
  function recognize(id,initial=false) {
    const info=acPlayerInfo(), signature=JSON.stringify(info);
    if (!initial && signature===lastInfo) return;
    lastInfo=signature;
    acRemember(id,info);
    const previous=lastMatch;
    lastMatch=id && LA(info,id);
    window.dispatchEvent(new Event("anticensor:recognition"));
    if (!initial && previous===lastMatch) return;
    // Late metadata can disambiguate a track. A manual stop must stay stopped.
    const start=initial || !!r || (!previous && !acIssue && !acFinished);
    if (r && acPlayingUrl!==lastMatch) release();
    if (start && !r && lastMatch && acAutomatic && !isNoSwap(id)) x(lastMatch);
  }
  function change(force=false) {
    const id=v(), uid=Spicetify.Player.data?.item?.uid || "";
    const repeated=acFinished && acFinished===id && Spicetify.Player.getProgress()<2000;
    if (force!==true && id && id===acTrackId && !repeated && !(trackUid && uid && uid!==trackUid)) {
      if (uid) trackUid=uid;
      if (lastInfo) recognize(id);
      return;
    }
    release();
    lastInfo="";
    acTrackId=id;
    trackUid=uid;
    acOffset=Math.max(-5000,Math.min(5000,Number(localStorage.getItem("ac_offset_"+acTrackId))||0));
    const gen=GEN;
    ST=setTimeout(()=>{
      if (gen!==GEN || id!==v()) return;
      recognize(id,true);
      acPreload();
    },acSignal?0:60);
  }
  window.addEventListener("anticensor:index-changed",()=>{
    const url=swapUrl();
    lastMatch=url;
    acRemember(v(),acPlayerInfo());
    if (r && acPlayingUrl!==url) release();
    if (!r && url && acAutomatic && !acIssue) change(true);
    else acPreload();
  });
  window.addEventListener("anticensor:preference-changed",acPreload);
  setInterval(()=>{
    const uid=Spicetify.Player.data?.item?.uid;
    if (acTrackId!==v() || (uid && trackUid && uid!==trackUid) ||
        (acFinished && Spicetify.Player.getProgress()<2000)) return change();
    if (lastInfo && acTrackId) recognize(acTrackId);
    let rev;
    try { rev=Spicetify.Queue?.queueRevision; } catch {}
    const uri=acQueueItem()?.uri;
    if (rev!==queueRevision || uri!==nextUri || performance.now()-refreshed>=3000) {
      queueRevision=rev;
      nextUri=uri;
      refreshed=performance.now();
      acPreload();
    }
  },400);
  window.addEventListener("pagehide",()=>{release();acDispose(s);s=m=null;});
  try { if (Spicetify.Menu?.Item) new Spicetify.Menu.Item("AntiCensor",false,acOpenPlayer).register(); }
  catch (e) { console.warn("[AntiCensor] Menu unavailable",e); }
  return change;
}

function acOpenPlayer() {
  const modal=Spicetify.PopupModal;
  if (!modal?.display) return toggleAcSettings();
  const panel=document.createElement("section");
  panel.className="ac-player";
  panel.innerHTML=`
    <style>
      .ac-player{font:inherit;color:var(--spice-text,#fff);padding:0 0 8px;min-width:0}
      .ac-player .ac-song{display:flex;align-items:center;gap:14px;padding:4px 0 20px}
      .ac-player .ac-art{width:64px;height:64px;border-radius:6px;object-fit:cover;flex:none}
      .ac-player .ac-info{min-width:0;flex:1}
      .ac-player .ac-song{border-bottom:1px solid #ffffff1a;margin-bottom:8px}
      .ac-player .ac-song .ac-mark{flex:none;color:#121212;background:#ff6175;border-radius:3px;font-size:11px;font-weight:800;padding:1px 5px}
      .ac-player .ac-song .ac-mark[data-live="true"]{background:#1ed760}
      .ac-player .ac-issue{background:#ffffff0d;border-radius:8px;padding:12px 16px;font-size:13px;line-height:1.45;margin:12px 0}
      .ac-player .ac-issue button{display:block;color:var(--spice-button-active,#1ed760);padding:8px 0 0}
      .ac-player .ac-issue button:hover{text-decoration:underline}
      .ac-player .ac-choice:hover:not(:disabled){color:var(--spice-button-active,#1ed760)}
      .ac-player [hidden]{display:none!important}
      .ac-player strong,.ac-player small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .ac-player strong{font-size:16px}
      .ac-player small{font-size:14px;color:var(--spice-subtext,#b3b3b3);margin-top:3px}
      .ac-player output{display:block;margin-top:5px;font-size:13px;font-weight:700;color:var(--spice-subtext,#b3b3b3)}
      .ac-player output[data-live="true"]{color:var(--spice-button-active,#1ed760)}
      .ac-player button{font:inherit;font-weight:700;color:inherit;cursor:pointer;background:transparent;border:0}
      .ac-player button:disabled{opacity:.45;cursor:default}
      .ac-player button:focus-visible{outline:2px solid currentColor;outline-offset:3px}
      .ac-player .ac-choice{display:flex;align-items:center;justify-content:space-between;width:100%;padding:14px 0;font-size:15px;text-align:left}
      .ac-player .ac-choice::after{content:"";flex:none;width:32px;height:16px;border-radius:16px;background:radial-gradient(circle at 8px center,#121212 5px,transparent 6px),#878787}
      .ac-player .ac-choice[aria-checked="true"]::after{background:radial-gradient(circle at 24px center,#121212 5px,transparent 6px),var(--spice-button-active,#1ed760)}
      .ac-player details{border-top:1px solid #ffffff1a;font-size:14px}
      .ac-player summary{cursor:pointer;padding:12px 0;font-weight:700}
      .ac-player details button:not(.ac-choice){padding:8px 0 12px;color:var(--spice-button-active,#1ed760)}
      .ac-player details button:not(.ac-choice):hover:not(:disabled){text-decoration:underline}
      .ac-player .ac-list{max-height:160px;overflow:auto}
      .ac-player .ac-list label{display:flex;align-items:center;gap:12px;cursor:pointer;padding:8px;overflow-wrap:anywhere}
      .ac-player .ac-list label:hover{background:#ffffff10;border-radius:4px}
      .ac-player .ac-list input{flex:none;min-width:16px;width:16px;height:16px}
      .ac-player .ac-time{display:flex;align-items:center;gap:12px;padding:14px 0;border-top:1px solid #ffffff20;font-size:14px}
      .ac-player input{min-width:55px;flex:1;accent-color:var(--spice-button-active,#1ed760)}
      .ac-player .ac-time button{min-width:76px;text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
      .ac-player .ac-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:18px}
      .ac-player .ac-actions button{border-radius:24px;padding:12px 16px;font-size:14px}
      .ac-player .ac-actions button:hover:not(:disabled){transform:scale(1.03)}
      .ac-player .ac-actions .ac-switch{background:var(--spice-button-active,#1ed760);color:var(--spice-main,#121212);padding-inline:22px}
    </style>
    <div class="ac-song"><img class="ac-art" alt="" hidden><div class="ac-info">
      <strong></strong><small></small><output aria-live="polite"></output>
    </div><span class="ac-mark" title="Есть версия без цензуры" hidden>E</span></div>
    <div class="ac-issue" hidden><span></span>
      <button>Включить по таймеру для этого трека</button></div>
    <button class="ac-choice ac-signal" role="switch">Синхронизация по звуку</button>
    <button class="ac-choice ac-auto" role="switch">Автоподмена</button>
    <button class="ac-choice ac-skip" role="switch">Всегда слушать оригинал этого трека</button>
    <div class="ac-time"><label for="ac-offset">Сдвиг</label>
      <input id="ac-offset" type="range" min="-5000" max="5000" step="50">
      <button title="Сбросить сдвиг" aria-label="Сбросить сдвиг"></button></div>
    <details class="ac-exclusions" hidden><summary></summary><div class="ac-list"></div>
      <button class="ac-restore" disabled>Убрать выбранные из исключений</button></details>
    <details class="ac-library"><summary></summary>
      <button class="ac-refresh">Проверить обновления каталога</button>
      <button class="ac-choice ac-disk" role="switch">Кэш замен на диске · до 256 МБ</button>
      <button class="ac-clear">Очистить кэш замен</button>
    </details>
    <div class="ac-actions"><button>Настройки</button><button class="ac-switch"></button></div>`;
  const el=sel=>panel.querySelector(sel);
  const automatic=el(".ac-auto"), skip=el(".ac-skip"), offset=el("#ac-offset"), reset=el(".ac-time button");
  const swap=el(".ac-switch"), status=el("output");
  const exclusions=el(".ac-exclusions"), list=el(".ac-list"), restore=el(".ac-restore");
  const disk=el(".ac-disk"), clear=el(".ac-clear");
  disk.hidden=clear.hidden=!acPaired;
  let previousIds="";
  function paintLibrary() {
    disk.setAttribute("aria-checked",String(acDiskCache));
    const tracks=noSwapTracks(), ids=[...tracks].join(",");
    const count="Треков в каталоге · "+MI.length;
    if (el(".ac-library summary").textContent!==count) el(".ac-library summary").textContent=count;
    exclusions.hidden=!tracks.size;
    if (previousIds===ids) return;
    previousIds=ids;
    el(".ac-exclusions summary").textContent="Исключения · "+tracks.size;
    const names=acExclusionNames();
    const rows=[...tracks].map(id=>{
      const match=spotifyMatchRows.get(id);
      const caption=names[id] || [match?.spotify_title,match?.artists?.join(", ")].filter(Boolean).join(" · ") || id;
      return {id,caption};
    }).sort((a,b)=>a.caption.localeCompare(b.caption,"ru"));
    list.replaceChildren();
    for (const {id,caption} of rows) {
      const row=document.createElement("label"), box=document.createElement("input");
      box.type="checkbox";
      box.value=id;
      row.append(box,document.createTextNode(caption));
      list.append(row);
    }
    restore.disabled=true;
  }
  list.onchange=()=>{restore.disabled=!list.querySelector("input:checked")};
  restore.onclick=()=>{
    const selected=[...list.querySelectorAll("input:checked")];
    if (!selected.length || !confirm("Убрать из исключений выбранные треки ("+selected.length+")?")) return;
    const tracks=noSwapTracks();
    for (const box of selected) tracks.delete(box.value);
    acSaveExclusions(tracks);
    paint();
  };
  disk.onclick=()=>{
    localStorage.setItem("ac_disk_cache",acDiskCache?"off":"on");
    acDiskCache=!acDiskCache;
    paintLibrary();
  };
  clear.onclick=async()=>{
    clear.disabled=true;
    try {
      if (await acPost([acPair,"clear-cache"])!=="queued") throw Error();
      Spicetify.showNotification("Очистка кэша замен запущена");
    } catch { Spicetify.showNotification("Модуль Windows недоступен"); }
    finally { clear.disabled=false; }
  };
  const refresh=el(".ac-refresh");
  refresh.onclick=async()=>{
    refresh.disabled=true;
    refresh.textContent="Проверка…";
    try {
      const result=await window.__AC_INDEX_UPDATER.check();
      const labels={"up to date":"Каталог актуален","updated automatically":"Каталог обновлён",
        "update available":"Доступно обновление","update dismissed":"Обновление отложено"};
      Spicetify.showNotification(labels[result?.status] || "Не удалось обновить каталог");
      if (result?.status==="update available") modal.hide();
    } finally { refresh.disabled=false; refresh.textContent="Проверить обновления каталога"; }
  };
  const signal=el(".ac-signal");
  const issue=el(".ac-issue"), mark=el(".ac-mark");
  el(".ac-issue button").onclick=()=>{
    if (acIssue && !isNoSwap(v())) x(swapUrl(),true);
    paint();
  };
  signal.style.display=acPaired?"flex":"none";
  signal.onclick=()=>{
    release();
    if (acSignal) acStopSignal();
    acDispose(s);s=m=null;
    acSignal=!acSignal;
    localStorage.setItem("ac_engine",acSignal?"signal":"compat");
    acPreload();
    const url=acAutomatic && !isNoSwap(v()) && swapUrl();
    if (url) x(url);
    paint();
  };
  function paint() {
    paintLibrary();
    const item=Spicetify.Player.data?.item, id=v(), excluded=isNoSwap(id);
    const available=!!(id && swapUrl());
    const art=el("img");
    const image=item?.images?.[0]?.url || item?.album?.images?.[0]?.url;
    const cover=image?.replace(/^spotify:image:/,"https://i.scdn.co/image/");
    art.hidden=!cover;
    if (cover && art.getAttribute("src")!==cover) art.src=cover;
    const info=acPlayerInfo();
    const name=info?.name || "Ничего не играет";
    const artists=info?.artists.join(", ") || "";
    if (el("strong").textContent!==name) el("strong").textContent=name;
    if (el("small").textContent!==artists) el("small").textContent=artists;
    const state=excluded ? "В исключениях" : !available ? "Нет замены" : acState;
    const timerOnce=acSignal && r && !r.native;
    const remaining=r?.deadline && Math.ceil((r.deadline-performance.now())/1000);
    const label=timerOnce ? state+" · по таймеру" :
      remaining>0 && !excluded && available ? state+" · до "+remaining+" с" : state;
    if (status.textContent!==label) status.textContent=label;
    mark.hidden=!available || excluded;
    mark.dataset.live=String(state==="Подмена");
    issue.hidden=!acIssue || !available || excluded;
    if (!issue.hidden) {
      const hint=acRetryTimer ? "Играет оригинал Spotify. AntiCensor автоматически повторит попытку; проверь устройство вывода и громкость." :
        acIssue==="offline" ? "Запусти AntiCensorSync или переустанови мод." :
        ["no-session","no-samples","silent","capture-error","muted"].includes(acIssue)
        ? "Проверь громкость Spotify и выбери основной выход Windows на этом ПК."
        : "Играет оригинал Spotify. Можно повторить попытку или вручную подобрать сдвиг.";
      if (el(".ac-issue span").textContent!==hint) el(".ac-issue span").textContent=hint;
    }
    status.dataset.live=String(state==="Подмена");
    signal.setAttribute("aria-checked",String(acSignal));
    el(".ac-time").style.display=acSignal && !timerOnce?"none":"flex";
    automatic.setAttribute("aria-checked",String(acAutomatic));
    skip.setAttribute("aria-checked",String(excluded));
    skip.disabled=!id;
    swap.disabled=!available || excluded;
    swap.textContent=r ? (state==="Подмена" ? "Вернуть оригинал" : "Отменить") : acIssue ? "Повторить сейчас" : "Включить замену";
    offset.disabled=reset.disabled=!available || excluded;
    offset.value=String(acOffset);
    reset.textContent=(acOffset>0?"+":"")+acOffset+" мс";
  }
  automatic.onclick=()=>{
    acAutomatic=!acAutomatic;
    localStorage.setItem("ac_mode",acAutomatic?"auto":"spotify");
    const url=acAutomatic && !isNoSwap(v()) && swapUrl();
    if (url) x(url); else release();
    acPreload();
    paint();
  };
  skip.onclick=()=>{setNoSwap(v(),!isNoSwap(v()));paint()};
  swap.onclick=()=>{toggleSwap();paint()};
  offset.oninput=()=>{
    acOffset=Number(offset.value);
    paint();
  };
  offset.onchange=()=>{
    if (v() && v()===acTrackId) localStorage.setItem("ac_offset_"+v(),String(acOffset));
    if (r?.readyState && acPosition()>=0) r.currentTime=acPosition();
  };
  reset.onclick=()=>{offset.value="0";offset.oninput();offset.onchange()};
  el(".ac-actions button").onclick=()=>{modal.hide();if (!acSettingsPopup()) toggleAcSettings()};
  paint();
  modal.display({title:"AntiCensor",content:panel});
  const timer=setInterval(()=>{if (panel.isConnected) paint();else clearInterval(timer)},400);
}

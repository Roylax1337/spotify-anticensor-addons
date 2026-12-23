// The Windows installer pairs its local renderer with this copy of the
// extension. A standalone JS install never contacts a local service.
var acPair="__AC_WINDOWS_PAIR__";
var acPaired=/^[0-9a-f]{32}$/.test(acPair);
var acSignal=acPaired && localStorage.getItem("ac_engine")!=="compat";
var acDiskCache=localStorage.getItem("ac_disk_cache")!=="off";
var acSerial=Date.now()*1000, acNextKey="-";
function acStamp() {
  acSerial=Math.max(acSerial+1,Date.now()*1000);
  return acSerial;
}
function acSource(url) {
  const match=String(url).match(/^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData_(\d{1,3}))\/(?:refs\/heads\/)?main\/tracks\/(\d{1,15})$/i);
  return match ? (match[1]||"h")+"-"+match[2] : "-";
}
async function acCommand(epoch,key,position,muted,level,next=acNextKey,session=0,reference=0,transients=false) {
  const fields=[acPair,acStamp(),epoch,key,next,Math.max(0,Math.round(position)),Number(muted),level];
  fields.push("sync2",session,reference,Number(transients),acDiskCache?"disk":"memory");
  return acPost(fields);
}
async function acPost(fields) {
  const abort=new AbortController();
  const timeout=setTimeout(()=>abort.abort(),900);
  try {
    const response=await fetch("http://127.0.0.1:43817/v1",{
      method:"POST", credentials:"omit", cache:"no-store", redirect:"error",
      referrerPolicy:"no-referrer", signal:abort.signal,
      body:fields.join(" ")
    });
    if (!response.ok) throw Error("AntiCensorSync");
    return await response.text();
  } finally { clearTimeout(timeout); }
}
function acStopSignal(next="-") {
  acCommand(acStamp(),"-",0,false,0,next).catch(()=>{});
}
const acFailures={
  "no-session":"Не найден сеанс Spotify на основном выходе Windows",
  "no-samples":"Windows не передаёт звук Spotify",
  silent:"В сигнале Spotify тишина",
  "capture-error":"Не удалось получить звук Spotify",
  "output-changed":"Сменилось устройство воспроизведения",
  "device-error":"Устройство воспроизведения недоступно",
  "decode-error":"Не удалось загрузить или открыть замену",
  "handoff-error":"Spotify не подтвердил переключение",
  unavailable:"Записи не совпали по звуку",
  reset:"Прервалась связь с модулем Windows",
  stale:"Модуль занят другой сессией",
  offline:"Модуль Windows недоступен",
  timeout:"Истекло время загрузки",
  searchTimeout:"Не удалось завершить сверку по звуку",
  source:"Источник не поддерживается",
  muted:"В Spotify выключен звук"
};
const acRetryLimits={
  offline:3,
  "no-session":3,
  "no-samples":3,
  silent:2,
  "capture-error":3,
  "output-changed":3,
  "device-error":3,
  "decode-error":1,
  "handoff-error":2,
  unavailable:2,
  reset:3,
  stale:2,
  timeout:2,
  searchTimeout:2,
  error:2,
  muted:2
};
const acRetryDelays=[3000,10000,25000];
let acRetryTimer=0,acRetryToken=0,acRetryKey="",acRetryCount=0,acRetryLaunching=false;
function acCancelRetry() {
  ++acRetryToken;
  clearTimeout(acRetryTimer);
  acRetryTimer=0;
  acRetryKey="";
  acRetryCount=0;
}
function acScheduleRetry(code,url,id) {
  const max=acRetryLimits[code];
  if (!max || !url || !acAutomatic || !acSignal) { acCancelRetry(); return; }
  const key=id+"|"+url;
  if (acRetryKey!==key) {
    acCancelRetry();
    acRetryKey=key;
  }
  clearTimeout(acRetryTimer);
  if (acRetryCount>=max) {
    acRetryTimer=0;
    acIssue=code;
    acState=acFailures[code] || "Подмена недоступна";
    paintSwap();
    return;
  }
  const attempt=++acRetryCount;
  const delay=acRetryDelays[Math.min(attempt-1,acRetryDelays.length-1)];
  const token=++acRetryToken;
  acIssue=code;
  acState="Повтор "+attempt+"/"+max+" через "+Math.ceil(delay/1000)+" с";
  paintSwap();
  function run() {
    if (token!==acRetryToken) return;
    if (v()!==id || !acAutomatic || !acSignal || isNoSwap(id) || swapUrl()!==url) {
      acCancelRetry();
      return;
    }
    const player=Spicetify.Player;
    let playing=false,buffering=false,audible=false;
    try {
      playing=!!player.isPlaying();
      buffering=!!player.data?.isBuffering;
      audible=Number(player.getVolume())>0 && !isMuted();
    } catch {}
    if (!playing || buffering || !audible) {
      acState=!playing ? "Ожидание воспроизведения" : buffering ? "Ожидание буферизации" : "Ожидание звука";
      paintSwap();
      acRetryTimer=setTimeout(run,1500);
      return;
    }
    acRetryTimer=0;
    acRetryLaunching=true;
    try { x(url); }
    finally { acRetryLaunching=false; }
  }
  acRetryTimer=setTimeout(run,delay);
}
function acStartSignal(url,id) {
  const source=acSource(url);
  const player=Spicetify.Player, gen=GEN;
  // Only a volume control proxy. The renderer advances in sample frames.
  // A new play, manual re-enable or source change starts a fresh session.
  // Pause and seek only change the epoch. No Spotify ID leaves the client.
  const session=acStamp();
  const transients=id==="2zwC5ILW4sf0YX9oeb4xD1" &&
    spotifyMatches.get(id)==="117219738" && tracksById.get("117219738")?.u===url;
  const control={native:true,isConnected:true,muted:false,volume:1,source,suspended:false};
  r=control;
  let epoch=acStamp(),timer=0,last=null,base=1,request=0,startedAt=performance.now();
  let watch=0,lastRecovery=-Infinity,reference=0;
  const valid=()=>gen===GEN && r===control;
  function stop(code) {
    if (!valid()) return;
    release(true);
    acIssue=code;
    acState=acFailures[code] || "Подмена недоступна";
    paintSwap();
    acScheduleRetry(code,url,id);
  }
  if (source==="-") return stop("source");
  function cancelWatch() {
    clearTimeout(watch);
    control.deadline=0;
  }
  // Seek notifications, late polls and repeated 'ready' replies cannot
  // extend a running deadline. Only a pause or live playback ends the wait.
  function limit(ms,code) {
    const until=performance.now()+ms;
    if (control.deadline && control.deadline<=until) return;
    clearTimeout(watch);
    control.deadline=until;
    watch=setTimeout(()=>stop(code),ms);
  }
  function reset() {
    ++request;
    epoch=acStamp();
    startedAt=performance.now();
    last=null;
    reference=0;
    acStopSignal(source);
    acOriginal();
    control.muted=false;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer=setTimeout(()=>tick().catch(()=>stop("error")),ms);
  }
  function pauseReason() {
    const data=player.data, speed=data?.speed ?? data?.playbackSpeed;
    if (data?.isPaused || speed===0 || !player.isPlaying()) return "Пауза";
    if (data?.isBuffering) return "Буферизация";
    if (Number.isFinite(speed) && speed!==1) return "Для подмены нужна скорость 1×";
    if (!SES && isMuted()) return "Ожидание звука Spotify";
    return "";
  }
  function jumped(position,now) {
    if (!last || position===last.position) return false;
    const elapsed=now-last.now, advance=position-last.position;
    // Keep the last moving timestamp when the player reports quantized progress.
    // Backward seeks are unambiguous. Allow extra jitter during a cold search.
    return advance < -400 || Math.abs(advance-elapsed)>(SES?425:1100);
  }
  function changed() {
    if (!valid()) return;
    if (v()!==id || isNoSwap(id)) return release();
    const reason=pauseReason();
    if (reason) {
      if (!control.suspended) {
        control.suspended=true;
        cancelWatch();
        reset();
      }
      acState=reason;
      return schedule(250);
    }
    if (!control.suspended) {
      if (!jumped(player.getProgress(),performance.now())) return;
      reset();
    }
    control.suspended=false;
    startedAt=performance.now();
    acState="Синхронизация";
    schedule(0);
  }
  function recover(code) {
    const now=performance.now();
    if (now-lastRecovery<10000) return stop(code);
    lastRecovery=now;
    reset();
    acState=code==="output-changed"?"Смена аудиовыхода":"Повторная сверка";
    schedule(180);
  }
  async function tick() {
    if (!valid()) return;
    if (v()!==id || isNoSwap(id)) return release();
    if (pauseReason() || control.suspended) return changed();
    const position=player.getProgress(), now=performance.now();
    if (!Number.isFinite(position) || position<0 || position>86400000) return stop("error");
    if (jumped(position,now)) return changed();
    if (!last || position!==last.position) last={position,now};
    if (!SES) {
      limit(22000,"timeout");
      const current=player.getVolume();
      if (!(current>0 && current<=1)) return stop("muted");
      if (reference && Math.abs(reference-current)>.001) {
        reset();
        return schedule(80);
      }
      reference=current;
    }
    const muted=!!SES && isMuted();
    if (SES && !muted && acState==="Подмена") return stop("handoff-error");
    const seq=++request;
    const level=control.muted?0:Math.min(4,control.volume/base);
    let status;
    try {
      status=await acCommand(epoch,source,position,muted,level,acNextKey,session,reference,transients);
    } catch (e) {
      if (seq===request) stop("offline");
      return;
    }
    if (!valid() || seq!==request) return;
    if (v()!==id) return release();
    if (pauseReason() || jumped(player.getProgress(),performance.now())) return changed();
    if (status==="output-changed" || status==="device-error" || status==="reset") return recover(status);
    if (status==="ready" && !SES) {
      if (isMuted() || !(player.getVolume()>0)) return stop("muted");
      if (Math.abs(reference-player.getVolume())>.001) {
        reset();
        return schedule(80);
      }
      u=reference;
      USER_MUTED=false;
      ++VGEN;
      SES={userMuted:false,base:u,lastVol:u};
      setRepAudioVolume(u);
      base=Math.max(0.00001,control.volume/rmsMultiplier(id));
      limit(1300,"handoff-error");
      LMUT=Date.now();
      player.setVolume(0);
      acState="Переключение";
      return schedule(isMuted()?0:8);
    }
    if (status==="live" && muted) {
      if (acState!=="Подмена") {
        acCancelRetry();
        cancelWatch();
        acState="Подмена";
        document.body.classList.add("anticensor-replaced");
        _r(3);
        repPaint(USER_MUTED?0:u);
        paintSwap();
      }
    } else if (status==="loading" && !SES) acState="Загрузка";
    else if (status==="searching" && !SES) {
      limit(12000,"searchTimeout");
      acState="Синхронизация";
    } else if (status==="ended") {
      release();
      if (position>=2000) acFinished=id;
      return;
    }
    else if (status!=="ready") return stop(status);
    const urgent=performance.now()-startedAt<600 || position<1000;
    schedule(status==="ready"?8:status==="live"?85:urgent?18:status==="searching"?40:90);
  }
  c=()=>{
    ++request;
    clearTimeout(timer);
    cancelWatch();
    player.removeEventListener("onplaypause",changed);
    player.removeEventListener("onprogress",changed);
    acStopSignal(acNextKey);
  };
  player.addEventListener("onplaypause",changed);
  player.addEventListener("onprogress",changed);
  acState="Загрузка";
  schedule(0);
}

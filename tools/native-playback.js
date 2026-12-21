// The Windows installer pairs its local renderer with this copy of the
// extension. A standalone JS install never contacts a local service.
var acPair="__AC_WINDOWS_PAIR__";
var acPaired=/^[0-9a-f]{32}$/.test(acPair);
var acSignal=acPaired && localStorage.getItem("ac_engine")!=="compat";
var acSerial=Date.now()*1000, acNextKey="-";
function acStamp() {
  acSerial=Math.max(acSerial+1,Date.now()*1000);
  return acSerial;
}
function acSource(url) {
  const match=String(url).match(/^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData_(\d{1,3}))\/(?:refs\/heads\/)?main\/tracks\/(\d{1,12})$/i);
  return match ? (match[1]||"h")+"-"+match[2] : "-";
}
async function acCommand(epoch,key,position,muted,level,next=acNextKey) {
  const abort=new AbortController();
  const timeout=setTimeout(()=>abort.abort(),900);
  try {
    const response=await fetch("http://127.0.0.1:43817/v1",{
      method:"POST", credentials:"omit", cache:"no-store", redirect:"error",
      referrerPolicy:"no-referrer", signal:abort.signal,
      body:[acPair,acStamp(),epoch,key,next,Math.max(0,Math.round(position)),Number(muted),level].join(" ")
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
function acStartSignal(url,id) {
  const source=acSource(url);
  const player=Spicetify.Player, gen=GEN;
  // Only a volume control proxy. The renderer advances in sample frames.
  const control={native:true,isConnected:true,muted:false,volume:1};
  r=control;
  let epoch=acStamp(),timer=0,last=null,base=1,request=0;
  let suspended=false,watch=0;
  const valid=()=>gen===GEN && r===control;
  function stop(code) {
    if (!valid()) return;
    release();
    acIssue=code;
    acState=acFailures[code] || "Подмена недоступна";
    paintSwap();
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
    last=null;
    acStopSignal(source);
    acOriginal();
    control.muted=false;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer=setTimeout(()=>tick().catch(()=>stop("error")),ms);
  }
  function paused() {
    return !player.isPlaying() || player.data?.isBuffering===true;
  }
  function jumped(position,now) {
    if (!last) return false;
    const elapsed=now-last.now, advance=position-last.position;
    // The progress counter can be quantized, particularly when minimized.
    return Math.abs(advance-elapsed)>(SES?750:1400) && Math.abs(advance)>500;
  }
  function changed() {
    if (!valid()) return;
    if (paused()) {
      if (suspended) return;
      suspended=true;
      cancelWatch();
      reset();
      acState="Пауза";
      return schedule(250);
    }
    if (!suspended && !jumped(player.getProgress(),performance.now())) return;
    if (!suspended) reset();
    suspended=false;
    acState="Загрузка";
    schedule(0);
  }
  async function tick() {
    if (!valid()) return;
    if (v()!==id || isNoSwap(id)) return release();
    if (paused()) return suspended?schedule(250):changed();
    suspended=false;
    const position=player.getProgress(), now=performance.now();
    if (!Number.isFinite(position)) return stop("error");
    if (jumped(position,now)) return changed();
    if (!last || position!==last.position) last={position,now};
    if (!SES) limit(22000,"timeout");
    const muted=!!SES && isMuted();
    if (SES && !muted && acState==="Подмена") return stop("handoff-error");
    const seq=++request;
    const level=control.muted?0:Math.min(4,control.volume/base);
    let status;
    try {
      status=await acCommand(epoch,source,position,muted,level);
    } catch (e) {
      if (seq===request) stop("offline");
      return;
    }
    if (!valid() || seq!==request) return;
    if (v()!==id) return release();
    if (paused() || jumped(player.getProgress(),performance.now())) return changed();
    if (status==="ready" && !SES) {
      if (isMuted() || !(player.getVolume()>0)) return stop("muted");
      u=player.getVolume();
      USER_MUTED=false;
      ++VGEN;
      SES={userMuted:false,base:u,lastVol:u};
      setRepAudioVolume(u);
      base=Math.max(0.00001,control.volume/rmsMultiplier(id));
      limit(1300,"handoff-error");
      LMUT=Date.now();
      player.setVolume(0);
      acState="Переключение";
      return schedule(12);
    }
    if (status==="live" && muted) {
      if (acState!=="Подмена") {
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
    } else if (status==="ended") return release();
    else if (status!=="ready") return stop(status);
    schedule(status==="ready"?16:status==="live"?100:65);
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

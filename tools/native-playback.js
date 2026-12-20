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
function acStartSignal(url,id) {
  const source=acSource(url);
  if (source==="-") { acState="Источник не поддерживается"; return; }
  const player=Spicetify.Player;
  const gen=GEN;
  // Only a volume control proxy. No Audio element, second transport or
  // timer-based seeking: the WASAPI renderer advances in sample frames.
  const control={native:true,isConnected:true,muted:false,volume:1};
  r=control;
  let epoch=acStamp(),timer=0,last=null,base=1,request=0,awaitingMute=0;
  let suspended=false;
  const valid=()=>gen===GEN && r===control;
  function stop(label) {
    if (!valid()) return;
    release();
    acState=label;
  }
  function reset() {
    ++request;
    epoch=acStamp();
    last=null;
    awaitingMute=0;
    acStopSignal();
    acOriginal();
    control.muted=false;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer=setTimeout(tick,ms);
  }
  async function tick() {
    if (!valid()) return;
    if (v()!==id || isNoSwap(id)) return release();
    if (!player.isPlaying() || player.data?.isBuffering) {
      if (!suspended) reset();
      suspended=true;
      acState="Пауза";
      return schedule(250);
    }
    suspended=false;
    const position=player.getProgress(), now=performance.now();
    if (last && (Math.abs(position-last.position-(now-last.now))>240 || now-last.now>1250)) {
      reset();
      acState="Синхронизация";
      return schedule(45);
    }
    last={position,now};
    const muted=!!SES && isMuted();
    if (SES && !muted && (!awaitingMute || now-awaitingMute>700)) {
      reset();
      return schedule(100);
    }
    const seq=++request;
    const level=control.muted?0:Math.min(4,control.volume/base);
    let status;
    try {
      status=await acCommand(epoch,source,position,muted,level);
    } catch (e) {
      if (seq===request) stop("Модуль Windows недоступен");
      return;
    }
    if (!valid() || seq!==request) return;
    if (status==="ready" && !SES) {
      if (v()!==id || !player.isPlaying() || Math.abs(player.getProgress()-position)>250) return schedule(0);
      if (isMuted() || !(player.getVolume()>0)) return stop("Spotify без звука");
      u=player.getVolume();
      USER_MUTED=false;
      ++VGEN;
      SES={userMuted:false,base:u,lastVol:u};
      setRepAudioVolume(u);
      base=Math.max(0.00001,control.volume/rmsMultiplier(id));
      awaitingMute=performance.now();
      LMUT=Date.now();
      player.setVolume(0);
      acState="Синхронизация";
      return schedule(12);
    }
    if (status==="live" && muted) {
      if (acState!=="Подмена") {
        awaitingMute=0;
        acState="Подмена";
        document.body.classList.add("anticensor-replaced");
        _r(3);
        repPaint(USER_MUTED?0:u);
        paintSwap();
      }
    } else if (status==="loading") acState="Загрузка";
    else if (status==="searching") acState="Синхронизация";
    else if (status==="unavailable") return stop("Совпадение не подтверждено");
    else if (status==="ended") return stop("Spotify");
    else if (status!=="ready") return stop("Подмена недоступна");
    schedule(status==="ready"?16:status==="live"?100:65);
  }
  function changed() {
    if (!valid()) return;
    reset();
    schedule(0);
  }
  function progress() {
    if (last && Math.abs(player.getProgress()-last.position-(performance.now()-last.now))>240) changed();
  }
  c=()=>{
    ++request;
    clearTimeout(timer);
    player.removeEventListener("onplaypause",changed);
    player.removeEventListener("onprogress",progress);
    acStopSignal();
  };
  player.addEventListener("onplaypause",changed);
  player.addEventListener("onprogress",progress);
  acState="Загрузка";
  schedule(0);
}

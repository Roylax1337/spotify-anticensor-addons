// Port of EeveeAntiCensor's EACCatalog. Keep the edition in the title and
// distinguish ordinary releases from fallback tracks found only on albums.
function NR(value) {
  if (typeof value !== "string" || value.length > 512) return "";
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .replace(/&amp;/g," ").replace(/[^\p{L}\p{Nd}]+/gu," ").trim();
}
function acTitle(value) {
  return NR(value).replace(/\bspeed up\b/g,"sped up").replace(/\brmx\b/g,"remix");
}
const acLetters=["a","b","v","g","d","e","zh","z","i","i","k","l","m","n","o","p",
                 "r","s","t","u","f","kh","ts","ch","sh","shch","","y","","e","yu","ya"];
function acCompact(name) {
  // Correct lookalikes only inside mixed-script words.
  return name.split(" ").map(word=>{
    const ru=(word.match(/[а-я]/g)||[]).length, en=(word.match(/[a-z]/g)||[]).length;
    if (!ru || !en) return word;
    const cyr="авсенкмортху", lat="abcehkmoptxy";
    const [from,to]=en>ru?[cyr,lat]:[lat,cyr];
    return [...word].map(c=>to[from.indexOf(c)]||c).join("");
  }).join("");
}
function acArtistKey(name) {
  const key=acCompact(name);
  if (key.length<3) return key;
  const latin=key.replace(/[а-я]/g,c=>acLetters[c.charCodeAt(0)-0x430]);
  return latin.length>=3 ? latin : key;
}
function acOneEdit(a,b) {
  if (a.length>b.length) [a,b]=[b,a];
  if (a===b || a.length<7 || b.length>a.length+1 || b.length>128) return false;
  let i=0;
  while (a[i]===b[i]) ++i;
  if (!/\p{L}/u.test(b[i])) return false;
  if (a.length!==b.length) return a.slice(i)===b.slice(i+1);
  if (!/\p{L}/u.test(a[i])) return false;
  return a.slice(i+1)===b.slice(i+1) ||
    (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
}
function acNames(artists) {
  return [...new Set((Array.isArray(artists)?artists:[]).map(a=>NR(typeof a==="string"?a:a?.name)).filter(Boolean))];
}
function acEditions(title) {
  return (title.match(/\b(?:remix|live|acoustic|unplugged|instrumental|karaoke|cover|radio edit|remaster(?:ed)?|sped up|slowed|extended|demo|edit|piano)\b/g)||[]).join(" ");
}
function acFits(title,parts) {
  let pos=0;
  for (let i=0;i<parts.length;i++) {
    if (!parts[i]) continue;
    const at=title.indexOf(parts[i],pos);
    if (at<0 || (i===0 && at!==0)) return false;
    pos=at+parts[i].length;
  }
  return pos>0 && title.endsWith(parts[parts.length-1]);
}
const tracksById=new Map(), spotifyMatchRows=new Map(), spotifyMatches=new Map();
const acTitles=new Map(), acExtras=new Map(), acAliases=new Map(), acArtists=new Map();
const acSpellings=new Map(), acRejected=new Map(), acBlockedKeys=new Set();
function indexTracks() {
  for (const map of [tracksById,spotifyMatchRows,spotifyMatches,acTitles,acExtras,acAliases,
    acArtists,acSpellings,acRejected,acBlockedKeys]) map.clear();
  function add(map,key,entry) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(entry);
  }
  for (const track of MI) {
    const id=String(track.id);
    if (tracksById.has(id)) continue;
    tracksById.set(id,track);
    const title=acTitle(track.t), names=acNames(track.a);
    if (!title || !names.length) continue;
    const key=acCompact(title);
    const entry={track,title,names,key,credits:names.map(acArtistKey)};
    add(track.fallback?acExtras:acTitles,title,entry);
    add(acSpellings,key,entry);
    for (const name of names) add(acArtists,name,entry);
  }
  for (const row of SPOTIFY_MATCHES) {
    const sid=row.spotify_id;
    if (spotifyMatchRows.get(sid)?.status==="Не совпадает") continue;
    spotifyMatchRows.set(sid,row);
    if (row.status==="Не совпадает") {
      spotifyMatches.delete(sid);
      const title=acTitle(row.spotify_title);
      if (title) {
        for (const name of acNames(row.artists)) add(acRejected,title,name);
        acBlockedKeys.add(acCompact(title));
      }
    } else if (row.status==="Подтверждено" || /^verified_/.test(row.status)) {
      spotifyMatches.set(sid,String(row.yandex_id));
    }
  }
  // Verified ID-only rows used by the mobile player. Never override a review.
  function seed(sid,id,title,artist) {
    const t=tracksById.get(id);
    if (!spotifyMatchRows.has(sid) && t && acTitle(t.t)===title && acNames(t.a).includes(artist))
      spotifyMatches.set(sid,id);
  }
  seed("4urwKQrRumxyl1uhkmHJsI","119296544","перевес","163onmyneck");
  seed("2zwC5ILW4sf0YX9oeb4xD1","117219738","каифоград","слава кпсс");
  // Aliases help rows without a URI only. They are never promoted to playback IDs.
  function alias(row) {
    const track=tracksById.get(spotifyMatches.get(row.spotify_id));
    const title=acTitle(row.spotify_title), names=acNames(row.artists);
    if (track && title && names.length) add(acAliases,title,{track,names});
  }
  for (const row of SPOTIFY_MATCHES) alias(row);
  if (spotifyMatches.get("18PfjGbeWbadWdC7djNxgM")==="30212997")
    alias({spotify_id:"18PfjGbeWbadWdC7djNxgM",spotify_title:"Хата",artists:["Yanix","ATL"]});
  window.__AC_SPOTIFY_MATCHES=SPOTIFY_MATCHES;
}
indexTracks();

// A tie needs unique multi-artist credits or a duration within 1 s with all
// competing recordings at least 4 s away. Conflicting evidence stays unresolved.
function acResolve(entries,names,ms) {
  if (entries.length===1) return entries[0].track;
  const full=entries.filter(e=>e.names.length>=2 && e.names.every(n=>names.includes(n)));
  const credits=full.length===1 && full[0].track;
  let timed=null;
  if (ms>0 && entries.every(e=>e.track.durationMs>0)) {
    const close=entries.filter(e=>Math.abs(e.track.durationMs-ms)<4000);
    if (close.length===1 && Math.abs(close[0].track.durationMs-ms)<=1000) timed=close[0].track;
  }
  if (credits && timed && credits.u!==timed.u) return null;
  return credits || timed;
}
function acDuration(item) {
  const ms=Number(item?.duration?.milliseconds || item?.durationMs || item?.duration_ms ||
    (typeof item?.duration==="number" ? item.duration : 0));
  return Number.isFinite(ms) && ms>0 ? ms : 0;
}
function acLookup(item,id,diag) {
  const rule=spotifyMatchRows.get(id);
  const mapped=spotifyMatches.get(id), direct=tracksById.get(mapped);
  let title=acTitle(item?.name);
  const names=acNames(item?.artists), ms=acDuration(item);
  if (diag) Object.assign(diag,{spotifyTrackId:id||null,title:item?.name||"",artists:names,
    normalizedTitle:title,manualMatch:rule,mappedYandexId:mapped||null,mappedTrackFound:!!direct,
    titleCandidates:0,titleAndArtistCandidates:0,uniqueReplacementUrls:0,candidates:[]});
  function finish(reason,track,url=track?.u) {
    if (diag) Object.assign(diag,{reason,resolved:!!url,replacementUrl:url||null,
      selectedReplacement:track?{...describe(track),selection:reason}:null});
    return url || null;
  }
  function describe(t) {
    return {yandexTrackId:String(t.id),title:t.t,artists:t.a,replacementUrl:t.u};
  }
  if (rule?.status==="Не совпадает") return finish("manual-match-tag-not-a-match");
  if (id && typeof w==="function" && w().has(id)) return finish("blacklisted");
  const override=id && typeof y==="function" && y()[id];
  if (override) return finish("legacy-per-track-override",null,override);
  if (direct) return finish("manual-match",direct);
  if (mapped) return finish("manual-source-missing");
  const blocked=()=>acRejected.get(title)?.some(n=>names.includes(n));
  if (blocked()) return finish("rejected-title");
  const legacy=id && window.__AC_DB?.tracks && typeof L==="function" && L(id,window.__AC_DB);
  if (legacy) return finish("legacy-database",null,legacy);
  if (!title || !names.length) return finish(!names.length?"artist-metadata-missing":"title-not-in-index");
  const masked=item.name.includes("*");
  const aliases=id ? null : acAliases.get(title);
  if (!masked && !acTitles.has(title) && !acExtras.has(title) && !aliases) {
    // Drop only a trailing artist credit, never a version or a named remix.
    const base=item.name.replace(/\s+[(\[](?:feat|ft)\.?\s+[^\])]+[\])]$/i,"");
    if (base!==item.name && !acRejected.has(title) && !/[(\[]/.test(base)) title=acTitle(base);
    if (blocked()) return finish("rejected-title");
  }
  const main=acTitles.get(title)||[], extras=acExtras.get(title)||[];
  if (diag) diag.titleCandidates=main.length+extras.length+(aliases?.length||0);
  const intersects=e=>e.names.some(n=>names.includes(n));
  const unique=list=>[...new Map(list.map(e=>[e.track.u,e])).values()];
  function decide(list,reason,allowTie=true,checkTime=false) {
    const candidates=unique(list);
    if (diag) Object.assign(diag,{titleAndArtistCandidates:list.length,
      uniqueReplacementUrls:candidates.length,candidates:candidates.slice(0,20).map(e=>describe(e.track))});
    const result=allowTie ? acResolve(candidates,names,ms) : candidates.length===1 && candidates[0].track;
    if (!result) return finish("ambiguous-multiple-replacements");
    if (checkTime && ms && result.durationMs && Math.abs(result.durationMs-ms)>2000)
      return finish("duration-mismatch");
    return finish(candidates.length>1?"credits-or-duration":reason,result);
  }
  let exact=main.filter(intersects);
  if (!exact.length && item.artists?.length===1) {
    const raw=typeof item.artists[0]==="string"?item.artists[0]:item.artists[0]?.name;
    const split=typeof raw==="string" ? raw.split(", ") : [];
    if (split.length>1 && split.length<=16) {
      names.push(...acNames(split));
      if (blocked()) return finish("rejected-title");
      exact=main.filter(intersects);
    }
  }
  if (exact.length) return decide(exact,"unique-title-and-artist-match");
  const byArtist=()=>names.flatMap(n=>acArtists.get(n)||[]);
  if (masked) {
    const parts=item.name.split(/\*+/).map(acTitle);
    const fits=byArtist().filter(e=>!e.track.fallback && acEditions(title)===acEditions(e.title) &&
      !acBlockedKeys.has(e.key) && acFits(e.title,parts));
    if (fits.length) return decide(fits,"masked-title",false);
  }
  const extra=extras.filter(intersects);
  if (extra.length) return decide(extra,"album-track");
  // Some review files used the same stripped title for several editions.
  // Never let such aliases displace an exact source match or invent a remix.
  if (aliases) {
    const known=aliases.filter(e=>intersects(e) && acEditions(title)===acEditions(acTitle(e.track.t)));
    if (known.length) return decide(known,"verified-row",false);
  }
  const key=acCompact(title);
  if (masked || acBlockedKeys.has(key)) return finish("no-match");
  const similar=acSpellings.get(key)||[], credits=names.map(acArtistKey);
  const alternate=similar.filter(e=>(key.length>=5 || title===e.title) &&
    e.credits.some(n=>credits.includes(n)) && acEditions(title)===acEditions(e.title));
  if (alternate.length) return decide(alternate,"alternate-spelling-or-duration",false,true);
  if (ms && key.length>=5) {
    const typos=key.length>=7 ? byArtist().filter(e=>acOneEdit(key,e.key) &&
      acOneEdit(title,e.title) && acEditions(title)===acEditions(e.title)) : [];
    if (typos.some(e=>acBlockedKeys.has(e.key))) return finish("rejected-title");
    for (const e of similar) {
      if (e.title===title && credits.some(a=>e.credits.some(b=>acOneEdit(a,b)))) typos.push(e);
    }
    if (typos.length) {
      const t=typos[0].track;
      if (unique(typos).length>1) return decide(typos,"typo",false);
      if (t.durationMs>=1000 && Math.abs(t.durationMs-ms)<=1000) return decide(typos,"typo",false);
    }
  }
  return finish(main.length||extras.length?"artist-does-not-match":"title-not-in-index");
}
function LA(item, spotifyId) {
  return acLookup(item,String(spotifyId||""));
}
function FI(){return LA(Spicetify.Player.data?.item,v())}
function FN(item) {
  const id=item?.uri?.split(":").pop(), meta=item?.metadata;
  if (!meta || (item.name && item.artists?.length)) return LA(item,id);
  const artists=Object.keys(meta).filter(k=>/^artist_name(:[0-9]+)?$/.test(k)).map(k=>meta[k]);
  return LA({name:item.name || meta.title,artists:item.artists?.length?item.artists:artists,
    durationMs:acDuration(item) || Number(meta.duration)},id);
}
window.__AC_LOOKUP=(id,name,artists,durationMs)=>LA({name,artists,durationMs},id);
window.__AC_LOOKUP_DIAG=(id,name,artists,durationMs)=>{
  const diag={};
  acLookup({name,artists,durationMs},String(id||""),diag);
  return diag;
};

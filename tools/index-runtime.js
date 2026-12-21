// Port of EeveeAntiCensor's EACCatalog. Keep the edition in the title and
// distinguish ordinary releases from fallback tracks found only on albums.
function NR(value) {
  if (typeof value !== "string" || value.length > 512) return "";
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .replace(/&amp;/g," ").replace(/[^\p{L}\p{Nd}]+/gu," ").trim();
}
// An edition is a suffix, not any word in the title ("You Only Live Once").
// Keep named mixes intact. Older Add-ons exports provide a separate v array.
const acEditionTags=new Set(["remix","live","acoustic","instrumental","karaoke","cover",
  "radio edit","remaster","sped up","slowed","extended","demo","edit","piano"]);
const acEditionAliases=new Map(Object.entries({
  rmx:"remix",ремикс:"remix",unplugged:"acoustic",акустика:"acoustic","speed up":"sped up",
  spedup:"sped up",remastered:"remaster",ремастер:"remaster",ремастеринг:"remaster",
  ремастиринг:"remaster",лайв:"live",демо:"demo",инструментал:"instrumental",
  кавер:"cover",пиано:"piano"
}));
function acEdition(word) {
  return acEditionTags.has(word) ? word : acEditionAliases.get(word);
}
function acTitle(value,markers=[]) {
  if (typeof value!=="string" || value.length>512 || !Array.isArray(markers) || markers.length>16) return "";
  const tags=new Set();
  for (let i=0;i<4;i++) {
    const tail=value.match(/(?:\s*\([^()]+\)|\s*\[[^\[\]]+\]|\s+[-–—]\s+[^()[\]–—-]+)\s*$/);
    if (!tail?.index) break;
    const tag=acEdition(NR(tail[0]));
    if (!tag) break;
    tags.add(tag);
    value=value.slice(0,tail.index);
  }
  const name=NR(value);
  if (!name) return "";
  for (const raw of markers) {
    const word=NR(raw), tag=acEdition(word);
    if (!tag) return "";
    const padded=" "+name+" ";
    if (padded.includes(" "+word+" ") || (tag==="acoustic" && padded.includes(" unplugged "))) continue;
    tags.add(tag);
  }
  if (tags.has("radio edit")) tags.delete("edit");
  return [name,...[...tags].sort()].join("|");
}
function acContainsEdition(name) {
  const words=name.split(" ");
  return words.some((w,i)=>acEdition(w) || acEdition(w+" "+words[i+1]));
}
function acWithoutGuest(raw) {
  const pattern=/\s+[(\[](?:feat|ft)\.?\s+[^()[\]]+[\])]/i;
  const guest=raw.match(pattern);
  if (!guest) return raw;
  const base=raw.replace(pattern,"");
  if (pattern.test(base) || (guest.index+guest[0].length<raw.length && !acTitle(base).includes("|"))) return "";
  if (acContainsEdition(NR(guest[0]))) return "";
  return base;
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
  if (key==="skryptonite" || key==="scriptonite") return "skriptonit";
  if (key==="allj" || key==="eldzhey") return "eldzhei";
  if (key==="poshlayamolly") return "poshlayamolli";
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
function acCreditParts(value) {
  if (typeof value!=="string" || value.length>512) return [];
  const parts=value.replace(/&amp;/gi,"&").split(/[,;、，]|\s+(?:feat\.?|ft\.?|&)\s+/i);
  return parts.length<=16 ? parts : [];
}
function acCredits(artists) {
  const literal=acNames(artists);
  const parts=acNames((Array.isArray(artists)?artists:[]).flatMap(a=>acCreditParts(typeof a==="string"?a:a?.name)));
  const names=[...new Set([...literal,...parts])];
  if (names.length>64) return {names:[],literal:[],credits:[]};
  return {literal,names,credits:names.map(acArtistKey),lead:acArtistKey(parts[0]||"")};
}
function acCompatible(entry,lead,credits) {
  return !lead || entry.credits.length<2 || entry.credits.includes(lead) || credits.includes(entry.credits[0]);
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
const acObserved=new Map();
const acSpellings=new Map(), acRejected=new Map(), acBlockedKeys=new Set();
function indexTracks() {
  for (const map of [tracksById,spotifyMatchRows,spotifyMatches,acTitles,acExtras,acAliases,
    acArtists,acSpellings,acRejected,acBlockedKeys,acObserved]) map.clear();
  function add(map,key,entry) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(entry);
  }
  const reviewed=new Map(), editions=new Map(), conflicts=new Set();
  for (const row of SPOTIFY_MATCHES) {
    const sid=row.spotify_id, id=String(row.yandex_id), title=acTitle(row.spotify_title);
    if (!/^[a-zA-Z0-9]{22}$/.test(sid)) continue;
    if (row.status==="Не совпадает") {
      conflicts.add(sid);
      if (title) {
        for (const key of acCredits(row.artists).credits) add(acRejected,title,key);
        acBlockedKeys.add(acCompact(title));
      }
    } else if (row.status==="Подтверждено" || /^verified_/.test(row.status)) {
      if (spotifyMatches.has(sid) && spotifyMatches.get(sid)!==id) conflicts.add(sid);
      spotifyMatches.set(sid,id);
      reviewed.set(id,reviewed.has(id) && reviewed.get(id)!==title ? "" : title);
    } else if (spotifyMatchRows.has(sid)) continue;
    spotifyMatchRows.set(sid,row);
  }
  for (const sid of conflicts) {
    spotifyMatches.delete(sid);
    spotifyMatchRows.set(sid,{...spotifyMatchRows.get(sid),status:"Не совпадает"});
  }
  for (const track of MI) {
    const id=String(track.id);
    if (tracksById.has(id)) continue;
    tracksById.set(id,track);
    let title=acTitle(track.t,track.v);
    const names=acNames(track.a), verified=reviewed.get(id);
    if (!title || !names.length) continue;
    if (verified?.startsWith(title+"|")) title=verified;
    editions.set(id,title.split("|").slice(1).join("|"));
    const key=acCompact(title);
    const entry={track,title,names,key,credits:names.map(acArtistKey)};
    add(track.fallback?acExtras:acTitles,title,entry);
    add(acSpellings,key,entry);
    for (const name of names) add(acArtists,name,entry);
  }
  // Verified ID-only rows used by the mobile player. Never override a review.
  function seed(sid,id,title,artist) {
    const t=tracksById.get(id);
    if (!spotifyMatchRows.has(sid) && t && acTitle(t.t,t.v)===title && acNames(t.a).includes(artist))
      spotifyMatches.set(sid,id);
  }
  seed("4urwKQrRumxyl1uhkmHJsI","119296544","перевес","163onmyneck");
  seed("2zwC5ILW4sf0YX9oeb4xD1","117219738","каифоград","слава кпсс");
  // Aliases help rows without a URI only. They are never promoted to playback IDs.
  function alias(row) {
    const track=tracksById.get(spotifyMatches.get(row.spotify_id));
    const title=acTitle(row.spotify_title), names=acNames(row.artists);
    if (!track || !title || !names.length || !editions.has(String(track.id))) return;
    const tags=editions.get(String(track.id));
    if (tags && title.split("|").slice(1).join("|")!==tags) return;
    if (acTitles.get(title)?.some(e=>e.track===track && names.every(n=>e.names.includes(n)))) return;
    add(acAliases,title,{track,names,credits:names.map(acArtistKey)});
  }
  for (const row of SPOTIFY_MATCHES) alias(row);
  if (spotifyMatches.get("18PfjGbeWbadWdC7djNxgM")==="30212997")
    alias({spotify_id:"18PfjGbeWbadWdC7djNxgM",spotify_title:"Хата",artists:["Yanix","ATL"]});
  window.__AC_SPOTIFY_MATCHES=SPOTIFY_MATCHES;
}
indexTracks();

// Each kind of evidence has to point to a unique recording. If the
// lead, full credits and duration disagree, leave Spotify playing.
function acResolve(entries,names,lead,ms) {
  function only(list) {
    const track=list[0]?.track;
    return track && list.every(e=>e.track.u===track.u) ? track : null;
  }
  const single=only(entries);
  if (single) return single;
  const primary=only(entries.filter(e=>lead && e.credits[0]===lead));
  const full=only(entries.filter(e=>e.names.length>=2 && e.names.every(n=>names.includes(n))));
  let timed=null;
  if (ms>0 && entries.every(e=>e.track.durationMs>0)) {
    const close=entries.filter(e=>Math.abs(e.track.durationMs-ms)<4000);
    if (close.every(e=>Math.abs(e.track.durationMs-ms)<=1000)) timed=only(close);
  }
  const choices=[primary,full,timed].filter(Boolean);
  return choices.every(t=>t.u===choices[0].u) ? choices[0] : null;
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
  const {names,literal,credits,lead}=acCredits(item?.artists), ms=acDuration(item);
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
  const blocked=()=>acRejected.get(title)?.some(n=>credits.includes(n));
  if (blocked()) return finish("rejected-title");
  const legacy=id && window.__AC_DB?.tracks && typeof L==="function" && L(id,window.__AC_DB);
  if (legacy) return finish("legacy-database",null,legacy);
  if (!title || !names.length) return finish(!names.length?"artist-metadata-missing":"title-not-in-index");
  const masked=item.name.includes("*");
  if (!masked && !acTitles.has(title) && !acExtras.has(title) && (id || !acAliases.has(title))) {
    const base=acWithoutGuest(item.name);
    if (!base || (base!==item.name && acRejected.has(title))) return finish("no-match");
    title=acTitle(base);
    if (blocked()) return finish("rejected-title");
  }
  const main=acTitles.get(title)||[], extras=acExtras.get(title)||[], aliases=acAliases.get(title)||[];
  const eligible=id ? main : main.concat(aliases);
  if (diag) Object.assign(diag,{normalizedTitle:title,titleCandidates:eligible.length+extras.length});
  const compatible=e=>acCompatible(e,lead,credits);
  const intersects=e=>compatible(e) && e.names.some(n=>names.includes(n));
  const unique=list=>[...new Map(list.map(e=>[e.track.u,e])).values()];
  function decide(list,reason,allowTie=true,checkTime=false,query=names,primary=lead) {
    const candidates=unique(list);
    if (diag) Object.assign(diag,{titleAndArtistCandidates:list.length,
      uniqueReplacementUrls:candidates.length,candidates:candidates.slice(0,20).map(e=>describe(e.track))});
    const result=allowTie ? acResolve(list,query,primary,ms) : candidates.length===1 && candidates[0].track;
    if (!result) return finish("ambiguous-multiple-replacements");
    if (checkTime && ms && result.durationMs && Math.abs(result.durationMs-ms)>2000)
      return finish("duration-mismatch");
    if (id && aliases.some(e=>e.track.u!==result.u && e.names.some(n=>names.includes(n))))
      return finish("reviewed-title-conflict");
    return finish(candidates.length>1?"credits-or-duration":reason,result);
  }
  if (literal.length===1 && names.length>1) {
    // Preserve a literal band such as "A & B" before splitting its credits.
    const group=eligible.filter(e=>e.names.includes(literal[0]));
    if (group.length) return decide(group,"literal-artist",true,false,literal,acArtistKey(literal[0]));
  }
  const exact=eligible.filter(intersects);
  if (exact.length) return decide(exact,"unique-title-and-artist-match");
  if (id && aliases.some(e=>e.names.some(n=>names.includes(n)))) return finish("reviewed-title-conflict");
  const byArtist=()=>names.flatMap(n=>acArtists.get(n)||[]).filter(compatible);
  if (masked && !title.includes("|")) {
    const parts=item.name.split(/\*+/).map(NR);
    const fits=byArtist().filter(e=>!e.track.fallback && !e.title.includes("|") &&
      !acBlockedKeys.has(e.key) && acContainsEdition(e.title)===acContainsEdition(title) && acFits(e.title,parts));
    if (fits.length) return decide(fits,"masked-title",false);
  }
  const extra=extras.filter(intersects);
  if (extra.length) return decide(extra,"album-track");
  const key=acCompact(title);
  if (masked || acBlockedKeys.has(key)) return finish("no-match");
  const similar=(acSpellings.get(key)||[]).filter(compatible);
  const alternate=similar.filter(e=>(key.length>=5 || title===e.title) &&
    e.credits.some(n=>credits.includes(n)));
  if (alternate.length) return decide(alternate,"alternate-spelling-or-duration",false,true);
  if (ms && key.length>=5 && !title.includes("|")) {
    const typos=key.length>=7 ? byArtist().filter(e=>acOneEdit(key,e.key) &&
      !e.title.includes("|") && acContainsEdition(title)===acContainsEdition(e.title) && acOneEdit(title,e.title)) : [];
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
// Queue, player and list rows can expose different subsets of the credits.
function acTrackInfo(item) {
  if (!item) return null;
  const meta=item.metadata||{}, artists=[];
  function append(value) {
    const name=typeof value==="string" ? value : value?.name;
    if (typeof name==="string" && name.trim() && artists.length<16 && !artists.includes(name.trim()))
      artists.push(name.trim());
  }
  for (const list of [item.artists,meta.artists]) if (Array.isArray(list)) list.forEach(append);
  append(item.artistName);
  append(meta.artist_name);
  for (let i=0;i<16;i++) append(meta["artist_name:"+i]);
  return {uri:item.uri,name:item.name || meta.title || "",artists,
    durationMs:acDuration(item) || acDuration(meta) || acDuration({durationMs:meta.duration})};
}
function acSupplement(fresh,prior) {
  if (!fresh?.uri || fresh.uri!==prior?.uri || !prior.name || !prior.artists.length) return fresh;
  if (fresh.name && fresh.name!==prior.name) return fresh;
  if (fresh.durationMs && prior.durationMs && Math.abs(fresh.durationMs-prior.durationMs)>2000) return fresh;
  const current=acCreditParts(fresh.artists[0]), previous=acCreditParts(prior.artists[0]);
  const lead=acArtistKey(NR(current[0]));
  if (fresh.artists.length && (!lead || lead!==acArtistKey(NR(previous[0])))) return fresh;
  const enrich=!fresh.artists.length || (fresh.artists.length===1 && current.length===1 &&
    (prior.artists.length>1 || previous.length>1));
  return {...fresh,name:fresh.name || prior.name,artists:enrich ? prior.artists : fresh.artists,
    durationMs:fresh.durationMs || prior.durationMs};
}
let acUpcoming=null, acCurrent=null;
function acPlayerInfo() {
  let info=acTrackInfo(Spicetify.Player.data?.item);
  if (!info?.uri) return info;
  if (!info.durationMs) info.durationMs=acDuration(Spicetify.Player.data);
  const prior=acCurrent?.uri===info.uri ? acCurrent : acUpcoming;
  info=acSupplement(info,prior);
  // A queue revision may already have advanced when songchange fires.
  try {
    const playing=Spicetify.Queue?.track;
    info=acSupplement(info,acTrackInfo(playing?.contextTrack || playing?.track || playing));
  } catch { /* Queue is unavailable during startup on some clients. */ }
  acCurrent=info;
  return info;
}
function acRemember(id,info) {
  if (!id || !info?.name || !info.artists.length || spotifyMatchRows.has(id)) return;
  if (acObserved.size>=4096 && !acObserved.has(id)) acObserved.clear();
  acObserved.set(id,info);
}
function FI(){return LA(acPlayerInfo(),v())}
window.__AC_LOOKUP=(id,name,artists,durationMs)=>LA(acObserved.get(id) || {name,artists,durationMs},id);
window.__AC_LOOKUP_DIAG=(id,name,artists,durationMs)=>{
  const diag={};
  acLookup({name,artists,durationMs},String(id||""),diag);
  return diag;
};

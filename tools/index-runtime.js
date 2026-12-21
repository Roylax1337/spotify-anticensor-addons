var MT = new Map();
var spotifyMatchRows, spotifyMatches;
var tracksById = new Map();
function NR(value) {
  return (value || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+-\s+.*$/, " ")
    .replace(/&amp;|&/g, " ")
    .replace(/[^\p{L}\p{Nd}]+/gu, " ")
    .replace(/\s+/g, " ").trim();
}
var acTitles = new Map(), acArtists = new Map(), acKeys = new WeakMap();
var acLatin = Object.fromEntries([... "абвгдежзийклмнопрстуфхцчшщъыьэюя"].map((letter,i) =>
  [letter, "a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch - y - e yu ya".split(" ")[i]]));
function acForms(text) {
  const key = NR(text).replace(/ /g, "");
  const latin = key.replace(/[а-я]/g, c => acLatin[c] || c).replace(/-/g,"");
  const similar = key.replace(/[авекмнорстух]/g, c => "abekmhopctyx"["авекмнорстух".indexOf(c)]);
  return [...new Set([key, latin, similar].filter(Boolean))];
}
function acOneEdit(a,b) {
  if (Math.min(a.length,b.length)<8 || Math.abs(a.length-b.length)>1) return false;
  let i=0;
  while (i<a.length && a[i]===b[i]) ++i;
  return a.slice(i+Number(a.length>=b.length))===b.slice(i+Number(b.length>=a.length));
}
function indexTracks() {
  MT.clear();
  tracksById.clear();
  acTitles.clear();
  acArtists.clear();
  function add(map, key, track) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(track);
  }
  for (const track of MI) {
    tracksById.set(String(track.id),track);
    add(MT,NR(track.t),track);
    const title = acForms(track.t), artists = track.a.map(acForms);
    acKeys.set(track,{title,artists});
    title.forEach(k => add(acTitles,k,track));
    artists.flat().forEach(k => add(acArtists,k,track));
  }
  spotifyMatchRows = new Map(SPOTIFY_MATCHES.map(row => [row.spotify_id,row]));
  spotifyMatches = new Map(SPOTIFY_MATCHES.filter(row => row.status !== "Не совпадает")
    .map(row => [row.spotify_id,String(row.yandex_id)]));
  window.__AC_SPOTIFY_MATCHES = SPOTIFY_MATCHES;
}
indexTracks();
function LA(item, spotifyId) {
  if (!item || spotifyMatchRows.get(spotifyId)?.status === "Не совпадает") return null;
  const mapped = tracksById.get(spotifyMatches.get(spotifyId));
  if (mapped?.u) return mapped.u;
  const title = acForms(item.name);
  const artists = (item.artists || []).map(a => acForms(typeof a === "string" ? a : a?.name)).filter(a=>a.length);
  if (!title.length || !artists.length) return null;
  const duration = Number(item.duration?.milliseconds || item.durationMs || item.duration_ms);
  const candidates = new Set(title.flatMap(key => acTitles.get(key) || []));
  const mask = item.name.includes("*") && new RegExp("^"+item.name.split(/\*+/).map(s=>NR(s).replace(/ /g,"")).join(".*")+"$","u");
  if (duration || mask) {
    for (const key of artists.flat()) for (const track of acArtists.get(key)||[]) candidates.add(track);
  }
  let best = -1, url = null;
  for (const track of candidates) {
    const keys = acKeys.get(track);
    const timed = duration>0 && track.durationMs>0 && Math.abs(track.durationMs-duration)<=1000;
    const exact = keys.title.some(k => title.includes(k));
    const masked = mask && mask.test(keys.title[0]);
    if (!exact && !masked && !(timed && acOneEdit(keys.title[0],title[0]))) continue;
    const count = artists.filter(a => keys.artists.some(b => b.some(k => a.includes(k)))).length;
    if (!count && !(exact && timed && artists.some(a=>keys.artists.some(b=>acOneEdit(a[0],b[0]))))) continue;
    // Prefer a complete artist set and corroborating duration. Ties stay on Spotify.
    const full = count && count===artists.length && count===keys.artists.length;
    const score = (exact ? 32 : masked ? 16 : 0) + (count ? 8 : 0) + (full ? 4 : 0) + (timed ? 2 : 0)
      + Number(title[0]===keys.title[0]);
    if (score>best) { best=score; url=track.u; }
    else if (score===best && track.u!==url) url=null;
  }
  return url;
}
function FI(){return LA(Spicetify.Player.data&&Spicetify.Player.data.item, v())}
function FN(it){return LA(it, it && (it.uri || '').split(':').pop())}
window.__AC_LOOKUP = function (id, title, artists, durationMs) {
  if (spotifyMatchRows.get(String(id || ""))?.status === "Не совпадает") return null;
  if (id && typeof w==="function" && w().has(id)) return null;
  const legacy=id && window.__AC_DB && E(id,window.__AC_DB);
  return legacy || LA({name:title,artists,durationMs}, id);
};
window.__AC_LOOKUP_DIAG = function (id, title, artists) {
  const spotifyId = String(id || "");
  const itemArtists = (artists || []).map((name) => NR(name && name.name ? name.name : name)).filter(Boolean);
  const noReplaceRule = spotifyMatchRows.get(spotifyId);
  if (noReplaceRule && noReplaceRule.status !== "Не совпадает") { /* positive/manual match */ }
  if (noReplaceRule && noReplaceRule.status === "Не совпадает") {
    return {
      spotifyTrackId: spotifyId,
      title: String(title || ""),
      artists: itemArtists,
      resolved: false,
      reason: "manual-match-tag-not-a-match",
      manualMatch: noReplaceRule
    };
  }
  const mappedId = spotifyMatches.get(spotifyId) || null;
  const mappedTrack = mappedId && tracksById.get(String(mappedId));
  const titleKey = NR(title);
  const titleHits = MT.get(titleKey) || [];
  const artistHits = titleHits.filter((track) =>
    Array.isArray(track.a) && track.a.some((artist) => itemArtists.includes(NR(artist)))
  );
  const urls = [...new Set(artistHits.map((track) => track.u).filter(Boolean))];
  const url = LA({name: title, artists: itemArtists.map((name) => ({name}))}, spotifyId);
  const selectedTrack = url && MI.find(track => track.u === url);
  let reason = "no-match";
  if (mappedTrack && mappedTrack.u) reason = "manual-match";
  else if (urls.length === 1) reason = "unique-title-and-artist-match";
  else if (url) reason = "alternate-spelling-or-duration";
  else if (urls.length > 1) reason = "ambiguous-multiple-replacements";
  else if (!titleHits.length) reason = "title-not-in-index";
  else if (!itemArtists.length) reason = "artist-metadata-missing";
  else reason = "artist-does-not-match";
  return {
    spotifyTrackId: spotifyId || null,
    title: String(title || ""),
    normalizedTitle: titleKey,
    artists: itemArtists,
    mappedYandexId: mappedId,
    mappedTrackFound: !!(mappedTrack && mappedTrack.u),
    titleCandidates: titleHits.length,
    titleAndArtistCandidates: artistHits.length,
    uniqueReplacementUrls: urls.length,
    candidates: artistHits.slice(0, 20).map((track) => ({
      yandexTrackId: String(track.id),
      title: track.t,
      artists: track.a,
      replacementUrl: track.u
    })),
    selectedReplacement: selectedTrack ? {
      yandexTrackId: String(selectedTrack.id),
      title: selectedTrack.t,
      artists: selectedTrack.a,
      replacementUrl: selectedTrack.u,
      selection: mappedTrack && mappedTrack.u ? "manual-spotify-match" : "unique-title-and-artist"
    } : null,
    replacementUrl: url || null,
    resolved: !!url,
    reason: reason
  };
};

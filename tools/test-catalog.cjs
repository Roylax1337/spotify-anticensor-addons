// node tools/test-catalog.cjs — offline checks for the mobile selection rules.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(require("node:path").join(__dirname,file),"utf8");
const ctx = {
  window: {},
  localStorage: {getItem:()=>null},
  SPOTIFY_MATCHES: JSON.parse(read("../data/spotify-matches.json")),
  MI: JSON.parse(read("../data/merged.json")).map(t=>({...t,u:t.url}))
};
vm.runInNewContext(read("index-runtime.js")+"\n"+read("native-playback.js"),ctx);
const find = (title, artists, ms, id) =>
  ctx.window.__AC_LOOKUP(id,title,artists,ms)?.split("/").pop() || null;
const artists = ["Юпи","FORTUNA 812"];
assert.equal(find("Ангел",artists),"123214891");
assert.equal(find("Ангел - Sped Up",artists),"123214892");
assert.equal(find("Ангел (Slowed)",artists),"123214893");
assert.equal(find("Ангел (Remix)",artists),null);
assert.equal(find("Кайфoград",["Slava KPSS"]),"117219738");
assert.equal(find("Кокаин",[],0,"67HNa65y6RRMffGxf53ew9"),"45551598");
assert.equal(find("Cristal & МОЁТ",["MORGENSHTERN"]),null);
assert.equal(find("Cristal & МОЁТ",[],0,"45jJ6Q9LYboGyjH0vuOhM2"),null);
const unknown="0000000000000000000000";
for (const row of ctx.SPOTIFY_MATCHES) {
  const expected=row.status==="Не совпадает" ? null : row.yandex_id;
  assert.equal(find(row.spotify_title,row.artists,0,row.spotify_id),expected,row.spotify_id);
}
for (const credit of ["Skryptonite","Scriptonite","Skriptonit","Skryptonite,104","Skryptonite & 104",
                      "Skryptonite feat. 104","Skryptonite;104","Skryptonite、104","104, Skryptonite"]) {
  assert.equal(find("Цепи",[credit],207000,unknown),"48592062");
  assert.equal(find("Цепи",[credit]),"48592062");
}
for (const credit of ["Other, 104","Gruppa Skryptonite"])
  assert.equal(find("Цепи",[credit],207000,unknown),null);
// Both live manifests currently omit this length. Use the iOS test fixture.
const chains=ctx.MI.find(t=>t.id==="48592062");
const savedDuration=chains.durationMs;
chains.durationMs=207206;
assert.equal(find("Цепи",["Skryptonite"],221000,unknown),null);
chains.durationMs=savedDuration;
assert.equal(find("Девочка с каре",["МУККА"],0,unknown),"50400505");
assert.equal(find("Девочка с каре (Пиано)",["МУККА"],0,unknown),"50400506");
assert.equal(find("Кокаин",["Не будите спящих"],0,unknown),null);
assert.equal(find("Ангел (feat. Guest) — Slowed",artists),"123214893");
assert.equal(find("Ангел (Slowed) [ft. Guest]",artists),"123214893");
assert.equal(find("Ангел (feat. Band Remix)",artists),null);
assert.equal(find("Ангел — Лайв",artists),null);
const uri="spotify:track:"+unknown;
const player=ctx.acTrackInfo({uri,name:"Цепи",artists:[{name:"Skryptonite"}],durationMs:207000});
const next=ctx.acTrackInfo({uri,metadata:{title:"Цепи","artist_name:1":"104",artist_name:"Скриптонит"}});
const merged=ctx.acSupplement(player,next);
assert.equal(merged.artists.join(","),"Скриптонит,104");
assert.equal(merged.durationMs,207000);
for (const incompatible of [{uri:uri+"x"},{name:"Цепи (Live)"},{artists:["Other","104"]},{durationMs:221000}])
  assert.equal(ctx.acSupplement(player,{...next,...incompatible}),player);
ctx.acRemember(unknown,merged);
assert.equal(find("",[],0,unknown),"48592062");
ctx.acRemember(unknown,{...player,name:"Цепи (Live)"});
assert.equal(find("Цепи",["Skryptonite"],0,unknown),null);
for (const track of ctx.MI) assert.ok(ctx.acSource(track.u).endsWith("-"+track.id));

ctx.MI=[
  {id:"1",u:"/1",t:"Song",a:["Band"],durationMs:135997},
  {id:"2",u:"/2",t:"Song",a:["Band","Guest"],durationMs:143491},
  {id:"3",u:"/3",t:"Song",a:["Band"],fallback:true},
  {id:"4",u:"/4",t:"Кайфоград",a:["Артист"],durationMs:153600}
];
ctx.SPOTIFY_MATCHES=[];
ctx.indexTracks();
assert.equal(find("Song",["Band"]),null);
assert.equal(find("Song",["Band","Guest"]),"2");
assert.equal(find("Song",["Band"],136300),"1");
assert.equal(find("Song",["Band","Guest"],136300),null);
assert.equal(find("Song (Live)",["Band"]),null);
assert.equal(find("Кайфогард",["Артист"]),null);
assert.equal(find("Кайфогард",["Артист"],153500),"4");
ctx.MI=[
  {id:"1",u:"/1",t:"Song",a:["Artist"]},
  {id:"2",u:"/2",t:"Song",a:["Guest","Artist"]},
  {id:"3",u:"/3",t:"Song",a:["Artist & Band"]},
  {id:"4",u:"/4",t:"Song",a:["Artist"],v:["radio edit","edit"]},
  {id:"5",u:"/5",t:"You Only Live Once",a:["Artist"],v:["live"]},
  {id:"6",u:"/6",t:"Только",a:["Элджей"],v:["acoustic"]},
  {id:"7",u:"/7",t:"Song",a:["Пошлая Молли"],v:["remix"]}
];
ctx.indexTracks();
assert.equal(find("Song",["Artist"],0,unknown),"1");
assert.equal(find("Song",["Guest,Artist"]),"2");
assert.equal(find("Song",["Artist & Band"]),"3");
assert.equal(find("Song — Radio Edit",["Artist"]),"4");
assert.equal(find("You Only Live Once",["Artist"]),"5");
assert.equal(find("Только (Unplugged)",["Allj"]),"6");
assert.equal(find("Толь*о",["Элджей"]),null);
assert.equal(find("Song [Ремикс]",["Poshlaya Molly"]),"7");
ctx.SPOTIFY_MATCHES=["1","2"].map(yandex_id=>({spotify_id:unknown,yandex_id,status:"verified_review"}));
ctx.indexTracks();
assert.equal(find("Song",["Artist"],0,unknown),null);
console.log("Catalog OK");

// node tools/test-catalog.cjs — offline checks for the mobile selection rules.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(require("node:path").join(__dirname,file),"utf8");
const ctx = {
  window: {},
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
console.log("Catalog OK");

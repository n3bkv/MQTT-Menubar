"use strict";
// Shared by the native JavaScriptCore model and the offline demo.
const BROKER_IDS=Object.freeze(["A","B","C","D"]);
var profileOrder;
var WEEK=604800000, historyDirty=false, config, records, catalogs, skippedBySource;
function clearData() {
  profileOrder=new Map();
  config={items:[],labels:true,icon:true}; records=new Map(); historyDirty=false; forgetDiscovery();
}
function forgetDiscovery(source){
  if(!source){
    catalogs={};skippedBySource={};
    for(const id of BROKER_IDS){catalogs[id]=new Map();skippedBySource[id]=0;}
  }
  else {catalogs[source].clear();skippedBySource[source]=0;}
}
clearData();
function sourceOf(r){return r.source||"A";}
function keyOf(r){return JSON.stringify([sourceOf(r),r.topic,r.path]);}
function server(net,source){return net.servers?net.servers[source]:net;}
function connections(net){return net.servers?BROKER_IDS.map(id=>net.servers[id]).filter(n=>n&&n.enabled!==false):[net];}
function topics(source="A"){return Array.from(new Set(config.items.filter(x=>sourceOf(x)===source).map(x=>x.topic)));}
function tidy(t,len){return String(t).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,len);}
function validTopic(t){return typeof t==="string"&&t.length>0&&t.length<=512&&!/[+#\x00-\x1f\x7f]/.test(t);}
function validPath(p){return typeof p==="string"&&p.length<=512&&(!p||p[0]==="/")&&!/~(?![01])/.test(p);}
function autoName(t,p){
  let s=(p||t).split("/").filter(Boolean).pop()||"Reading";
  return tidy(s.replace(/~1/g,"/").replace(/~0/g,"~").replace(/[_-]+/g," ").replace(/^./,c=>c.toUpperCase()),32)||"Reading";
}
function validate(c) {
  if(!c || !Array.isArray(c.items)||c.items.length>12) return "Choose up to 12 dashboard readings.";
  if(c.items.filter(x=>x&&x.pin).length>4) return "Unpin a reading first. The menu bar holds four.";
  let ids=new Set();
  for(let x of c.items) {
    if(!x||!validTopic(x.topic))return "Enter an exact topic without + or # (up to 512 characters).";
    if(x.source!==undefined && !BROKER_IDS.includes(x.source))return "Choose an MQTT server from A to D.";
    if(!validPath(x.path))return "Use a JSON path such as /weather/temp or leave it blank.";
    if(ids.has(keyOf(x)))return "That broker, topic and field are already on the dashboard.";
    ids.add(keyOf(x));
    if(!["label","unit","short"].every(k=>typeof x[k]==="string"))return "Check the reading labels.";
    if(!Number.isInteger(x.precision)||x.precision< -1||x.precision>6)return "Choose a decimal precision.";
  }
  return "";
}
function configure(c,positions=null) {
  let err=validate(c); if(err)return err;
  let next=new Map(),seed=[];
  let items=c.items.map((x,i)=>{
    let id=keyOf(x);
    if(!records.has(id)&&catalogs[sourceOf(x)].has(x.topic))seed.push(id);
    next.set(id,records.get(id)||{at:0,value:null,retained:false,points:[],events:[],issue:""});
    return {source:sourceOf(x),topic:x.topic,path:x.path,label:tidy(x.label,32)||autoName(x.topic,x.path),
      short:tidy(x.short,8),unit:tidy(x.unit,10),precision:x.precision,pin:!!x.pin,wide:!!x.wide,
      color:[0,1,2,3,4,5].includes(x.color)?x.color:i%6,
      style:["area","line","step"].includes(x.style)?x.style:"area"};
  });
  profileOrder=positions||new Map(items.map((x,i)=>[keyOf(x),i]));
  config={items,labels:!!c.labels,icon:!!c.icon};records=next;
  for(let x of items){
    if(!seed.includes(keyOf(x)))continue;
    let found=catalogs[sourceOf(x)].get(x.topic),f=found.fields.find(field=>field.path===x.path);
    if(f)applyValue(records.get(keyOf(x)),f.value,found.at,found.retained);
  }
  historyDirty=true;
  return "";
}
// Each profile is stored separately. Keep the original A file format for upgrades.
function archive(source="A"){
  let items=[],entries=[],positions=[];
  config.items.forEach((x,i)=>{
    if(sourceOf(x)!==source)return;
    let {source:unused,...item}=x;
    items.push(item);positions.push(i);
    entries.push([JSON.stringify([x.topic,x.path]),records.get(keyOf(x))]);
  });
  return JSON.stringify({version:1,config:{...config,items},positions,records:entries});
}
// Replace one endpoint without disturbing the other sessions, even on errors.
function loadProfile(source,raw,now){
  if(!BROKER_IDS.includes(source))return "Unknown broker.";
  try{
    const d=raw?JSON.parse(raw):{version:1,config:{labels:true,icon:true,items:[]},records:[]};
    if(d.version!==1||validate(d.config)||!Array.isArray(d.records))throw Error();
    let incoming=d.config.items.map(x=>({...x,source}));
    const next=config.items.filter(x=>sourceOf(x)!==source);
    // Hold absolute ranks as profiles arrive. Inserting into a partial list
    // would lose the slots reserved for brokers that have not loaded yet.
    const ranks=new Map(next.map((x,i)=>[keyOf(x),profileOrder.get(keyOf(x))??i]));
    const slots=d.positions;
    incoming.forEach((x,i)=>{
      const valid=Array.isArray(slots)&&Number.isInteger(slots[i])&&slots[i]>=0&&slots[i]<12;
      ranks.set(keyOf(x),valid?slots[i]:source==="A"?i:12+i);
    });
    next.push(...incoming);
    next.sort((a,b)=>ranks.get(keyOf(a))-ranks.get(keyOf(b)));
    const merged={items:next,labels:source==="A"?d.config.labels:config.labels,icon:source==="A"?d.config.icon:config.icon};
    const err=validate(merged);
    if(err)return err+" Free up space on the other servers before switching.";
    const restored=new Map(),valid=new Set(incoming.map(keyOf));
    for(let [id,r] of d.records) {
      let [topic,path]=JSON.parse(id),key=keyOf({source,topic,path});
      if(!valid.has(key)||!Number.isFinite(r.at)||!Array.isArray(r.points)||!Array.isArray(r.events))throw Error();
      r.points=r.points.filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&p[0]>=now-WEEK).slice(-10081);
      r.events=r.events.filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&p[0]>=now-WEEK).slice(-200);
      r.session=false;restored.set(key,r);
    }
    const dirty=historyDirty;
    forgetDiscovery(source);
    for(const old of config.items)if(sourceOf(old)===source)records.delete(keyOf(old));
    configure(merged,ranks);
    for(const [key,r] of restored)records.set(key,r);
    historyDirty=dirty;
    return "";
  }catch(_){return "Could not read saved history for broker "+source+".";}
}
function restore(raw,now){
  clearData();return !loadProfile("A",raw,now);
}
function disconnected(source="A"){
  for(const x of config.items)if(sourceOf(x)===source)records.get(keyOf(x)).session=false;
}
function jsonPointer(obj,path) {
  if(!path) return obj;
  for(let part of path.slice(1).split("/")){
    let k=part.replace(/~1/g,"/").replace(/~0/g,"~");
    if(!obj||typeof obj!=="object"||!Object.prototype.hasOwnProperty.call(obj,k))return undefined;
    obj=obj[k];
  }
  return obj;
}
function decode(raw){
  const s=raw.trim();
  if(!s)return null;
  try{return JSON.parse(s);}catch(_){return s;}
}
function scalar(val) {
  if(typeof val==="string"){
    val=tidy(val,180);
    if(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(val)&&Number.isFinite(+val))return +val;
    return val||null;
  }
  return typeof val==="boolean"||Number.isFinite(val)?val:null;
}
function fieldsOf(obj) {
  let fields=[],budget=512;
  function walk(v,p,d){
    if(d>12||p.length>512||budget--<=0||fields.length>=128)return;
    if(v&&typeof v==="object"){
      for(let k of Object.keys(v)){
        if(budget<=0||fields.length>=128)break;
        walk(v[k],p+"/"+k.replace(/~/g,"~0").replace(/\//g,"~1"),d+1);
      }
    } else {
      let value=scalar(v);
      if(value!==null) fields.push({path:p,sample:tidy(value,60),value});
    }
  }
  walk(obj,"",0);return fields;
}
function ingest(topic,raw,now,retained,discover,source="A"){
  if(!BROKER_IDS.includes(source))return false;
  const catalog=catalogs[source];
  if(!validTopic(topic))return false;
  let items=config.items.filter(x=>sourceOf(x)===source&&x.topic===topic);
  if(!discover&&!items.length)return false;
  let data=decode(raw);
  if(discover && (discover===true || (discover==="#"?!topic.startsWith("$"):
    topic===discover.slice(0,-2)||topic.startsWith(discover.slice(0,-1))))){
    if(catalog.has(topic)||catalog.size<500) {
      let fields=fieldsOf(data);
      catalog.set(topic,{topic,fields,at:now,retained:!!retained});
    } else skippedBySource[source]++;
  }
  for(let item of items){
    let r=records.get(keyOf(item)),rawValue=jsonPointer(data,item.path),v=scalar(rawValue);
    if(v===null) {
      r.issue=rawValue&&typeof rawValue==="object"?"Choose a JSON field":rawValue===undefined?"Field missing":"Empty payload";
      historyDirty=true;continue;
    }
    applyValue(r,v,now,retained);
  }
  return true;
}
function applyValue(r,v,now,retained){
    let n=typeof v==="boolean"?Number(v):typeof v==="number"?v:null;
    if(r.value!==v || !r.at) {
      r.events.push([now,v,!!retained]);
      if(r.events.length>200) r.events.shift();
    }
    r.value=v;r.at=now;r.session=true;r.retained=!!retained;r.issue="";
    let points=r.points;
    while(points.length&&points[0][0]<now-WEEK) points.shift();
    while(r.events.length&&r.events[0][0]<now-WEEK)r.events.shift();
    // Retained publications have no known measurement time. Do not invent a new point on reconnect.
    if(n!==null&&!retained){
      if(points.length&&Math.floor(points[points.length-1][0]/60000)===Math.floor(now/60000))points.pop();
      points.push([now,n]);
      if(points.length>10081)points.shift();
    }
    historyDirty=true;
}
function format(x,v,compact=false) {
  if(v==null)return "–";
  let t=typeof v==="number"?(x.precision<0?String(+v.toFixed(3)):v.toFixed(x.precision)):typeof v==="boolean"?(v?"On":"Off"):String(v);
  if(compact&&Array.from(t).length>14)t=Array.from(t).slice(0,13).join("")+"…";
  return t+(x.unit?(compact||/^[%°]/.test(x.unit)?"":" ")+x.unit:"");
}
function feedState(r,now,net,topic) {
  if(net.enabled===false)return "Disabled";
  if(net.denied&&net.denied.includes(topic))return "Denied";
  if(!net.connected)return "Offline";
  if(r.issue)return r.issue;
  if(!r.at)return "Waiting";
  if(!r.session)return "Cached";
  if(net.stale && now-r.at>net.stale*60000)return "Stale";
  return r.retained?"Retained":"Live";
}
function barTitle(c,rows) {
  let shown=c.items.map((x,i)=>({x,r:rows[i]})).filter(a=>a.x.pin);
  if(!shown.length)return "MQTT";
  return shown.map(({x,r})=>{
    let flag=["Disabled","Cached","Offline","Stale","Denied","Field missing","Empty payload","Choose a JSON field"].includes(r.state)?"!":r.state==="Retained"?"~":"";
    return flag+(c.labels?(x.short||x.label.slice(0,6))+" ":"")+format(x,r.value,true);
  }).join("  ");
}
function summary(now,net){
  let rows=config.items.map(x=>{
    let r=records.get(keyOf(x));return {value:r.value,state:feedState(r,now,server(net,sourceOf(x)),x.topic)};
  });
  let title=barTitle(config,rows);
  const all=connections(net),up=all.filter(n=>n.connected).length;
  if(all.length&&!up&&!config.items.some(x=>x.pin))title="! "+title;
  return {title,icon:config.icon,state:!all.length?"No active brokers":up===all.length?"Connected":up?"Partially connected":"Offline",
    info:config.items.map((x,i)=>sourceOf(x)+" · "+x.label+"   "+format(x,rows[i].value)+"  ·  "+rows[i].state).join("\n")};
}
function reducePoints(a,bins){
  if(a.length<=bins*2)return a;
  let out=[a[0]],step=Math.ceil(a.length/bins);
  for(let i=0;i<a.length;i+=step){
    let low=i,high=i;
    for(let j=i+1;j<Math.min(i+step,a.length);j++){
      if(a[j][1]<a[low][1])low=j;
      if(a[j][1]>=a[high][1])high=j;
    }
    for(let k of [Math.min(low,high),Math.max(low,high)]) if(out[out.length-1]!==a[k])out.push(a[k]);
  }
  if(out[out.length-1]!==a[a.length-1]) out.push(a[a.length-1]);
  return out;
}
function viewJSON(now,net,hours,active){
  if(![1,6,24,168].includes(hours))hours=6;
  let cutoff=now-hours*3600000;
  let rows=config.items.map((x,i)=>{
    let r=records.get(keyOf(x)),points=r.points.filter(p=>p[0]>=cutoff);
    let stats=null;
    if(points.length){
      let vals=points.map(p=>p[1]);
      stats={min:Math.min(...vals),max:Math.max(...vals),avg:vals.reduce((a,b)=>a+b,0)/vals.length,count:vals.length};
    }
    return {at:r.at,value:r.value,state:feedState(r,now,server(net,sourceOf(x)),x.topic),retained:r.retained,stats,
      points:reducePoints(points,i===active?440:80),
      events:i===active?r.events.filter(p=>p[0]>=cutoff).slice(-50).reverse():[]};
  });
  const discovery={};
  for(const source of BROKER_IDS){
    discovery[source]={catalog:Array.from(catalogs[source].values()).map(x=>({topic:x.topic,count:x.fields.length,retained:x.retained})),skipped:skippedBySource[source]};
  }
  return JSON.stringify({config,net,hours,rows,active,now,summary:summary(now,net),discovery});
}
function sampleJSON(t,source="A"){
  let sample=catalogs[source].get(t);
  return JSON.stringify({source,topic:t,fields:sample?sample.fields.map(f=>({path:f.path,sample:f.sample})):[]});
}

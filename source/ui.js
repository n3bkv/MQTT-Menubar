"use strict";
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const palette=["#63e2c4","#80c7ff","#ffc072","#c2a3ff","#ff929c","#b5df78"];
const paths={
  logo:"M1 13h4l3-9 5 16 3-11 2 4h5",
  settings:"M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4v4h4V4Zm5 6v4h4v-4ZM6 16v4h4v-4Z",
  diag:"M4 19v-4m5 4V9m6 10V4m5 15v-7",
  layout:"M3 4h7v6H3Zm11 0h7v6h-7ZM3 14h7v6H3Zm11 0h7v6h-7Z",
  plus:"M12 5v14M5 12h14",back:"m14 5-7 7 7 7",next:"m10 5 7 7-7 7",
  pin:"M8 3h8l-1 8 4 4H5l4-4ZM12 15v6",up:"m6 15 6-6 6 6",down:"m6 9 6 6 6-6",
  edit:"m4 16 12-12 4 4L8 20H4ZM13 7l4 4",
  time:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2",
  scan:"M4 9a9 9 0 0 1 16 0M7 12a6 6 0 0 1 10 0M10 15a3 3 0 0 1 4 0M12 18v1",
  close:"M6 6l12 12M6 18 18 6"
};
function icon(k,size=17){return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';}
function btn(id,text,style="",ic=""){return '<button id="'+id+'" class="control '+style+'">'+(ic?icon(ic,16):"")+esc(text)+'</button>';}
function symbol(name,action,i,title,style=""){return '<button data-act="'+action+'" data-i="'+i+'" class="symbol '+style+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+icon(name,15)+'</button>';}
function field(id,label,value="",type="text",extra=""){return '<label class="field">'+esc(label)+'<input type="'+type+'" id="'+id+'" value="'+esc(value)+'" spellcheck="false" '+extra+'></label>';}
function check(id,label,on){return '<label class="check"><input type="checkbox" id="'+id+'" '+(on?"checked":"")+'>'+esc(label)+'</label>';}
function choose(id,label,values,v){return '<label class="field">'+esc(label)+'<select id="'+id+'">'+values.map(([key,name])=>'<option value="'+esc(key)+'" '+(key===v?"selected":"")+'>'+esc(name)+'</option>').join("")+'</select></label>';}
function pair(l,v){return '<div class="line row"><span>'+esc(l)+'</span><b>'+esc(v)+'</b></div>';}
function age(t){let s=Math.max(0,Math.floor((m.now-t)/1000));return !t?"No data":s<60?s+"s ago":s<3600?Math.floor(s/60)+"m ago":s<86400?Math.floor(s/3600)+"h ago":Math.floor(s/86400)+"d ago";}
function stamp(t,date=false){let d=new Date(t);return date?(d.getMonth()+1)+"/"+d.getDate():String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");}
function badge(state){return '<span class="status '+(state==="Live"?"ok":state==="Retained"?"":"warn")+'">'+esc(state)+'</span>';}
function ranges(){return '<div class="tabs">'+[1,6,24,168].map(h=>'<button data-hours="'+h+'" class="'+(h===m.hours?"active":"")+'">'+(h===168?"7d":h+"h")+'</button>').join("")+'</div>';}
function title(t,extra=""){return '<div class="row top"><h2 class="cut" title="'+esc(t)+'">'+esc(t)+'</h2>'+extra+'</div>';}
function warn(t){return t?'<div class="note">'+esc(t)+'</div>':"";}
function toast(t){$("toast").textContent=t;$("toast").hidden=false;clearTimeout(toaster);toaster=setTimeout(()=>$("toast").hidden=true,3500);}
function act(id,fn){if($(id))$(id).onclick=fn;}
function send(cmd,data={}){if(preview)return demoAction(cmd,data);window.webkit.messageHandlers.mqttmenubar.postMessage({cmd,...data});}
let m,page="home",preview=false,toaster,idx=-1,editing=-1,swatch=0,hover=null,prior="home",results=[],pendingSample="",filter="#",draftFields=[];
let browseSource="A",settingsSource="A";
const endpoint=id=>m.net.servers[id];
const sourceLabel=id=>id+" · "+endpoint(id).name;
function picker(id,value,includeDisabled=false){
  return choose(id,"MQTT server",BROKER_IDS.filter(k=>includeDisabled||endpoint(k).enabled||value===k)
     .map(k=>[k,sourceLabel(k)+" ("+endpoint(k).host+(endpoint(k).enabled?"":", disabled")+")"]),value);
}
const body=$("content"),foot=$("foot");
$("logo").innerHTML=icon("logo",27);$("gear").innerHTML=icon("settings",19);$("diagnose").innerHTML=icon("diag",18);
act("gear",()=>go(page==="mqtt"?"home":"mqtt"));act("diagnose",()=>go(page==="diag"?"home":"diag"));
function closeEditor(){
  if($("pass"))$("pass").value="";
  pendingSample="";draftFields=[];hover=null;results=[];if(m)m.discovery={};
  page="closed";body.innerHTML="";foot.innerHTML="";
}
function paint(json,next,notice){
  m=JSON.parse(json);
  if(!endpoint(browseSource).enabled)browseSource=BROKER_IDS.find(id=>endpoint(id).enabled)||"A";
  $("site").textContent="MQTT Menubar";
  const online=connections(m.net);
  $("connection").innerHTML=online.map(n=>{
    const ok=n.connected&&!n.denied.length;
    const caption=online.length>2?n.source:n.source+" "+n.host;
    const hint=n.source+" · "+n.name+" · "+n.host+":"+n.port+" · "+n.phase;
    return '<span class="'+(ok?"ok":"warn")+'" aria-label="'+esc(hint)+'" title="'+esc(hint)+'"><span class="dot"></span>'+esc(caption)+'</span>';
  }).join(" &nbsp; · &nbsp; ")+(online.length>2?' &nbsp; '+online.filter(n=>n.connected).length+' of '+online.length+' online':'');
  if(!online.length)$("connection").textContent=BROKER_IDS.some(k=>endpoint(k).host)?"All brokers disabled":"No broker configured";
  if(page==="mqtt")for(const id of BROKER_IDS)if($("broker"+id))$("broker"+id).innerHTML=brokerTab(id);
  if(preview)$("mockBar").textContent=(m.config.icon?"∿  ":"")+m.summary.title;
  if(next)go(next);
  else if(page==="home")dashboard();
  else if(page==="detail")detail();
  else if(page==="browse")listTopics();
  else if(page==="diag")diagnostics();
  if(notice)toast(notice);
}
function go(to,options={}){
  if(to==="browse"&&!connections(m.net).length){
    to="mqtt";options={source:BROKER_IDS.find(id=>endpoint(id).host)||"A"};
  }
  if(to==="layout"&&!m.config.items.length)to="home";
  const old=page,scroll=body.scrollTop;
  if($("pass"))$("pass").value="";
  page=to;hover=null;$("toast").hidden=true;body.scrollTop=0;
  if(old==="browse"&&to!=="browse"&&endpoint(browseSource).enabled)send("scan",{filter:"",source:browseSource});
  if(to==="home") {
    idx=-1;foot.innerHTML=btn("layout","Edit dashboard","ghost","layout")+btn("add","Add reading","primary","plus");
    act("layout",()=>go("layout"));act("add",()=>go("browse"));$("add").disabled=m.config.items.length>=12;
    dashboard();
  } else if(to==="detail") {
    idx=options.index;foot.innerHTML=btn("back","Dashboard","ghost","back")+btn("change","Edit reading","","edit");
    act("back",()=>go("home"));act("change",()=>go("edit",{index:idx,from:"detail"}));
    detail();send("graph",{index:idx,hours:m.hours});
  } else if(to==="layout"){layout();if(old==="layout")body.scrollTop=scroll;}
  else if(to==="browse")browser();
  else if(to==="edit")editor(options);
  else if(to==="mqtt")broker(options.source||settingsSource);
  else if(to==="diag")diagnostics();
}
function dashboard(){
  let items=m.config.items;
  let note=Object.values(m.net.servers).map(b=>{
    const reason=[b.disk,b.issue,b.enabled&&!b.connected?b.phase+(b.retry?" · Retry in "+b.retry+"s":""):""].filter(Boolean).join(" ");
    return reason?b.source+" · "+reason:"";
  }).filter(Boolean).join("  /  ");
  if(!items.length&&!connections(m.net).length){
    const known=BROKER_IDS.find(id=>endpoint(id).host);
    body.innerHTML=warn(note)+'<div class="empty"><div class="logo">'+icon("scan",24)+'</div><h2>'+(known?"Enable a broker":"Connect your first broker")+'</h2>'+
      '<p>Choose up to four readings for your Mac menu bar. Click a reading on the dashboard to see its history.</p>'+
      btn("setup",known?"MQTT settings":"Set up a broker","primary","settings")+'</div>'+
      '<div class="panel space"><h3>What you need</h3><p class="space">Enter the hostname or IP address of an MQTT broker you can access. Check its port and whether it requires TLS or a login.</p>'+
      '<p class="space">MQTT Menubar subscribes to topics and stores readings on this Mac. It never publishes commands.</p></div>';
    foot.innerHTML=btn("firstQuit","Quit MQTT Menubar","ghost")+btn("firstDiag","Diagnostics","ghost","diag");
    act("firstQuit",()=>preview?resetDemo():send("quit"));act("firstDiag",()=>go("diag"));
    act("setup",()=>go("mqtt",{source:known||"A"}));return;
  }
  if(!items.length){
    body.innerHTML=warn(note)+'<div class="empty"><div class="logo">'+icon("scan",24)+'</div><h2>Choose your first topic</h2><p>Browse messages on your MQTT broker or enter an exact topic. Pin up to four readings to the menu bar.</p>'+btn("first","Browse topics","primary","scan")+'<button class="link" id="manual">Enter a topic manually</button></div><div class="panel space">'+connections(m.net).map(s=>pair("Broker "+s.source,s.host+":"+s.port)).join("")+'<button class="link space" id="setup">Change broker settings</button></div>';
    act("first",()=>go("browse"));act("manual",()=>go("edit",{from:"home"}));act("setup",()=>go("mqtt"));return;
  }
  body.innerHTML=title("Overview",ranges())+warn(note)+'<div id="grid">'+items.map((x,i)=>{
    let r=m.rows[i],c=palette[x.color],s=format({...x,unit:""},r.value);
    let spark=r.points.length&&typeof r.value!=="string"?chart(r,x,i,true):'<div class="event">'+icon("time",14)+(!r.at?"Awaiting a message":typeof r.value==="string"?"View changes":r.retained?"Retained snapshot":"No points in range")+'</div>';
    return '<button class="tile '+(x.wide?"wide":"")+'" data-open="'+i+'" title="'+esc(sourceOf(x)+" · "+x.topic+(x.path?" · "+x.path:""))+'" style="--color:'+c+'">'+
      '<div class="row"><div class="left"><div class="mark"></div><span class="cut tileLabel">'+esc(x.label)+'</span></div>'+(x.pin?'<span class="pin">'+icon("pin",14)+'</span>':"")+'</div>'+
      '<div class="reading '+(s.length+x.unit.length>10?"long":"")+'">'+esc(s)+(r.value!=null&&x.unit?'<span>'+esc(x.unit)+'</span>':"")+'</div>'+
      '<div class="spark">'+spark+'</div><div class="row"><small><span class="sourceTag '+sourceOf(x)+'" title="'+esc(sourceLabel(sourceOf(x)))+'">'+sourceOf(x)+'</span>'+age(r.at)+'</small>'+badge(r.state)+'</div></button>';
  }).join("")+'</div>';
}
function yText(v){
  if(Math.abs(v)>=1e6)return +(v/1e6).toFixed(2)+"M";
  if(Math.abs(v)>=10000)return +(v/1000).toFixed(2)+"k";
  return String(+v.toFixed(3));
}
function chart(r,x,id,mini){
  let a=r.points;
  if(!a.length)return '<div class="plotEmpty">No live samples in this range.<br>Retained values are shown separately.</div>';
  const w=mini?(x.wide?365:164):370,h=mini?43:188,L=mini?3:52,R=w-5,T=mini?4:9,B=h-(mini?4:26),now=m.now,start=now-m.hours*3600000,c=palette[x.color];
  let lo=r.stats.min,hi=r.stats.max;
  if(hi===lo){const delta=Math.max(1,Math.abs(hi)*.02);lo-=delta;hi+=delta;}
  let px=t=>+(L+(R-L)*(t-start)/(now-start)).toFixed(2),py=v=>+(B-(B-T)*(v-lo)/(hi-lo)).toFixed(2);
  let out='<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><defs><linearGradient id="grad'+id+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="'+c+'" stop-opacity=".32"/><stop offset="1" stop-color="'+c+'" stop-opacity=".01"/></linearGradient></defs>';
  if(!mini){
    for(let j=0;j<=4;j++){
      let v=lo+(hi-lo)*j/4,yy=py(v),t=start+(now-start)*j/4;
      out+='<path stroke="#354958" stroke-dasharray="3 4" d="M'+L+' '+yy+'H'+R+'"/><text fill="#9eb7cb" text-anchor="end" x="'+(L-7)+'" y="'+(yy+3)+'" font-size="10">'+yText(v)+'</text><text fill="#9eb7cb" x="'+px(t)+'" y="'+(h-4)+'" text-anchor="'+(j===0?"start":j===4?"end":"middle")+'" font-size="10">'+stamp(t,m.hours===168)+'</text>';
    }
  }
  const stale=endpoint(sourceOf(x)).stale;
  let gap=stale?Math.max(stale*60000,(now-start)/(mini?28:175)):Infinity;
  let parts=[];
  for(let j=0;j<a.length;j++){
    if(!j||a[j][0]-a[j-1][0]>gap)parts.push([]);
    parts[parts.length-1].push([px(a[j][0]),py(a[j][1])]);
  }
  for(let group of parts){
    let path=group.map(([xx,yy],i)=>!i?"M"+xx+" "+yy:x.style==="step"?"H"+xx+"V"+yy:"L"+xx+" "+yy).join(" ");
    if(x.style==="area")out+='<path d="'+path+' V'+B+' H'+group[0][0]+' Z" fill="url(#grad'+id+')"/>';
    out+='<path d="'+path+'" fill="none" stroke="'+c+'" stroke-width="'+(mini?1.65:2.1)+'" stroke-linecap="round" stroke-linejoin="round"/>';
    let end=group[group.length-1];
    if(group.length===1||group===parts[parts.length-1])out+='<circle cx="'+end[0]+'" cy="'+end[1]+'" r="'+(mini?2.4:3.2)+'" fill="'+c+'"/>';
  }
  return out+'</svg>';
}
function inspect(ratio){
  let r=m.rows[idx],x=m.config.items[idx],plot=$("plot");if(!plot||!r.points.length)return;
  let t=m.now-m.hours*3600000*(1-(370*ratio-52)/313),[at,v]=r.points.reduce((a,b)=>Math.abs(a[0]-t)<Math.abs(b[0]-t)?a:b);
  let p=plot.clientWidth*(52+313*(1-(m.now-at)/(m.hours*3600000)))/370;
  if(!$("tip"))plot.insertAdjacentHTML("beforeend",'<div id="hair"></div><div id="tip"></div>');
  $("hair").style.left=p+"px";
  $("tip").innerHTML=stamp(at,true)+" · "+stamp(at)+"<br><b>"+esc(format(x,v))+"</b>";
  $("tip").style.left=Math.max(0,Math.min(plot.clientWidth-$("tip").offsetWidth,p-$("tip").offsetWidth/2))+"px";
}
function detail(){
  let x=m.config.items[idx],r=m.rows[idx];if(!r)return go("home");
  let graph=typeof r.value!=="string";
  body.innerHTML=title(x.label,ranges())+'<div class="box"><div class="row"><div class="reading cut" style="color:'+palette[x.color]+'" title="'+esc(format(x,r.value))+'">'+esc(format(x,r.value))+'</div>'+badge(r.state)+'</div>'+
    '<p class="space">Last received · '+esc(r.at?new Date(r.at).toLocaleString():"Waiting")+'</p>'+
    (graph?'<div id="plot">'+chart(r,x,idx,false)+'</div>':'<p class="space break">'+esc(r.value)+'</p>')+
    (r.stats&&graph?'<div class="stats">'+[["Low","min"],["Average","avg"],["High","max"]].map(([k,f])=>'<div><small>'+k+'</small><b class="cut">'+esc(format({...x,unit:"",precision:f==="avg"?Math.max(x.precision,1):x.precision},r.stats[f]))+'</b></div>').join("")+'</div><p class="space">'+r.stats.count+' samples · '+esc(x.unit||"Raw values")+'</p>':"")+'</div>'+
    '<div class="panel space"><div class="cap">MQTT topic</div>'+pair("Server",sourceLabel(sourceOf(x)))+pair("Host",endpoint(sourceOf(x)).host)+'<p class="break space">'+esc(x.topic)+'</p>'+(x.path?pair("JSON field",x.path):"")+
    (r.retained?'<p class="hint space">Retained value. The original measurement time is unknown.</p>':"")+'</div>'+
    '<div class="box space"><h3>Recent changes</h3>'+(r.events.length?r.events.map(([t,v,ret])=>pair(stamp(t,true)+" · "+stamp(t)+(ret?" (retained)":""),format(x,v))).join(""):'<p class="space">No changes recorded in this range.</p>')+'</div>';
  if($("plot")){
    $("plot").onmousemove=e=>{let rect=$("plot").getBoundingClientRect();hover=(e.clientX-rect.left)/rect.width;inspect(hover);};
    $("plot").onmouseleave=()=>{hover=null;if($("tip")){$("tip").remove();$("hair").remove();}};
    if(hover!==null)inspect(hover);
  }
}
function copyConfig(){return JSON.parse(JSON.stringify(m.config));}
function persist(config,back="home"){
  let err=validate(config);
  if(err)return toast(err);
  send("layout",{config,back});
}
function layout(){
  let c=m.config,pins=c.items.filter(x=>x.pin).length,y=page==="layout"?body.scrollTop:0;
  body.innerHTML=title("Edit dashboard",'<span class="tag">'+c.items.length+' / 12 readings</span>')+
    '<div class="box"><div class="row"><h3>Menu bar</h3><small>'+pins+' of 4 pinned</small></div><div id="menuSample">'+esc((c.icon?"∿  ":"")+barTitle(c,m.rows))+'</div><div class="row">'+check("labels","Short labels",c.labels)+check("icon","Show icon",c.icon)+'</div></div>'+
    '<p class="space">Pin readings for the menu bar. Use the arrows to change their order in both views. Changes save immediately.</p>'+
    '<div id="layoutList" class="space">'+c.items.map((x,i)=>'<div class="line row">'+
    '<button class="left grow" data-act="edit" data-i="'+i+'"><div class="mark" style="width:8px;height:8px;border-radius:3px;flex:none;background:'+palette[x.color]+'"></div><div class="grow" style="text-align:left"><b class="cut" style="text-align:left">'+esc(x.label)+'</b><small class="cut" style="margin-top:4px">'+esc(sourceOf(x)+" · "+x.topic+(x.path?" · "+x.path:""))+'</small></div></button>'+
    '<div class="actions">'+symbol("pin","pin",i,x.pin?"Unpin from menu bar":"Pin to menu bar",x.pin?"chosen":"")+symbol("up","up",i,"Move up")+symbol("down","down",i,"Move down")+symbol("edit","edit",i,"Edit reading")+'</div></div>').join("")+'</div>';
  body.scrollTop=y;
  foot.innerHTML=btn("done","Done","ghost","back")+btn("add","Add reading","primary","plus");
  act("done",()=>go("home"));act("add",()=>go("browse"));
  $("add").disabled=c.items.length>=12;
  for(let k of ["labels","icon"])$(k).onchange=()=>persist({...c,[k]:$(k).checked},"layout");
  for(let b of body.querySelectorAll("[data-act]")) {
    let i=+b.dataset.i,a=b.dataset.act;
    b.disabled=a==="up"&&i===0||a==="down"&&i===c.items.length-1;
    b.onclick=()=>{
      if(a==="edit")return go("edit",{index:i,from:"layout"});
      let d=copyConfig();
      if(a==="pin")d.items[i].pin=!d.items[i].pin;
      else {let j=i+(a==="up"?-1:1);[d.items[i],d.items[j]]=[d.items[j],d.items[i]];}
      persist(d,"layout");
    };
  }
}
function browser(){
  const unused=BROKER_IDS.find(id=>!endpoint(id).host)||BROKER_IDS.find(id=>!endpoint(id).enabled);
  body.innerHTML=title("Browse topics",'<button class="link" id="manual">Enter manually</button>')+
    '<div class="box">'+picker("browseSource",browseSource)+
    (unused?'<button class="link space" id="moreServers">Set up another server</button>':"")+
    '<div class="row space"><div class="grow"><input id="filter" aria-label="Topic filter" placeholder="site/#" value="'+esc(filter)+'" spellcheck="false"></div>'+btn("scan","Scan","primary","scan")+'</div>'+
    '<p class="space">Scan for 60 seconds. Use # for ordinary topics, a prefix like home/# or $SYS/# for broker statistics.</p><div class="space" id="count"></div></div>'+
    '<div class="space"><input type="search" id="query" placeholder="Search received topic names" aria-label="Search topics"></div><div id="results" class="space"></div>';
  foot.innerHTML=btn("back","Dashboard","ghost","back")+btn("custom","Add manually","","plus");
  act("back",()=>go("home"));act("manual",()=>go("edit",{from:"browse"}));act("custom",()=>go("edit",{from:"browse"}));
  act("moreServers",()=>go("mqtt",{source:unused}));
  $("browseSource").onchange=()=>{
    let old=browseSource;
    browseSource=$("browseSource").value;pendingSample="";filter="#";
    send("scan",{filter:"",source:old});browser();
  };
  act("scan",()=>{
    if(endpoint(browseSource).scan)return send("scan",{filter:"",source:browseSource});
    filter=$("filter").value;
    if(!/^(?:[^+#\x00-\x1f]*\/)?#$/.test(filter))return toast("Use # or a prefix ending in /#.");
    send("scan",{filter,source:browseSource});
  });
  $("query").oninput=listTopics;
  listTopics();
}
function listTopics(){
  let n=endpoint(browseSource),data=m.discovery[browseSource],q=$("query").value.toLowerCase();
  results=data.catalog.filter(x=>x.topic.toLowerCase().includes(q)).sort((a,b)=>a.topic.localeCompare(b.topic));
  $("filter").disabled=!!n.scan;
  $("scan").textContent=n.scan?"Stop · "+n.remaining+"s":"Start scan";
  $("count").innerHTML=warn(n.scan&&n.denied.includes(n.scan)?"Filter denied. Try a narrower prefix or enter an exact topic.":!n.connected?n.phase:"")+
    '<small>'+data.catalog.length+' topics found'+(data.skipped?" · Limit reached. Try a narrower filter.":n.scan?" · Listening":"")+'</small>';
  let markup=results.map((x,i)=>'<button class="entry row" data-topic="'+i+'"><div class="grow"><div class="break">'+esc(x.topic)+'</div><small>'+(!x.count?"No readable sample":x.count===1?"1 reading":x.count+" readings")+(x.retained?" · Retained":"")+'</small></div>'+icon("next",14)+'</button>').join("");
  if(!markup)markup='<p class="box">'+(data.catalog.length?"No matching topics.":n.scan?"Waiting for retained messages or new publications. Quiet topics can be added manually.":"Start a scan to discover available readings. You can also enter an exact topic at any time.")+'</p>';
  if($("results")._last!==markup){$("results").innerHTML=markup;$("results")._last=markup;}
}
function showSample(json) {
  let found=JSON.parse(json);
  if(page!=="browse"||found.source!==browseSource||found.topic!==pendingSample)return;
  go("edit",{from:"browse",topic:found.topic,fields:found.fields});
}
function editor(options){
  editing=Number.isInteger(options.index)?options.index:-1;
  prior=options.from||"layout";
  draftFields=options.fields||[];
  let c=m.config,x=c.items[editing]||{source:browseSource,topic:options.topic||"",path:draftFields.length?draftFields[0].path:"",
    label:"",short:"",unit:"",pin:c.items.filter(i=>i.pin).length<4,wide:false,color:c.items.length%6,precision:-1,style:"area"};
  swatch=x.color;
  let fields=draftFields.map((f,i)=>[i,(f.path||"Whole message")+"  ·  "+f.sample]);
  body.innerHTML=title(editing<0?"Add reading":"Edit reading",'<span class="tag">'+(editing<0?"New":"#"+(editing+1))+'</span>')+
    '<div class="box">'+picker("readingSource",sourceOf(x))+'<div class="space"></div>'+field("topic","Exact MQTT topic",x.topic,"text",'maxlength="512" placeholder="site/room/temperature"')+
    (fields.length?'<div class="space">'+choose("found","Received fields",fields,0)+'</div>':"")+
    '<div class="space">'+field("path","JSON path (blank for a single value)",x.path,"text",'maxlength="512" placeholder="/sensor/temperature"')+'</div>'+
    '<p class="space" id="sample"></p></div>'+
    '<div class="box"><div class="row">'+field("label","Display name",x.label,"text",'maxlength="32"')+
    '<div style="width:100px">'+field("unit","Unit",x.unit,"text",'maxlength="10" placeholder="°F, W, %"')+'</div></div>'+
    '<div class="row space">'+field("short","Menu label",x.short,"text",'maxlength="8" placeholder="Optional"')+
    choose("precision","Decimal places",[[-1,"Auto"],...[0,1,2,3,4,5,6].map(k=>[k,k])],x.precision)+'</div>'+
    '<div class="row space">'+check("pin","Pin to menu bar",x.pin)+check("wide","Full-width card",x.wide)+'</div>'+
    '<div class="row space"><div class="grow">'+choose("style","Chart",[["area","Area"],["line","Line"],["step","Step"]],x.style)+'</div><div><small>Color</small><div id="colors">'+palette.map((p,i)=>'<button class="swatch '+(i===swatch?"on":"")+'" style="background:'+p+'" aria-label="Color '+(i+1)+'" data-color="'+i+'"></button>').join("")+'</div></div></div></div>'+
    (editing>=0?'<button class="red space" id="remove">Remove reading…</button><div id="confirm" class="note space" hidden>Remove this reading and its local history? The broker will be unchanged.<div class="row space">'+btn("keep","Keep")+btn("delete","Remove","red")+'</div></div>':"");
  function hint(){
    $("label").placeholder=autoName($("topic").value,$("path").value);
    const same=$("readingSource").value===sourceOf(x)&&$("topic").value===x.topic;
    if($("found"))$("found").disabled=!same;
    let f=same&&draftFields.find(f=>f.path===$("path").value&&x.topic===$("topic").value);
    $("sample").textContent=f?"Sample · "+f.sample:"Nested example /sensors/0/temp. Plain numbers, text and switches need no path.";
  }
  if($("found"))$("found").onchange=()=>{$("path").value=draftFields[+$("found").value].path;hint();};
  $("readingSource").onchange=$("topic").oninput=$("path").oninput=hint;hint();
  for(let b of body.querySelectorAll(".swatch"))b.onclick=()=>{swatch=+b.dataset.color;for(let a of body.querySelectorAll(".swatch"))a.classList.toggle("on",a===b);};
  foot.innerHTML=btn("cancel","Cancel","ghost")+btn("save",editing<0?"Add reading":"Save reading","primary");
  act("cancel",()=>go(prior,{index:editing}));
  act("save",()=>{
    let next=copyConfig(),item={source:$("readingSource").value,color:swatch,precision:+$("precision").value,pin:$("pin").checked,wide:$("wide").checked};
    for(let k of ["topic","path","label","short","unit","style"])item[k]=$(k).value;
    if(editing>=0)next.items[editing]=item;else next.items.push(item);
    if(editing>=0&&keyOf(item)!==keyOf(c.items[editing])&&!$("save").dataset.confirm){
      $("save").dataset.confirm="yes";$("save").textContent="Replace reading";
      return toast("A new server, topic or field starts a new history. Click Replace reading to continue.");
    }
    persist(next,prior==="layout"?"layout":"home");
  });
  act("remove",()=>{$("confirm").hidden=false;$("remove").hidden=true;$("confirm").scrollIntoView({block:"nearest"});});
  act("keep",()=>{$("confirm").hidden=true;$("remove").hidden=false;});
  act("delete",()=>{let next=copyConfig();next.items.splice(editing,1);persist(next,"layout");});
}
function brokerTab(id){
  const n=endpoint(id);
  const state=!n.host?"Empty":!n.enabled?"Disabled":!n.connected?"Offline":n.denied.length?"Limited":"Online";
  const tone=state==="Online"?"ok":(state==="Empty"||state==="Disabled")?"":"warn";
  return 'Broker '+id+'<small class="'+tone+'">'+state+'</small>';
}
function broker(id){
  settingsSource=id;
  let n=endpoint(id);
  body.scrollTop=0;
  body.innerHTML=title("MQTT settings",'<small>MQTT 3.1.1</small>')+
    '<div class="tabs serverTabs">'+BROKER_IDS.map(k=>'<button id="broker'+k+'" aria-pressed="'+(id===k)+'" class="'+(id===k?"active":"")+'">'+brokerTab(k)+'</button>').join("")+'</div>'+
    '<div class="box space">'+check("enabled","Enable Broker "+id,n.enabled||!n.host)+'<div class="space"></div>'+field("nickname","Broker "+id+" name",n.name,"text",'maxlength="40"')+
    '<div class="row space">'+field("host","Broker host",n.host,"text",'placeholder="IP address or hostname" autocapitalize="off"')+'<div style="width:85px">'+field("port","Port",n.port,"number",'min="1" max="65535"')+'</div></div>'+
    '<div class="space">'+check("tls","Use TLS",n.tls)+'</div><p id="transport" class="space"></p>'+
    '<div class="space">'+field("user","Username (optional)",n.user,"text",'autocomplete="off"')+'</div>'+
    '<div class="space">'+field("pass","Password","","password",'autocomplete="new-password" placeholder="'+(preview?"Disabled in preview":n.hasPassword?"Leave blank to keep":"Optional")+'"')+'</div>'+
    '<div class="space" '+(n.hasPassword?"":"hidden")+'>'+check("forget","Forget saved password",false)+'</div>'+
    '<p class="space">'+(preview?"Changes affect this preview only.":n.hasPassword?"Reenter the password when changing the host, port, TLS or username.":"Passwords are stored in macOS Keychain.")+'</p>'+
    '<div class="space">'+field("stale","Mark stale after this many minutes (0 disables)",n.stale,"number",'min="0" max="1440"')+'</div></div>'+
    '<p class="space">Save each server separately. Changing host, port, TLS or username opens a separate history for this server.</p>';
  foot.innerHTML=btn("cancel","Cancel","ghost")+btn("save",preview?"Preview settings":"Save & connect","primary");
  $("pass").disabled=preview;
  for(const k of BROKER_IDS)act("broker"+k,()=>{
    if(k===id)return;
    if($("save").dataset.dirty && !$("save").dataset.discard){
      $("save").dataset.discard="yes";return toast("Save first or click the other server again to discard edits.");
    }
    $("toast").hidden=true;$("pass").value="";broker(k);
  });
  for(const input of body.querySelectorAll("input"))input.addEventListener("input",()=>{
    $("save").dataset.dirty="yes";delete $("save").dataset.discard;
  });
  if($("enabled")&&!preview){
    const caption=()=>$("save").textContent=$("enabled").checked?"Save & connect":"Save as disabled";
    $("enabled").onchange=caption;caption();
  }
  const note=()=>$("transport").textContent=$("tls").checked?"Use a broker certificate trusted by this Mac.":"Plain TCP sends readings and credentials in clear text.";
  $("tls").onchange=()=>{if($("port").value===($("tls").checked?"1883":"8883"))$("port").value=$("tls").checked?"8883":"1883";note();};note();
  $("forget").onchange=()=>{if($("forget").checked)$("pass").value="";};
  $("pass").oninput=()=>{$("forget").checked=false;};
  act("cancel",()=>go("home"));act("save",()=>{
    let b={source:id,enabled:$("enabled").checked,host:$("host").value.trim(),port:Number($("port").value),user:$("user").value,pass:$("pass").value,
      tls:$("tls").checked,name:$("nickname").value.trim()||("Broker "+id),clear:$("forget").checked,stale:Number($("stale").value)};
    if(!b.host&&!b.enabled&&!n.host)return go("home");
    if(!b.host||/[\s/?#@]/.test(b.host)||!Number.isInteger(b.port)||b.port<1||b.port>65535)return toast("Enter a host and port from 1 to 65535.");
    if(!Number.isInteger(b.stale)||b.stale<0||b.stale>1440)return toast("Choose a stale interval from 0 to 1440 minutes.");
    if(b.pass&&!b.user)return toast("Enter a username for this password.");
    if(b.enabled)browseSource=id;
    send("mqtt",b);
  });
}
function diagnostics(){
  body.innerHTML=title("Diagnostics",btn("retry","Reconnect all"))+BROKER_IDS.map(id=>{
    const n=endpoint(id);
    return '<div class="box"><div class="row"><h3 class="cut">'+esc(sourceLabel(id))+'</h3>'+btn("retry"+id,n.enabled?"Reconnect":"Set up","ghost")+'</div>'+
      warn(n.disk)+warn(n.issue)+pair("Broker",n.host?n.host+":"+n.port+(n.tls?" · TLS":" · TCP"):"Not configured")+
      pair("Status",n.enabled?n.phase:"Disabled")+
      (n.enabled?pair("Messages",n.accepted+" received · "+n.rejected+" skipped")+
      pair("Exact topics",new Set(m.config.items.filter(x=>sourceOf(x)===id).map(x=>x.topic)).size)+pair("Discovery",n.scan||"Off")+
      pair("Denied filters",n.denied.join(", ")||"None"):"")+'</div>';
  }).join("")+
    '<div class="box"><div class="cap">Last received</div>'+m.config.items.map((x,i)=>pair(sourceOf(x)+" · "+x.label,age(m.rows[i].at)+" · "+m.rows[i].state)).join("")+
    '<p class="space">! marks a disabled, missing, stale or disconnected reading. ~ marks a retained message with unknown original time.</p></div>'+
    '<p class="space">MQTT Menubar 1.2.0 · Seven days of local history</p>';
  foot.innerHTML=btn("back","Dashboard","ghost","back")+btn("quit",preview?"About preview":"Quit MQTT Menubar","ghost");
  for(const id of BROKER_IDS)act("retry"+id,()=>endpoint(id).enabled?send("restart",{source:id}):go("mqtt",{source:id}));
  act("back",()=>go("home"));act("retry",()=>send("restart"));act("quit",()=>preview?toast("This offline preview uses simulated readings."):send("quit"));
}
body.addEventListener("click",e=>{
  let b=e.target.closest("button");if(!b)return;
  if(b.dataset.open!=null)go("detail",{index:+b.dataset.open});
  if(b.dataset.hours)send("graph",{index:page==="detail"?idx:-1,hours:+b.dataset.hours});
  if(b.dataset.topic!=null&&results[+b.dataset.topic]){
    pendingSample=results[+b.dataset.topic].topic;send("sample",{source:browseSource,topic:pendingSample});
  }
});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&page!=="home")go("home");});

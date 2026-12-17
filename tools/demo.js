preview=true;
document.body.classList.add("preview");$("mock").hidden=$("demoFooter").hidden=false;

let demoNow=new Date(2026,11,14,16,0).getTime(),demoHours=6,demoIndex=-1,demoNet;
const demoTopics=["home/weather/outside","home/power/battery","home/network/wan","home/solar/output","home/weather/wind","home/garage/door","home/power/load","home/rack/sensors","$SYS/broker/clients/connected"];
function demoPayload(i,j){
  let t=new Date(demoNow-j*60000),h=t.getHours()+t.getMinutes()/60,d=Math.sin((h-8)*Math.PI/12),r=Math.sin(j*.17)+Math.sin(j*.076),wave=Math.sin(j*.021);
  return [
    {temperature_f:+(62+d*13+1.4*wave+.32*r).toFixed(1),humidity_pct:+(45-d*20-1.3*wave+r).toFixed(1)},
    (13.03+d*.57+wave*.08+.013*r).toFixed(2),
    {latency_ms:Math.round(14+2.5*r+12*Math.pow(Math.max(0,Math.sin(j*.14)),18)),online:true},
    Math.round(2900*Math.max(0,Math.sin((h-6.7)*Math.PI/10.5))*(.96+.02*r-.27*Math.pow(Math.max(0,Math.sin(j*.04)),6))),
    {speed_mph:+(6+1.4*wave+2*r).toFixed(1),gust_mph:+(13+1.6*wave+4*r).toFixed(1)},
    j%175>150?"Open":"Closed",Math.round(320+60*r),{rack:{temp_c:27.4+wave,fans:[1200,1240]}},17
  ][i];
}
function demoValue(i,j,source){
  let value=demoPayload(i,j);
  if(i===1)return (Number(value)+BROKER_IDS.indexOf(source)*0.28).toFixed(2);
  return value;
}
function available(source){
  return {A:[0,1,2,4,5,7,8],B:[1,3,6,8],C:[1,4,5,8],D:[1,2,7,8]}[source];
}
function demoSeed(){
  for(const id of BROKER_IDS)for(const i of available(id)){
    if(!topics(id).includes(demoTopics[i]))continue;
    for(let j=10080;j>=0;j-=5)ingest(demoTopics[i],JSON.stringify(demoValue(i,j,id)),demoNow-j*60000,false,false,id);
  }
}
function demoPaint(next){paint(viewJSON(demoNow,demoNet,demoHours,demoIndex),next,"");}
const timers={};
function resetDemo(){
  Object.values(timers).forEach(clearInterval);clearData();demoHours=6;demoIndex=-1;
  settingsSource=browseSource="A";filter="#";
  const broker=(source,name,host)=>({source,name,host,port:1883,tls:false,user:"",enabled:true,stale:15,connected:true,phase:"Preview",accepted:source==="A"?12102:8068,rejected:0,scan:"",denied:[],remaining:0});
  demoNet={servers:{A:broker("A","Home","home.example"),B:broker("B","Power","power.example"),
    C:broker("C","Weather","weather.example"),D:broker("D","Network","network.example")}};
  let template=[
    [0,"/temperature_f","Outside","Air","°F",1,0,"A"],[1,"","Battery","Bat","V",2,1,"B"],
    [4,"/gust_mph","Wind gust","Gust","mph",1,2,"C"],[2,"/latency_ms","WAN latency","Net","ms",0,3,"D"],
    [3,"","Solar output","PV","W",0,4,"B"],[6,"","Power draw","Load","W",0,5,"B"]];
  configure({items:template.map(([i,path,label,short,unit,precision,color,source],j)=>({source,topic:demoTopics[i],path,label,short,unit,precision,color,pin:j<4,wide:false,style:"area"})),labels:true,icon:true});
  demoSeed();demoPaint("home");
}
function demoAction(cmd,d){
  const id=d.source,n=demoNet.servers[id];
  if(cmd==="scan"){
    clearInterval(timers[id]);
    n.scan=d.filter;n.remaining=d.filter?60:0;
    if(d.filter){
      timers[id]=setInterval(()=>{
        n.remaining--;
        if(!n.remaining){n.scan="";clearInterval(timers[id]);}
        demoPaint();
      },1000);
      forgetDiscovery(id);
      for(const i of available(id))ingest(demoTopics[i],JSON.stringify(demoValue(i,0,id)),demoNow,false,d.filter,id);
    }
    demoPaint();
  }
  if(cmd==="sample")showSample(sampleJSON(d.topic,id));
  if(cmd==="graph"){demoHours=d.hours;demoIndex=d.index;demoPaint();}
  if(cmd==="layout"){
    let err=configure(d.config);if(err)return toast(err);
    for(const r of records.values()){r.events=[];r.points=[];r.at=0;}
    demoSeed();demoIndex=-1;demoPaint(d.back);
  }
  if(cmd==="mqtt"){
    Object.assign(n,d,{connected:d.enabled,phase:d.enabled?"Preview":"Disabled"});
    demoPaint("home");toast("Preview only. No connection was made.");
  }
  if(cmd==="restart")toast("The installed app connects to MQTT.");
}
$("resetDemo").onclick=resetDemo;
resetDemo();

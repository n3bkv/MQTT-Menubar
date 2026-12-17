const fs=require("fs"),vm=require("vm"),assert=require("assert");
const ctx=vm.createContext({});
const run=p=>vm.runInContext(fs.readFileSync(__dirname+"/"+p,"utf8"),ctx);
run("../source/model.js");assert.strictEqual(run("check.js"),"OK");
console.log("MQTT Menubar data and configuration tests passed.");

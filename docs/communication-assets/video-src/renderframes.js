const puppeteer=require("D:/ipresent/node_modules/puppeteer-core");
const path=require("path"),fs=require("fs");
// usage: node renderframes.js outDir startFrame endFrame(exclusive) [fps]   |   node renderframes.js outDir t1,t2,t3 --times
const [,, outDir, a, b, fpsArg]=process.argv;
(async()=>{
 fs.mkdirSync(outDir,{recursive:true});
 const br=await puppeteer.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:"new",args:["--no-sandbox","--autoplay-policy=no-user-gesture-required"]});
 const p=await br.newPage();await p.setViewport({width:1920,height:1080,deviceScaleFactor:1});
 await p.goto("file:///"+path.join(__dirname,"comp.html").replace(/\\/g,"/"),{waitUntil:"load"});
 await p.evaluate(()=>Promise.all([...document.querySelectorAll("video")].map(v=>new Promise(r=>{if(v.readyState>=2)r();else v.addEventListener("loadeddata",r,{once:true})}))));
 await p.evaluate(()=>document.fonts.ready);
 if(fpsArg==="--times"||b==="--times"){
  for(const t of a.split(",").map(Number)){
   await p.evaluate(t=>window.render(t),t);
   await new Promise(r=>setTimeout(r,60));
   await p.screenshot({path:path.join(outDir,`t${String(t).replace(".","_")}.jpg`),type:"jpeg",quality:85});
  }
 } else {
  const fps=30;
  for(let f=+a;f<+b;f++){
   await p.evaluate(t=>window.render(t),f/fps);
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   await p.screenshot({path:path.join(outDir,`${String(f).padStart(5,"0")}.jpg`),type:"jpeg",quality:92});
  }
 }
 await br.close();
})();

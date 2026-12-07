const puppeteer=require("D:/ipresent/node_modules/puppeteer-core");
const [,, file, idx, secs, out]=process.argv;
(async()=>{
 const b=await puppeteer.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:"new",args:["--no-sandbox"]});
 const p=await b.newPage();await p.setViewport({width:1600,height:900});
 await p.goto("file:///"+file,{waitUntil:"load"});
 await new Promise(r=>setTimeout(r,1500));
 // go to neighbouring slide first so target entrance is fresh
 const n=await p.$$eval(".ipx-dots button",x=>x.length);
 const prev=Math.max(0,idx-2);
 await p.evaluate(i=>document.querySelectorAll(".ipx-dots button")[i].click(),prev);
 await new Promise(r=>setTimeout(r,1500));
 const rec=await p.screencast({path:out,fps:30});
 await p.evaluate(i=>document.querySelectorAll(".ipx-dots button")[i].click(),idx-1);
 await new Promise(r=>setTimeout(r,secs*1000));
 await rec.stop();
 await b.close();
})();

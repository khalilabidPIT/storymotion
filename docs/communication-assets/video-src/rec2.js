const puppeteer=require("D:/ipresent/node_modules/puppeteer-core");
const [,, page, secs, out]=process.argv;
(async()=>{
 const b=await puppeteer.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:"new",args:["--no-sandbox"]});
 const p=await b.newPage();await p.setViewport({width:1600,height:900});
 await p.goto("about:blank");
 const rec=await p.screencast({path:out,fps:30});
 await p.goto("file:///"+page,{waitUntil:"load"});
 await new Promise(r=>setTimeout(r,secs*1000));
 await rec.stop();await b.close();
})();

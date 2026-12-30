import {createServer} from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const port=Number(process.argv[2]||8892);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
  svg:'image/svg+xml',wasm:'application/wasm',bin:'application/octet-stream'};
const allow=/^(?:index\.html|style\.css|icon\.svg|release\.js|src\/(?:cpu\/)?[\w-]+\.js|data\/[a-f0-9]{32}\.bin)$/;
createServer((req,res)=>{
  const file=req.url.split('?')[0].replace(/^\/(?:ja2\/)?/,'')||'index.html';
  if(!allow.test(file)||!['GET','HEAD'].includes(req.method)||!fs.existsSync(file)){
    res.writeHead(404);res.end();return;
  }
  const ext=path.extname(file).slice(1);
  res.writeHead(200,{'Content-Type':types[ext],'Content-Length':fs.statSync(file).size,
    'Cache-Control':ext==='bin'?'private, max-age=86400, immutable':'no-store',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
  if(req.method==='HEAD')res.end();
  else fs.createReadStream(file).pipe(res);
}).listen(port,'127.0.0.1',()=>console.log('Preview running on 127.0.0.1 port '+port));

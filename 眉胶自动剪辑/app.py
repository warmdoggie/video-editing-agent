"""Local single-user editing console. No key is stored or printed."""
import json,os,re,subprocess,sys,threading,webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlparse, unquote
from datetime import datetime
ROOT=Path(__file__).resolve().parent
os.chdir(ROOT)
HOST='127.0.0.1:18087'
URL='http://'+HOST
jobs=ROOT/'运行记录'
jobs.mkdir(exist_ok=True)
lock=threading.Lock()
def log(d,line):
    with (d/'progress.txt').open('a',encoding='utf8') as fp:
        print(datetime.now().strftime('%H:%M:%S'),line,file=fp)
def worker(d,model,key,count,mode):
    try:
        # Supply secrets on a private pipe. Each job starts in a fresh Python process.
        proc=subprocess.Popen([sys.executable,'-X','utf8','engine.py',d.name,model,str(count),mode],
            stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
        proc.stdin.write((key+'\n').encode('utf8'));proc.stdin.close()
        if proc.wait()!=0:log(d,'已停止，可检查上方原因和已完成的记录。')
    except Exception as e:log(d,'启动异常 '+type(e).__name__)
    finally:lock.release()
def list_runs():
    output=[]
    for d in sorted(jobs.iterdir(),reverse=True):
        if not d.is_dir() or not re.fullmatch('[0-9-]+',d.name):continue
        f=d/'progress.txt'
        output.append({'id':d.name,'log':f.read_text('utf8',errors='replace') if f.exists() else '',
            'files':sorted(x.name for x in d.iterdir() if x.suffix in ['.json','.csv','.mp4'] and not x.name.startswith('.'))})
    return output
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def reply(self,b,mime='application/json',code=200):
        if not isinstance(b,bytes):b=json.dumps(b,ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type',mime)
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
        self.send_header('Content-Length',str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_GET(self):
        if self.headers.get('Host')!=HOST:return self.reply({},code=403)
        path=unquote(urlparse(self.path).path)
        if path=='/':return self.reply((ROOT/'console.html').read_bytes(),'text/html; charset=utf-8')
        if path=='/state':return self.reply({'busy':lock.locked(),'ready':(ROOT/'engine.py').exists() and (ROOT/'ready.flag').exists(),'jobs':list_runs()})
        if re.fullmatch(r'/out/[0-9-]+/[\w.-]+\.(mp4|json|csv)',path):
            f=jobs/path[5:]
            if f.is_file() and jobs in f.resolve().parents:
                return self.reply(f.read_bytes(),{'.mp4':'video/mp4','.json':'application/json; charset=utf-8','.csv':'text/csv; charset=utf-8'}[f.suffix])
        self.reply({},code=404)
    def do_POST(self):
        if self.headers.get('Host')!=HOST or self.headers.get('Origin')!=URL or self.path!='/run' or self.headers.get('Content-Type')!='application/json':return self.reply({},code=403)
        n=int(self.headers.get('Content-Length','0'))
        if not 0<n<4096:return self.reply({},code=400)
        try:
            body=json.loads(self.rfile.read(n))
            model=body['model'].strip()
            key=body.pop('key').strip()
            if not key:key=os.getenv('AIGEGE_API_KEY','').strip()
            count=int(body['count']);mode=body['mode']
            if not (re.fullmatch(r'gemini-[a-zA-Z0-9_.-]{1,80}',model) and count in (1,2,3) and mode in ['video','plan'] and re.fullmatch(r'[!-~]{8,512}',key)):raise ValueError()
        except Exception:return self.reply({'error':'请检查游龙密钥、模型 ID 和版本数。'},code=400)
        if not (ROOT/'ready.flag').exists():return self.reply({'error':'正在准备本地环境。'},code=503)
        if not lock.acquire(False):return self.reply({'error':'有任务运行中。'},code=409)
        d=jobs/datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        d.mkdir()
        log(d,f'{model}  ·  {count} 版  ·  '+('含渲染' if mode=='video' else '仅方案'))
        threading.Thread(target=worker,args=(d,model,key,count,mode)).start()
        self.reply({'ok':True})
if __name__=='__main__':
    try:server=ThreadingHTTPServer(('127.0.0.1',18087),Handler)
    except OSError as e:
        if e.winerror!=10048 or '--open' not in sys.argv:raise
        webbrowser.open(URL)
        sys.exit(0)
    print(URL,flush=True)
    if '--open' in sys.argv:webbrowser.open(URL)
    server.serve_forever()

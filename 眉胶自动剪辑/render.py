"""Local beat analysis, timing checks and FFmpeg renderer. No model calls."""
from pathlib import Path
import csv, json, math, os, subprocess, array, statistics, tempfile
from PIL import Image, ImageFont, ImageDraw
from concurrent.futures import ThreadPoolExecutor
media=Path(os.environ['LOCALAPPDATA'])/'VideoSeekSamples'/'眉胶30条'
def cmd(*args):
    return subprocess.check_output(list(map(str,args)),stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
def beats(wav):
    raw=cmd('ffmpeg','-v','error','-i',wav,'-af','lowpass=f=110:p=2','-ac','1','-ar','4000','-f','s16le','-')
    data=array.array('h',raw)
    # Check the actual transient grid against this project's 120 BPM music.
    energy=[math.sqrt(sum(v*v for v in data[i:i+40])/40) for i in range(0,len(data)-39,20)]
    delta=[max(0,v-(energy[i-2] if i>1 else 0)) for i,v in enumerate(energy)]
    starts=[max(range(j,min(j+9,len(delta))),key=delta.__getitem__) for j in range(0,len(delta),100)]
    if len(starts)<45 or sum(delta[i]>max(delta)*.17 for i in starts)<.85*len(starts):
        raise ValueError('120 BPM 音轨节拍检查失败')
    # Select nearest frame for each onset, ignoring sub-frame jitter.
    return [round((i-starts[0])*.005*30) for i in starts]
def overlay(dest,d,s,first):
    canvas=Image.new('RGBA',(1080,1920))
    draw=ImageDraw.Draw(canvas)
    text=' '.join(s['caption'].split())
    if text:
        for size in range(62 if first else 66,32,-2):
            font=ImageFont.truetype('arialbd.ttf',size)
            lines=['']
            for word in text.split():
                candidate=(lines[-1]+' '+word).strip()
                if lines[-1] and font.getlength(candidate)>881:lines.append(word)
                else:lines[-1]=candidate
            if len(lines)<=2 and max(map(font.getlength,lines))<=881:break
        # Keep the eyebrow and brush area clear, including the opening title.
        y=1330
        for i,line in enumerate(lines):
            center=(510,y+i*(size+13))
            box=draw.textbbox(center,line,font=font,anchor='mm')
            if first:
                draw.rounded_rectangle((box[0]-21,box[1]-14,box[2]+21,box[3]+14),radius=16,fill=(255,245,250,247))
                draw.text(center,line,font=font,anchor='mm',fill='#351826')
            else:draw.text(center,line,font=font,anchor='mm',stroke_width=5,stroke_fill='#21181beb',fill='white')
    review=int(s.get('review',0))
    if review:
        img=Image.open(d/f'review{review}.png').convert('RGBA')
        img=img.resize((760,round(img.height*760/img.width)),Image.Resampling.LANCZOS)
        canvas.alpha_composite(img,(120,1240-img.height))
    canvas.save(dest)
def stroke_frames(c):
    return [{'time':c['start']},*c['frames'],{'time':round(c['end']-.05,4)}]

def source_span(c,s,length,require_marks=False):
    start=max(c['start'],s['in'])
    if 'strokeBeats' in c:
        allowed=c['strokeBeats']
        speed=(c['end']-c['start'])*30/length
        if not allowed:raise ValueError('梳眉段不完整或无法自然卡点，换一笔或列入缺镜')
        if s['in']!=c['start'] or s['beats'] not in allowed or not .80<=speed<=1.16:
            raise ValueError(f"梳眉须完整保留 {c['start']}–{c['end']} 秒，in 取 {c['start']}，beats 选 {allowed}，调整其他镜头或换段")
        if not require_marks and 'strokeStart' not in s and 'strokeEnd' not in s:
            return c['start'],c['end'],speed
        a,b=s.get('strokeStart'),s.get('strokeEnd')
        if type(a) in (float,int) and type(b) in (float,int):
            times=[f['time'] for f in stroke_frames(c)]
            if not (c['start']<=a<b<c['end'] and a in times and b in times and any(a<t<b for t in times)):
                raise ValueError('梳眉起落时间需选自 frameTimes，按时间先后且中间至少有一帧梳过画面')
        elif a not in ('落刷','刚触眉') or b not in ('抬离','停稳'):
            raise ValueError('梳眉需用 frameTimes 中的数字秒数填写 strokeStart 和 strokeEnd，看不清就换段或列入缺镜')
        return c['start'],c['end'],speed
    speed=min(1.06,(c['end']-start)*30/length)
    return start,round(start+length/30*speed,4),speed

def render(d,edl,clips,ticks,music,log):
    for idx,version in enumerate(edl['versions'],1):
        log(d,f'本地渲染第 {idx} 版 · '+str(version.get('title',''))[:52])
        with tempfile.TemporaryDirectory(prefix='brow-edl-') as td:
            tmp=Path(td)
            cuts=[]
            beat=0
            for j,s in enumerate(version['shots']):
                c=clips[s['id']]
                end=ticks[beat+s['beats']]
                length=end-ticks[beat]
                start,stop,speed=source_span(c,s,length,require_marks=edl.get('strokeRequirement','自由')!='自由')
                cuts.append([j,s['id'],c['name'],round(ticks[beat]/30,4),round(end/30,4),start,stop,round(speed,5),s['caption'],s['why']])
                beat+=s['beats']
            # The opening line can span several cuts. Keep its style and position stable.
            captions=[row[8].strip() for row in cuts]
            title_end=next((i for i,line in enumerate(captions) if line!=captions[0]),len(cuts))
            def segment(row):
                j,uid,name,a,b,start,stop,speed,*_=row
                png=tmp/f'{j}.png'
                overlay(png,d,version['shots'][j],j<title_end)
                vf=f'[0:v]setpts=(PTS-STARTPTS)/{speed},scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=0.18[base];[base][1:v]overlay=0:0:format=auto,format=yuv420p[v]'
                cmd('ffmpeg','-nostdin','-v','error','-threads',3,'-ss',start,'-t',round(stop-start,5),'-i',media/name,'-i',png,'-filter_complex_threads',2,'-filter_complex',vf,'-map','[v]','-frames:v',round((b-a)*30),'-an','-c:v','libx264','-threads',3,'-crf',17,'-preset','veryfast',tmp/f'{j}.mp4')
            with ThreadPoolExecutor(2) as pool:list(pool.map(segment,cuts))
            (tmp/'join.txt').write_text('\n'.join(f"file '{row[0]}.mp4'" for row in cuts),'ascii')
            total=ticks[beat]/30
            tmpout=tmp/'mix.mp4'
            cmd('ffmpeg','-nostdin','-v','error','-f','concat','-safe',1,'-i',tmp/'join.txt','-i',music,'-t',total,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','224k','-af',f'afade=t=out:st={total-.42}:d=0.42,alimiter=limit=0.95:level=0:latency=1','-movflags','+faststart',tmpout)
            streams=json.loads(cmd('ffprobe','-v','error','-show_streams','-of','json',tmpout))['streams']
            v,a=streams
            if (v['width'],v['height'],int(v['nb_frames']),a['codec_type'])!=(1080,1920,ticks[beat],'audio') or abs(float(a['duration'])-total)>.05:
                raise ValueError('帧数或声音校验失败')
            with (d/f'剪辑单{idx}.csv').open('w',encoding='utf-8-sig',newline='') as f:
                w=csv.writer(f)
                w.writerow(['序号','候选段','文件','成片入点','成片出点','素材入点','素材出点','倍速','字幕','模型理由'])
                for row in cuts:w.writerow(["'"+s if isinstance(s,str) and s.lstrip().startswith(('=','-','+','@')) else s for s in row])
            import shutil
            shutil.move(str(tmpout),d/f'版本{idx}.mp4')
            log(d,f'第 {idx} 版已验证 · {len(cuts)} 镜 · {total:.2f} 秒 · 1080 × 1920 · 有声')

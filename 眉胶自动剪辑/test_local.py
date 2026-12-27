"""Dry run. Real local inputs, VideoSeek and FFmpeg. No external API calls."""
import csv, json, tempfile, unittest, subprocess
from unittest.mock import patch, Mock
from pathlib import Path
import engine as e

class TestAgent(unittest.TestCase):
    def test_pilot_library(self):
        f=json.loads((e.assets/'index.json').read_text('utf8'))['3']
        f['clips'][0]['extra']='检索测试'
        f.update(status='已确认',product='眉胶（颜色待核）')
        with patch.dict(e.os.environ,{'YOUMI_BROW_PILOT':'1'}),patch.object(e,'pilot_index',return_value={'3':f}):
            selected=e.library()
            self.assertEqual(set(selected),{c['id'] for c in f['clips']})
            self.assertIn('检索测试',selected['R03-1']['tags'])
            self.assertEqual('',selected['R03-1']['raw'])
            f['sha256']='bad'
            with self.assertRaises(e.Stop):e.library()

    def test_timeout_checkpoint(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            e.save(d,'来源.json',dict(message='出片',text='test script'))
            e.save(d,'01-脚本拆解.json',dict(queries=[dict(query='展示',tags=['展示'])],count=1,mode='plan'))
            e.save(d,'02-检索.json',[dict(task='展示',shortlist=[[1,'A'],[0,'B']])])
            e.save(d,'用量.json',[dict(requested='gemini-test',images=0)])
            (d/'脚本.txt').write_text('test script','utf8')
            clips={u:dict(name=u,start=0,end=3,focus='',tags='',note='',raw='',frameTimes=[1]) for u in 'AB'}
            img=d/'board0.jpg'
            img.write_bytes(b'dummy')
            def run():
                with patch.object(e,'library',return_value=clips),patch.object(e,'beats',return_value=range(48)), \
                     patch.object(e,'evidence',return_value=[img]),patch.object(e,'ensure_search',side_effect=AssertionError), \
                     patch.object(e,'preview'),patch.object(e,'render') as render:
                    e.run(d,'gemini-test','test-no-key',1,'continue')
                    render.assert_not_called()
            with patch.object(e.requests,'post',side_effect=e.requests.ReadTimeout) as post:
                with self.assertRaisesRegex(e.Stop,'选片.*超时'):run()
                self.assertEqual(post.call_count,1)
                self.assertGreater(post.call_args.kwargs['timeout'][1],240)
                self.assertEqual(len(post.call_args.kwargs['json']['contents'][0]['parts']),2)
            usage=json.loads((d/'用量.json').read_text('utf8'))
            self.assertEqual(usage[0]['images'],0)
            self.assertEqual(usage[1]['error'],'ReadTimeout')
            shots=[{'id':u,'in':0,'beats':4,'caption':'Test','why':'test'} for u in 'ABAAB']
            edl=dict(versions=[dict(shots=shots,title='test',missing=[])])
            with patch.object(e.Gemini,'ask',return_value=edl) as ask:
                run()
                self.assertEqual(ask.call_count,1)
                self.assertTrue((d/'时间线.json').exists())
                with self.assertRaises(e.Stop):run()
                self.assertEqual(ask.call_count,1)

    def test_protect_stroke(self):
        clips={'brush':dict(start=.165,end=1.651,strokeBeats=[3]),'show':dict(start=0,end=3)}
        stroke={'id':'brush','in':.165,'beats':3,'caption':'Test','why':'完整一笔',
                'strokeStart':'刚触眉','strokeEnd':'抬离'}
        other={'id':'show','in':0,'beats':5,'caption':'','why':'展示'}
        def check(shot):
            version=dict(title='test',missing=[],shots=[shot]+[other]*4)
            return e.validate(dict(versions=[version]),clips,1,47)
        self.assertFalse(check(stroke))
        for change in [{'beats':2},{'beats':4},{'in':.42},{'strokeEnd':'仍在移动'},{'strokeStart':None}]:
            with self.subTest(change=change):
                self.assertTrue(check({**stroke,**change}))
        from render import source_span
        self.assertEqual(source_span(clips['brush'],stroke,45)[:2],(.165,1.651))
        with self.assertRaises(ValueError):source_span(clips['brush'],stroke,30)
        self.assertAlmostEqual(source_span(clips['show'],other,75)[1],2.65)

    def test_stroke_timestamps(self):
        from render import source_span
        c=dict(start=.0825,end=1.7335,strokeBeats=[3,4],
               frames=[{'time':t} for t in (.248,.578,.908,1.238,1.568)])
        def span(a,b):
            return source_span(c,{'in':c['start'],'beats':3,'strokeStart':a,'strokeEnd':b},45)
        self.assertEqual(span(.248,1.6835)[:2],(c['start'],c['end']))
        for a,b in [(1.568,.248),(.248,1.8),(.248,1.55),(.248,.578),(.248,'抬离'),(True,1.568)]:
            with self.subTest(a=a,b=b),self.assertRaises(ValueError):span(a,b)

    def test_stroke_order(self):
        clips={k:dict(name='a.mov',step=step,start=i,end=i+1,strokeBeats=[2])
               for i,(k,step) in enumerate(zip('abc',('第一笔','第二笔','第三笔')))}
        clips['x']=dict(name='b.mov',step='',start=0,end=1,strokeBeats=[2])
        clips['p']=dict(name='product',start=0,end=3)
        self.assertFalse(e.stroke_groups(clips,'三笔'))
        clips['a']['before']='素眉'
        self.assertFalse(e.stroke_groups(clips,'第一笔'))
        for u in 'abc':
            clips[u]['evidence']=dict(complete=True,rise=u=='a',continues=u!='a')
        groups=e.stroke_groups(clips,'三笔')
        self.assertEqual(groups,[list('abc')])
        self.assertEqual(e.stroke_groups(clips,'素眉三笔'),groups)
        def check(ids):
            shots=[{'id':k,'in':clips[k]['start'],'beats':2 if k!='p' else 5,
                    'caption':'Test','why':'test','strokeStart':'落刷','strokeEnd':'停稳'} for k in ids+'pppp']
            version=dict(title='test',missing=[],shots=shots)
            return e.validate(dict(versions=[version]),clips,1,47,groups=groups)
        self.assertFalse(check('pabc'))
        for ids in ('','x','xab','xabc','ac','bac','apbc','abb','ab'):
            with self.subTest(ids=ids):self.assertTrue(check(ids))
        clips['c']['name']='b.mov'
        self.assertFalse(e.stroke_groups(clips,'三笔'))

    def test_stroke_handles(self):
        c=dict(start=.165,end=1.651,note='梳过并抬离')
        e.protect_stroke(c,0,1.816)
        self.assertEqual((c['start'],c['end'],c['strokeBeats']),(.0825,1.7335,[3,4]))
        c=dict(start=0,end=1.31,note='片头已在眉上。')
        e.protect_stroke(c,0,1.31)
        self.assertEqual(c['strokeBeats'],[])
        c=dict(start=1,end=6,note='多次梳理')
        e.protect_stroke(c,1,6)
        self.assertEqual(c['strokeBeats'],[])

    def test_brow_title(self):
        from PIL import Image
        from render import overlay
        with tempfile.TemporaryDirectory() as temp:
            d=Path(temp)
            for text in ('POV: no-flake laminating gel', 'POV: brow gel for coarse hair', 'POV: Mi gel de cejas favorito'):
                overlay(d/'title.png',d,{'caption':text},True)
                with Image.open(d/'title.png') as image:
                    left,top,right,bottom=image.getbbox()
                    self.assertGreaterEqual(top,1250)
                    self.assertLessEqual(bottom,1480)
                    self.assertGreaterEqual(left,45)
                    self.assertLessEqual(right,975)

    def test_content_priority(self):
        clips=e.library()
        with tempfile.TemporaryDirectory() as temp, patch.object(e,'local_api',return_value={'hits':[]}):
            picked,_=e.retrieve(Path(temp),[{'query':'展示立眉效果','tags':['立眉效果','梳眉']}],clips,'test')
            self.assertIn('立眉变化',next(iter(picked.values()))['focus'])
            self.assertIn('笔次不明',next(iter(picked.values()))['step'])
            smooth,_=e.retrieve(Path(temp),[{'query':'梳顺毛流','tags':['梳顺毛流']}],clips,'test')
            self.assertIn('顺向梳眉',next(iter(smooth.values()))['focus'])
        self.assertIn('防蹭测试',next(c for c in clips.values() if '搓眉' in c['tags'])['focus'])

    def test_unverified_sequence_stops_before_selection(self):
        with tempfile.TemporaryDirectory() as temp:
            d=Path(temp)
            plan={'queries':[dict(query='素眉上胶',tags=['第一笔'])],'strokeRequirement':'三笔'}
            with patch.object(e.Gemini,'ask',return_value=plan) as ask,patch.object(e,'retrieve') as search:
                with self.assertRaisesRegex(e.Stop,'素眉'):
                    e.run(d,'gemini-test','offline',3,'video')
                self.assertEqual(ask.call_count,1)
                search.assert_not_called()
                self.assertFalse((d/'时间线.json').exists())

    def test_local_chain(self):
        with tempfile.TemporaryDirectory() as temp:
            d=Path(temp)
            script=e.source_script(d)
            self.assertIn('HECI BEAUTY',script)
            self.assertEqual(len(list(d.glob('review*.png'))),4)
            ticks=e.beats(e.music)
            self.assertEqual(ticks,list(range(0,720,15)))
            clips=e.library()
            self.assertEqual(len({v['name'] for v in clips.values()}),30)
            tasks=[{'query':'模特用眉刷梳理眉毛','tags':['梳眉','黑梳']},
                   {'query':'模特拿着眉胶外包装','tags':['产品展示','外盒']}]
            # Force a bad ID, then exercise the one repair attempt.
            def reply(url,headers,json,**kw):
                self.assertTrue(url.endswith('/gemini-test:generateContent'))
                self.assertFalse(kw['allow_redirects'])
                parts=json['contents'][0]['parts']
                self.assertIn('HECI BEAUTY',parts[0]['text'])
                if request.call_count==1:
                    result={'queries':tasks}
                elif request.call_count==2:
                    self.assertIn('inlineData',parts[1])
                    result={'versions':[{'shots':[{'id':'BAD'}]*5}]}
                else:
                    self.assertIn('候选ID不存在',parts[0]['text'])
                    trace=e.json.loads((d/'02-检索.json').read_text('utf8'))
                    self.assertTrue(trace[0]['search'])
                    ids=dict.fromkeys(uid for t in trace for _,uid in t['shortlist'])
                    self.assertIn('inlineData',parts[1])
                    group=[u for u in ids if clips[u].get('strokeBeats')][:1]
                    shots=[dict(id=u,**{'in':clips[u]['start']},beats=clips[u]['strokeBeats'][0],caption='Test',
                                why='展示眉毛梳顺的效果',review=0) for u in group]
                    shots+=[dict(id=u,**{'in':clips[u]['start']},beats=5,caption='Test',why='offline test',review=0)
                            for u in ids if 'strokeBeats' not in clips[u] and clips[u]['end']-clips[u]['start']>=1.5][:4]
                    self.assertEqual(len(shots),5)
                    shots[-1]['review']=9
                    result={'versions':[{'title':'Test','shots':shots,'missing':[]}]}
                resp=Mock(status_code=200)
                resp.json.return_value={'candidates':[{'content':{'parts':[{'text':e.json.dumps(result)}]}}]}
                return resp
            with patch.object(e.requests,'post',side_effect=reply) as request:
                try:
                    e.run(d,'gemini-test','test-no-key',1,'plan')
                    self.assertTrue((d/'按方案出片.cmd').is_file())
                    self.assertFalse((d/'版本1.mp4').exists())
                    self.assertEqual(len(json.loads((d/"预览.json").read_text("utf8"))[0]["shots"]),5)
                    e.resume(d)
                    with self.assertRaises(e.Stop):e.resume(d)
                except subprocess.CalledProcessError as error:
                    self.fail(error.stderr[:480])
                self.assertEqual(request.call_count,3)
            self.assertTrue((d/'版本1.mp4').stat().st_size>10000)
            plan=json.loads((d/'时间线.json').read_text('utf8'))
            self.assertEqual(plan['strokeRequirement'],'自由')
            self.assertFalse(e.validate(plan,clips,1,47))
            shot=plan['versions'][0]['shots'][0]
            c=clips[shot['id']]
            with (d/'剪辑单1.csv').open(encoding='utf-8-sig') as f:
                row=next(csv.DictReader(f))
                self.assertEqual((float(row['素材入点']),float(row['素材出点'])),(c['start'],c['end']))
            shot['in']=clips[shot['id']]['end']-.25
            self.assertTrue(e.validate(plan,clips,1,47))
            for f in d.glob('*.json'):self.assertNotIn('test-no-key',f.read_text('utf8'))
            print((d/'progress.txt').read_text('utf8'))

if __name__=='__main__':unittest.main()

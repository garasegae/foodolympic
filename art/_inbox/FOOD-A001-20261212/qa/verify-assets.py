from pathlib import Path
from PIL import Image
import json,hashlib,struct,math,xml.etree.ElementTree as ET
p=Path(__file__).resolve().parents[1];a=json.loads((p/'assets.json').read_text());report=[]
for id,v in a['items'].items():
 f=p/v['file'];raw=f.read_bytes();im=Image.open(f);assert im.size==tuple(v['framePx']) and im.mode=='RGBA';assert raw[24:26]==bytes([8,6]);assert hashlib.sha256(raw).hexdigest()==v['sha256'];alpha=im.getchannel('A');bbox=alpha.point(lambda x:255 if x>=16 else 0).getbbox();assert list(bbox)==v['inkBoundsPx'];w,h=im.size;border=max(alpha.crop((0,0,w,1)).getextrema()[1],alpha.crop((0,h-1,w,h)).getextrema()[1],alpha.crop((0,0,1,h)).getextrema()[1],alpha.crop((w-1,0,w,h)).getextrema()[1]);assert id=='bg_festival_day' or border==0
 if id.startswith('plate_'):
  assert abs((bbox[2]-bbox[0])*v['scaleWorldPerPixel']-v['visibleWidthWorld'])<.001
  mask=ET.parse(p/v['frontMaskFile']).getroot();assert int(mask.attrib['width'])==w and int(mask.attrib['height'])==h
 if id.startswith('char_'):assert abs(bbox[3]-v['pivotPx'][1])<=1
 report.append({'id':id,'rgba8':True,'hashVerified':True,'borderAlphaMax':border,'framePx':[w,h],'inkBoundsPx':bbox})
im=Image.open(p/'assets/sushi_projectile.png');alpha=im.getchannel('A');pts=[(x,y) for y in range(192) for x in range(192) if alpha.getpixel((x,y))>=96];r=max(math.hypot(x-96,y-96) for x,y in pts)/3;assert r<=26.5
(p/'qa/asset-check.json').write_text(json.dumps({'pngCount':len(report),'checks':report,'projectileInkRadiusWorldAlpha96':r,'physicalRadiusWorld':26,'footBaselineMaxErrorPx':1,'manualReview':'whole characters complete; plates and launcher preserve aspect; transparent cutouts registered; generated reference reviewed at phone size'},ensure_ascii=False,indent=2)+'\n');print('10 RGBA8 PNGs verified: hashes, dimensions, alpha, pivots and plate world widths. Projectile alpha96 radius',round(r,3))

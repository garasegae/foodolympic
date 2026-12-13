const spec=await fetch('../assets.json').then(r=>r.json()),old=await fetch('../reference/a001-assets.json').then(r=>r.json()),audio=await fetch('../audio.json').then(r=>r.json());
const images={},canvas=document.getElementById('scene'),ctx=canvas.getContext('2d');let athlete='gimbap',state='idle',reduced=false,timer=0,audioCtx;
const cn={gimbap:'김밥',hotdog:'핫도그',macaron:'마카롱'},sn={idle:'기본',focus:'집중',aim:'조준',release:'발사',happy:'기쁨',sad:'아쉬움'};
for(const [id,a]of Object.entries(spec.items)){const im=new Image();im.src='../'+a.file;await im.decode();images[id]=im}
for(const id of ['char_gimbap_idle','char_hotdog_idle','char_macaron_idle','launcher_body','sushi_projectile','plate_x1','plate_x2','plate_x3','bg_festival_day']){const im=new Image();im.src='../reference/'+id+'.png';await im.decode();images['old_'+id]=im}
await document.fonts.ready;
function art(id,x,y,override){let a=spec.items[id]||old.items[id.replace('old_','')],im=images[id],s=override||a.frameWorld;ctx.drawImage(im,x-a.pivotPx[0]/a.framePx[0]*s[0],y-a.pivotPx[1]/a.framePx[1]*s[1],s[0],s[1])}
function plate(id,x,y){const a=old.items[id],ink=a.inkBoundsPx,w=a.visibleWidthWorld,sc=w/(ink[2]-ink[0]);art('old_'+id,x,y,a.framePx.map(n=>n*sc))}
function draw(){ctx.setTransform(1.5,0,0,1.5,0,0);ctx.clearRect(0,0,720,1280);art('bg_festival_day_clean',0,0);
const crowd=state==='happy'?'cheer':state==='sad'?'boo':'idle';for(const side of ['left','right']){const a=spec.items[`crowd_${side}_${crowd}`];art(`crowd_${side}_${crowd}`,...a.anchorWorld)}
// Exact clean-background rail foreground polygons cover bust bottoms. No regenerated duplicate rail.
for(const points of [[[0,374],[236,305],[236,420],[0,420]],[[484,305],[720,374],[720,420],[484,420]]]){ctx.save();ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();ctx.clip();art('bg_festival_day_clean',0,0);ctx.restore()}
plate('plate_x3',300,360);plate('plate_x2',470,560);plate('plate_x1',230,760);
art('obstacle_01',260,510);art('obstacle_02',480,850);
art('old_launcher_body',360,1195);const id=state==='idle'?'old_char_'+athlete+'_idle':['aim','release'].includes(state)?`char_${athlete}_throw_${state}`:`char_${athlete}_face_${state}`;
const sx=state==='aim'?390:360,sy=state==='aim'?1230:1130;
if(state==='aim'){const a=old.items.launcher_body,s=a.scaleWorldPerPixel;ctx.strokeStyle='#4d2e13';ctx.lineWidth=8;for(const p of a.cupAnchorsPx){ctx.beginPath();ctx.moveTo(360+(p[0]-a.pivotPx[0])*s,1195+(p[1]-a.pivotPx[1])*s);ctx.lineTo(sx,sy);ctx.stroke()}}
art(id,260,1195,[180,180]);art('old_sushi_projectile',sx,sy,[156,156]);
ctx.fillStyle='#fff1d4';ctx.strokeStyle='#35a985';ctx.lineWidth=5;ctx.beginPath();ctx.roundRect(24,24,672,132,24);ctx.fill();ctx.stroke();ctx.fillStyle='#4d2e13';ctx.font='32px Jua';ctx.fillText('축제 토스 · 디자인 조립',48,72);ctx.font='26px Jua';ctx.fillText(cn[athlete]+' · '+sn[state],48,118);
if(state==='happy'){art('fx_perfect',360,650);for(let i=0;i<8;i++)art('fx_spark_0'+(i%3+1),220+i*40,570+(i%2)*150,[28,28]);art('medal_gold_3x',360,920,[100,100])}
ctx.setTransform(1,0,0,1,0,0)}
function setState(s){clearTimeout(timer);state=s;document.querySelectorAll('[data-state]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.state===s)));draw()}
for(const s of Object.keys(sn)){const b=document.createElement('button');b.textContent=sn[s];b.dataset.state=s;b.onclick=()=>setState(s);document.getElementById('states').append(b)}
document.getElementById('athlete').onchange=e=>{athlete=e.target.value;setState('idle')};document.getElementById('reduced').onchange=e=>{reduced=e.target.checked};
document.getElementById('sequence').onclick=()=>{setState('aim');timer=setTimeout(()=>{setState('release');timer=setTimeout(()=>{setState('happy');timer=setTimeout(()=>setState('idle'),900)},150)},800)};
for(const cue of audio.cues){const b=document.createElement('button');b.textContent=cue.id;b.onclick=async()=>{audioCtx??=new AudioContext();await audioCtx.resume();const data=await fetch('../audio/'+cue.fileBase+'.ogg').then(r=>r.arrayBuffer());const source=audioCtx.createBufferSource();source.buffer=await audioCtx.decodeAudioData(data);const gain=audioCtx.createGain();gain.gain.value=cue.recommendedSampleGain;source.connect(gain).connect(audioCtx.destination);source.start()};document.getElementById('sounds').append(b)}
function tile(container,id,label){const f=document.createElement('figure'),im=document.createElement('img');im.src='../'+spec.items[id].file;im.alt=label;f.append(im);const c=document.createElement('figcaption');c.textContent=label;f.append(c);document.getElementById(container).append(f)}
for(const c of Object.keys(cn))for(const s of ['aim','release'])tile('poses',`char_${c}_throw_${s}`,cn[c]+' · '+sn[s]);
for(const c of Object.keys(cn))for(const s of ['focus','happy','sad'])tile('expressions',`char_${c}_face_${s}`,cn[c]+' · '+sn[s]);
for(const side of ['left','right'])for(const s of ['idle','cheer','boo'])tile('crowds',`crowd_${side}_${s}`,(side==='left'?'좌':'우')+' · '+s);
for(const id of ['obstacle_01','obstacle_02','medal_gold','medal_silver','medal_bronze','fx_perfect','fx_spark_01','fx_spark_02','fx_spark_03','icon_sound_on','icon_sound_off','icon_haptic_on','icon_haptic_off'])tile('objects',id,id);
setState('idle');window.review={ready:true,setState,setAthlete:c=>{athlete=c;draw()},draw,getState:()=>({athlete,state,reduced}),spec};

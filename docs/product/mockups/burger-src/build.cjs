const {createRequire}=require('module'); const {chromium}=createRequire('/opt/node-tools/')('playwright'); const fs=require('fs');
const M=require('./mock.cjs'); const {C,P,img,txt,panel,svg,btn,tower,mini,ath,crowd,hud,guide,slide,perfect,shake,sweat,hint,fest,defs,counter,A1,A2,B}=M;
const good=[362,356,366,358,361], bad=[372,404,438,470,500,528];
const five=[[360,364,357,362,360,355,361,358],[366,352,360,372,364,356,350,360],[350,362,374,368,358,366,372,364],[374,388,396,384,370,362,376,368],[372,392,418,440,450]];
const lay=[8,8,8,8,3], sc=['1,890','1,760','1,820','1,650','1,120'], hws=[150,138,128,118,108], leans=[0,0,.05,.12,.33];
const lineup=(y,s,x0,dx)=>five.map((c,i)=>mini({cxs:c,hw:hws[i],lean:leans[i],bun:i<4},x0+dx*i,y,s)).join('');
const medal=(x,y,s)=>img(A2+'medal_silver_3x.png',x,y,s,s);
const buttons=(y=1106)=>btn(360,y,600,98,'다시 쌓기',1)+btn(206,y+108,292,92,'선수 선택')+btn(514,y+108,292,92,'종목 선택');
// ---- A 축제 조리대
const Abg=fest(1.2,0,1.5), edge=1018;
const A=[
 Abg+ath('gimbap','face_happy',116,1108,470)+counter(edge)+guide(5,520)+tower({cxs:good})+perfect(361,P-5*48-52)+slide(520,'sauce')+hud(3,'4,750',5)+hint('가운데 선에 맞춰 탭하세요'),
 Abg+ath('gimbap','face_sad',112,1112,470,'transform:rotate(-4deg)')+sweat(252,800)+counter(edge)+guide(6,300)+tower({cxs:bad,hw:118,lean:.72})+shake(668,742,1)+shake(384,742,-1)+slide(300,'patty',118)+hud(4,'6,310',6)+hint('가운데로 되돌리세요'),
 Abg+ath('gimbap','face_happy',360,952,520)+counter(846,{front:1010})+lineup(976,.31,82,139)
  +panel(360,232,656,384)+txt(360,86,'경기 결과',42,C.sec)+medal(178,244,200)+txt(178,372,'은메달',34,C.priE)+txt(470,182,'이번 점수',30,C.sec)+txt(470,252,'8,240',92)+txt(470,336,'금메달까지 1,710점',30,C.sec)
  +buttons(1088)];
// ---- B 푸드트럭
const truck=svg(`${defs}<rect x="0" y="0" width="34" height="1060" fill="url(#post)"/><rect x="686" y="0" width="34" height="1060" fill="url(#post)"/>
 <g>${Array.from({length:9},(_,i)=>`<path d="M${i*80} 0h80v262a40 34 0 0 1 -80 0z" fill="${i%2?'#fff1d4':'#e8694f'}" stroke="#a9442f" stroke-width="2"/>`).join('')}<rect x="0" y="236" width="720" height="26" fill="#5a1f10" opacity=".12"/></g>`,'filter:drop-shadow(0 8px 6px rgba(30,40,30,.3))');
const steel=(y=1018,f=1184)=>svg(`${defs}<rect x="0" y="${y-14}" width="720" height="26" fill="#2b4a42" opacity=".3" filter="url(#soft)"/><rect x="0" y="${y}" width="720" height="${f-y}" fill="url(#steel)"/>
 <path d="M90 ${y}h110l-70 ${f-y}h-110z M560 ${y}h50l-50 ${f-y}h-50z" fill="#fff" opacity=".35"/><rect x="0" y="${y}" width="720" height="6" fill="#fff"/><rect x="0" y="${f}" width="720" height="${1280-f}" fill="#e8694f"/><rect x="0" y="${f}" width="720" height="14" fill="#fff1d4"/><rect x="0" y="${f+14}" width="720" height="10" fill="#7c2716" opacity=".35"/>`);
const rail=(x)=>svg(`<rect x="34" y="282" width="652" height="12" rx="6" fill="#6d7f7b"/><rect x="34" y="282" width="652" height="4" rx="2" fill="#dfeae7"/>${[-60,60].map(d=>`<path d="M${x+d*.5} 292 L${x+d} 326" stroke="#50625e" stroke-width="7" stroke-linecap="round"/>`).join('')}<rect x="${x-44}" y="276" width="88" height="24" rx="10" fill="#176a51" stroke="#104937" stroke-width="3"/>`);
const Bbg=fest(1.2,0,2.5)+truck;
const cy=1018-60;
const cw=(m)=>crowd('left',m,196,cy,360)+crowd('right',m,528,cy,360);
const Bf=[
 Bbg+steel()+cw('cheer')+guide(5,520)+tower({cxs:good})+ath('gimbap','face_happy',84,1168,216)+perfect(361,P-5*48-52)+rail(520)+slide(520,'sauce')+hud(3,'4,750',5)+hint('가운데 선에 맞춰 탭하세요'),
 Bbg+steel()+cw('boo')+guide(6,300)+tower({cxs:bad,hw:118,lean:.72})+ath('gimbap','face_sad',84,1168,216)+sweat(146,1000)+shake(668,742,1)+shake(384,742,-1)+rail(300)+slide(300,'patty',118)+hud(4,'6,310',6)+hint('가운데로 되돌리세요'),
 Bbg+steel(852,1016)+crowd('left','cheer',196,792,360)+crowd('right','cheer',528,792,360)+mini({cxs:five[0],hw:150,bun:true},206,978,.86)+ath('gimbap','face_happy',560,1000,190)
  +txt(360,66,'오늘의 최고 버거',56,C.paper,'-webkit-text-stroke:12px #7c2716;paint-order:stroke fill')
  +`<div style="position:absolute;left:0;top:0;width:720px;height:1280px;transform-origin:530px 500px;transform:translateY(-104px) rotate(2.5deg)">`+svg(`<path d="M394 226 H684 V818 ${Array.from({length:10},(_,i)=>`l-14.5 ${i%2?-14:14} l-14.5 ${i%2?14:-14}`).join(' ')} Z" fill="#fffdf4" stroke="#cdbb94" stroke-width="3"/><path d="M416 290H662M416 552H662" stroke="#ad915b" stroke-width="3" stroke-dasharray="9 8"/>`,'filter:drop-shadow(0 8px 6px rgba(30,30,20,.3))')
  +txt(539,260,'주문서',34,C.priE)+lay.map((l,i)=>txt(416,322+i*46,`${i+1}번 버거`,28,C.ink,'','left')+txt(662,322+i*46,sc[i],30,i?C.ink:C.pri,'','right')).join('')
  +txt(539,586,'이번 점수',28,C.sec)+txt(539,640,'8,240',74)+medal(462,742,118)+txt(590,722,'은메달',34,C.priE)+txt(590,764,'금까지 1,710',25,C.sec)+'</div>'
  +buttons(1096)];
// ---- C 경기장 무대
const Cbg=fest(1,0,0);
const stands=(m,y=506)=>crowd('left',m,96,y,250)+crowd('right',m,634,y,250);
const stage=(y=1052,h=66)=>svg(`${defs}<ellipse cx="360" cy="${y+h+40}" rx="372" ry="92" fill="#1d5a44" opacity=".35" filter="url(#soft)"/><path d="M8 ${y+36}v${h}a352 86 0 0 0 704 0v-${h}z" fill="#c9533c"/><path d="M8 ${y+36+h*.42}a352 86 0 0 0 704 0v${h*.26}a352 86 0 0 1 -704 0z" fill="#fff1d4"/><ellipse cx="360" cy="${y+36}" rx="352" ry="86" fill="url(#top)" stroke="#fff1d4" stroke-width="10"/><ellipse cx="360" cy="${y+36}" rx="280" ry="62" fill="none" stroke="#fff1d4" stroke-width="5" opacity=".8"/>`);
const ruler=(n,col)=>svg(`<rect x="636" y="${P-8*48-26}" width="22" height="${8*48+100}" rx="8" fill="#fff5db" stroke="#ad915b" stroke-width="3"/><rect x="636" y="${P-n*48}" width="22" height="${n*48+72}" rx="8" fill="${col}"/>${Array.from({length:8},(_,i)=>`<line x1="622" x2="650" y1="${P-(i+1)*48}" y2="${P-(i+1)*48}" stroke="#3f2d1b" stroke-width="4"/>`).join('')}<path d="M658 ${P-8*48-26}v-54l44 20l-44 20" fill="#f6bf46" stroke="#ad7a1c" stroke-width="4" stroke-linejoin="round"/>`)
  +panel(676,P-n*48,76,46,col,C.priE,14)+txt(676,P-n*48,`${n}층`,27,C.white);
const Cf=[
 Cbg+stands('cheer')+stage()+ruler(5,C.pri)+guide(5,500)+tower({cxs:good})+ath('gimbap','face_happy',88,1130,258)+perfect(361,P-5*48-52)+slide(500,'sauce')+hud(3,'4,750',5)+hint('가운데 선에 맞춰 탭하세요'),
 Cbg+stands('boo')+stage()+ruler(6,'#c9533c')+guide(6,270)+tower({cxs:bad,hw:118,lean:.72})+ath('gimbap','face_sad',88,1130,258)+sweat(160,930)+shake(384,742,-1)+slide(270,'patty',118)+hud(4,'6,310',6)+hint('가운데로 되돌리세요'),
 Cbg+stands('cheer',500)+svg(`${defs}<ellipse cx="360" cy="1010" rx="350" ry="40" fill="#1d5a44" opacity=".4" filter="url(#soft)"/>${[[186,872,166,'2'],[522,906,166,'3'],[352,800,170,'1']].map(([x,y,w])=>`<rect x="${x}" y="${y}" width="${w}" height="${1010-y}" fill="#e8694f"/><rect x="${x}" y="${y}" width="${w}" height="26" fill="#fff1d4"/><rect x="${x}" y="${y+26}" width="${w}" height="8" fill="#7c2716" opacity=".25"/>`).join('')}`)
  +txt(269,958,'2',70,C.paper)+txt(605,972,'3',60,C.paper)+txt(437,914,'1',92,C.paper)
  +mini({cxs:five[2],hw:128,lean:.05,bun:true},269,878,.37)+mini({cxs:five[1],hw:138,bun:true},605,912,.37)+mini({cxs:five[0],hw:150,bun:true},437,806,.4)
  +ath('gimbap','face_happy',96,1022,262)
  +panel(360,232,656,384)+txt(360,86,'내 버거 시상식',42,C.sec)+medal(178,244,200)+txt(178,372,'은메달',34,C.priE)+txt(470,182,'이번 점수',30,C.sec)+txt(470,252,'8,240',92)+txt(470,336,'금메달까지 1,710점',30,C.sec)
  +buttons(1096)];
const sets={A:['A안 · 축제 조리대','선수가 요리사로 조리대 뒤에 크게 서서 반응합니다',A,'만든 버거 5개를 모두 진열'],B:['B안 · 푸드트럭','트럭 창 너머 손님들이 구경하고, 선수는 조리대 위에 섭니다',Bf,'최고 버거 1개와 주문서'],C:['C안 · 경기장 무대','원형 무대와 높이 자로 기록 경기처럼 보여 줍니다',Cf,'내 버거끼리 1·2·3위 시상식']};
const font=`@font-face{font-family:Jua;src:url(file://${A1}fonts/Jua-Regular.ttf)}*{margin:0;padding:0}body{font-family:Jua;background:#fff5db;color:#3f2d1b}.f{position:relative;width:720px;height:1280px;overflow:hidden;border-radius:36px;background:#73c7ad;isolation:isolate}`;
(async()=>{const b=await chromium.launch(); fs.mkdirSync('out',{recursive:true});
 const todo=(process.argv[2]||'A,B,C').split(',');
 await Promise.all(todo.map(async k=>{const [t,d,fr,r]=sets[k]; const p=await b.newPage({viewport:{width:2320,height:1560},deviceScaleFactor:1});
  const html=`<style>${font}</style><div style="padding:44px 50px;width:2220px"><div style="font-size:64px;color:#104937">${t}</div><div style="font-size:34px;margin:4px 0 26px">${d}</div><div style="display:flex;gap:30px">${fr.map((f,i)=>`<div><div class="f">${f}</div><div style="font-size:32px;text-align:center;margin-top:14px;color:#42633a">${['퍼펙트 순간','무너지기 직전','결과 화면: '+r][i]}</div></div>`).join('')}</div></div>`;
  fs.writeFileSync(`out/${k}.html`,html); const bad=[]; p.on('requestfailed',q=>bad.push(q.url())); await p.goto('file://'+process.cwd()+`/out/${k}.html`,{waitUntil:'networkidle'}); await p.evaluate(()=>document.fonts.ready); const h=await p.evaluate(()=>document.documentElement.scrollHeight); await p.setViewportSize({width:2320,height:Math.ceil(h)}); await p.screenshot({path:`out/${k}.png`}); console.log(k,h,bad);
 })); await b.close();})();

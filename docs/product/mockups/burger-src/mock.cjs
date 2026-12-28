const R='/home/user/foodolympic/art/_inbox/', A1=R+'FOOD-A001-20261212/', A2=R+'FOOD-A002-FULL-R1-20261213/assets/', B=R+'FOOD-B001/assets/';
const C={paper:'#fff5db',edge:'#ad915b',ink:'#3f2d1b',sec:'#42633a',pri:'#176a51',priE:'#104937',sh:'#173a28',brass:'#e6b264',white:'#fff9e7',tint:'#deefc9',off:'#eadcba'};
const P=1030, LAY=['patty','cheese','lettuce','tomato','onion','sauce'];
const img=(src,x,y,w,h,st='')=>`<img src="file://${src}" style="position:absolute;left:${x-w/2}px;top:${y-h/2}px;width:${w}px;height:${h}px;${st}">`;
const txt=(x,y,t,s,c=C.ink,st='',al='center')=>`<div style="position:absolute;left:${al==='left'?x:al==='right'?x-700:x-350}px;top:${y-s*.7}px;width:700px;line-height:${s*1.4}px;font-size:${s}px;color:${c};text-align:${al};white-space:nowrap;${st}">${t}</div>`;
const panel=(x,y,w,h,f=C.paper,e=C.edge,r=32)=>`<div style="position:absolute;left:${x-w/2}px;top:${y-h/2}px;width:${w}px;height:${h}px;box-sizing:border-box;border-radius:${Math.min(r,h/2)}px;background:${f};border:3px solid ${e};box-shadow:0 5px 0 rgba(23,58,40,.25)"></div>`;
const svg=(b,st='')=>`<svg width="720" height="1280" viewBox="0 0 720 1280" style="position:absolute;left:0;top:0;${st}">${b}</svg>`;
const btn=(x,y,w,h,t,p)=>panel(x,y,w,h,p?C.pri:C.paper,p?C.priE:C.edge)+txt(x,y,t,35,p?C.white:C.priE);
// 탑: 게임과 같은 좌표·기울기 규칙
function tower(o){const {cxs,hw=128,lean=0,bun=false,plate=true}=o;const n=cxs.length;let h='';
 if(plate) h+=`<div style="position:absolute;left:158px;top:${P+58}px;width:404px;height:50px;border-radius:50%;background:rgba(60,30,8,.3);filter:blur(7px)"></div>`+img(B+'burger_plate.png',360,P+49,420,89);
 h+=img(B+'burger_base.png',360,P+27,300,54);
 cxs.forEach((x,i)=>{h+=img(B+`burger_layer_${LAY[i%6]}.png`,x,P-(i+.5)*48,hw*2,64,`transform:rotate(${lean*14*(i+1)/n}deg)`)});
 if(bun){const w=hw*2,bh=122*(.4+.6*w/300),y=P-n*48+4;h+=img(B+'burger_topbun.png',cxs[n-1]??360,y-bh/2,w,bh,`transform-origin:50% 100%;transform:rotate(${lean*14}deg)`)}
 return h;}
const mini=(o,x,y,s)=>`<div style="position:absolute;left:0;top:0;width:720px;height:1280px;transform-origin:360px ${o.plate===false?P+54:P+94}px;transform:translate(${x-360}px,${y-(o.plate===false?P+54:P+94)}px) scale(${s})">${tower(o)}</div>`;
const ath=(who,face,x,foot,h,st='')=>{const s=h/512;return img((face==='idle'?A1+'assets/':A2)+`char_${who}_${face}.png`,x,foot-h/2+(512-484)*s,h,h,st)};
const crowd=(side,mood,x,y,w,st='')=>img(A2+`crowd_${side}_${mood}.png`,x,y,w,w/2,st);
const hud=(r,score,n)=>panel(360,79,656,102)+txt(56,79,'햄버거 쌓기',44,C.ink,'','left')
 +`<div style="position:absolute;left:582px;top:39px;width:80px;height:80px;border-radius:24px;background:${C.pri};border:3px solid ${C.priE};box-sizing:border-box"></div><div style="position:absolute;left:609px;top:64px;width:9px;height:30px;border-radius:3px;background:#fff9e7"></div><div style="position:absolute;left:626px;top:64px;width:9px;height:30px;border-radius:3px;background:#fff9e7"></div>`
 +panel(360,198,656,106)+txt(57,175,`라운드 ${r}/5`,35,C.ink,'','left')+txt(661,175,`점수 ${score}`,39,C.ink,'','right')+txt(57,222,'쌓은 층',28,C.sec,'','left')
 +Array.from({length:8},(_,i)=>`<div style="position:absolute;left:${168+i*55}px;top:214px;width:48px;height:17px;border-radius:6px;background:${i<n?C.pri:C.off}"></div>`).join('');
const guide=(n,x)=>{const y=P-n*48-6;let d='';for(let l=361;l<y;l+=32)d+=`<line x1="${x}" x2="${x}" y1="${l}" y2="${Math.min(y,l+11)}" stroke="${C.priE}" stroke-width="3" opacity=".45"/>`;
 return svg(`<line x1="360" x2="360" y1="376" y2="${y}" stroke="${C.paper}" stroke-width="6" opacity=".95"/>${d}`)};
const slide=(x,k,hw=128)=>img(B+`burger_layer_${k}.png`,x,328,hw*2,56,'filter:drop-shadow(0 8px 5px rgba(40,25,10,.28))');
const perfect=(x,y)=>img(A2+'fx_perfect.png',x,y,240,80)+[[-150,-6],[150,8],[-112,46],[118,-40]].map(([a,b],i)=>img(A2+`fx_spark_0${i%2+1}.png`,x+a,y+b,30,30)).join('');
const shake=(x,y,d)=>svg(`<g fill="none" stroke="${C.paper}" stroke-width="8" stroke-linecap="round"><path d="M${x} ${y} q${14*d} 34 0 68"/><path d="M${x+26*d} ${y+10} q${11*d} 24 0 48"/></g>`,'filter:drop-shadow(0 2px 1px rgba(40,40,20,.45))');
const sweat=(x,y)=>svg(`<g fill="#bfe9ff" stroke="#3d86a8" stroke-width="3"><path d="M${x} ${y} q14 20 0 28 q-14 -8 0 -28z"/><path d="M${x+30} ${y+22} q10 15 0 21 q-10 -6 0 -21z"/></g>`);
const hint=(t,y=1236)=>{const w=t.length*31+20;return panel(360,y,w,62)+txt(360,y,t,33)};
// 배경
const fest=(s,dy=0,blur=0,extra='')=>`<img src="file://${A2}bg_festival_day_clean.png" style="position:absolute;width:${1080*s}px;left:${360-540*s}px;top:${dy}px;filter:blur(${blur}px);${extra}">`;
const defs=`<defs><linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d99a55"/><stop offset=".45" stop-color="#e9b26c"/><stop offset="1" stop-color="#f3c683"/></linearGradient><linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b06c30"/><stop offset="1" stop-color="#8a4e20"/></linearGradient><linearGradient id="post" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8f5426"/><stop offset=".4" stop-color="#c98546"/><stop offset="1" stop-color="#8a4e20"/></linearGradient><linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9c9c6"/><stop offset=".5" stop-color="#e6efec"/><stop offset="1" stop-color="#cfdcd8"/></linearGradient><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".006 .11" numOctaves="4" seed="7"/><feColorMatrix values="0 0 0 0 .42  0 0 0 0 .21  0 0 0 0 .06  0 0 0 1.5 -.62"/></filter><filter id="soft" x="-20%" y="-300%" width="140%" height="700%"><feGaussianBlur stdDeviation="9"/></filter></defs>`;
const counter=(y,o={})=>{const f=o.front??1184;return svg(`${defs}
 <rect x="0" y="${y-14}" width="720" height="26" fill="#3a5b45" opacity=".28" filter="url(#soft)"/>
 <rect x="0" y="${y}" width="720" height="${f-y}" fill="url(#top)"/><rect x="0" y="${y}" width="720" height="${f-y}" filter="url(#grain)" opacity=".5"/>
 ${[.36,.7].map(k=>`<line x1="0" x2="720" y1="${y+(f-y)*k}" y2="${y+(f-y)*k}" stroke="#a9682f" stroke-width="3" opacity=".6"/><line x1="0" x2="720" y1="${y+(f-y)*k+3}" y2="${y+(f-y)*k+3}" stroke="#ffe0a8" stroke-width="2" opacity=".6"/>`).join('')}
 <rect x="0" y="${y}" width="720" height="5" fill="#ffe3b3" opacity=".9"/>
 <rect x="0" y="${f}" width="720" height="${1280-f}" fill="url(#face)"/><rect x="0" y="${f}" width="720" height="${1280-f}" filter="url(#grain)" opacity=".6"/>
 <rect x="0" y="${f}" width="720" height="12" fill="#ffdc9e"/><rect x="0" y="${f+12}" width="720" height="10" fill="#6c3a15" opacity=".45"/>`)};
module.exports={R,A1,A2,B,C,P,img,txt,panel,svg,btn,tower,mini,ath,crowd,hud,guide,slide,perfect,shake,sweat,hint,fest,defs,counter};

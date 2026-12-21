import {engine} from './engine.js';

const $ = id => document.getElementById(id);
const screen = document.querySelector('main');
const start = $('start'), dialog = $('dialog'), choices = $('choices');
const wait = seconds => new Promise(resolve=>setTimeout(resolve,seconds*1000));
const keys = {Enter:1,Space:1,KeyZ:1,Escape:2,KeyX:2,ArrowUp:4,ArrowDown:8,ArrowLeft:16,ArrowRight:32};
const down = new Set();
let audio, game, vm, vars = Object.create(null), bgm, pc, running = false;
let previous = 0, pending = 0, respond, selected, clicked = false;
// Keep the exported size on larger screens. Shrink only to fit small windows.
function resize() {
  if (!game && location.protocol!=='file:') return;
  const {width,height} = game ?? {width:960,height:540};
  const fit = Math.min(1,innerWidth/width,innerHeight/height);
  Object.assign($('output').style,{width:width+'px',height:height+'px',
    transform:'translate(-50%,-50%) scale('+fit+')'});
  document.documentElement.style.fontSize = (16*width/1920)+'px';
}
window.addEventListener('resize',resize);
resize();

function fail(err) {
  console.error(err);
  if (!game) { game = {width:960,height:540}; resize(); }
  running = false;
  start.hidden = false;
  start.disabled = true;
  start.textContent = '起動エラー\n'+err.message;
}
window.addEventListener('keydown',ev=>{
  if (!keys[ev.code]) return;
  ev.preventDefault();
  if (!ev.repeat) pending |= keys[ev.code];
  down.add(ev.code);
});
window.addEventListener('keyup',ev=>down.delete(ev.code));
window.addEventListener('blur',()=>{down.clear(); pending = 0; clicked = false;});
screen.addEventListener('pointerdown',ev=>{
  if (ev.target.closest('button')) return;
  clicked = true;
  pending |= 1;
});
window.addEventListener('pointerup',()=>clicked=false);
window.addEventListener('pointercancel',()=>clicked=false);
function input() {
  let bits = +clicked;
  for (const code of down) bits |= keys[code];
  const pad = navigator.getGamepads?.().find(p=>p?.mapping==='standard');
  if (pad) {
    for(const [index,bit] of [[0,1],[1,2],[9,1],[12,4],[13,8],[14,16],[15,32]])
      if(pad.buttons[index]?.pressed) bits |= bit;
    if(Math.abs(pad.axes[0])>.3) bits |= pad.axes[0]<0 ? 16 : 32;
    if(Math.abs(pad.axes[1])>.3) bits |= pad.axes[1]<0 ? 4 : 8;
  }
  return bits;
}
function select(n) {
  const buttons = [...choices.children];
  selected = (n + buttons.length) % buttons.length;
  buttons.forEach((b,i)=>b.classList.toggle('active',i===selected));
}
function ask(items=[],cancel=false) {
  return new Promise(resolve=>{
    function done(i) {
      respond = null;
      choices.replaceChildren();
      resolve(i);
    }
    for(const item of items) {
      const b = document.createElement('button');
      const index = choices.children.length;
      b.textContent = item;
      b.onpointerenter = ()=>select(index);
      b.onclick = ()=>done(index);
      choices.append(b);
    }
    if(items.length) select(0);
    respond = bits=>{
      if(bits & 1) done(selected);
      else if(cancel && bits & 2) done(-1);
      else if(items.length && bits & 60) select(selected + (bits & 20 ? -1 : 1));
    };
  });
}

const tickMs = 1000/60;
let last = 0, elapsed = 0, finish;
document.addEventListener('visibilitychange',()=>{ last = 0; elapsed = 0; });
function bounce() {
  $('sundae')?.animate([{translate:'0 0'},{translate:'0 '+px(-30)},{translate:'0 0'}],300);
}
function loop(now) {
  try {
    const delta = last ? Math.min(100,now-last) : tickMs;
    elapsed += delta;
    last = now;
    const held = input();
    // Near 60 Hz, rounded timestamps can alternate between zero and two
    // updates. Keep one tick inside a 1 ms margin, carrying the debt forward.
    const steady = Math.abs(delta-tickMs)<0.5 && elapsed>=tickMs-1 && elapsed<2*tickMs+1;
    const ticks = steady ? 1 : Math.max(0,Math.floor((elapsed+0.25)/tickMs));
    for(let left=ticks;left>0;left--) {
      elapsed -= tickMs;
      const press = (held & ~previous) | pending;
      previous = held;
      pending = 0;
      if (finish) {
        // Catch up simulation and audio, but render only the last tick.
        if(vm.tick(held,press,audio,vars,bounce,left===1)) {
          finish();
          finish = null;
        }
      } else if(respond) respond(press);
      else if(!running && !start.disabled && (press & 1)) start.click();
    }
    if(finish && ticks) vm.draw();
    requestAnimationFrame(loop);
  } catch (e) { fail(e); }
}

function value(word) {
  return /^-?\d+$/.test(word) ? Number(word) : vars[word] ?? 0;
}
function calculate(tokens) {
  let total = 0, term = value(tokens[0]);
  for(let i=1; i<tokens.length; i+=2) {
    const n = value(tokens[i+1]);
    switch(tokens[i]) {
      case '*': term = Math.imul(term,n); break;
      case '/': term = Math.trunc(term/n); break;
      case '+': case '-': total += term; term = tokens[i] === '+' ? n : -n; break;
      default: throw Error(tokens.join(' '));
    }
  }
  return (total+term)|0;
}
function test(a,op,b) {
  const x = value(a), y = value(b);
  return {'==':x===y,'!=':x!==y,'>':x>y,'<':x<y,'>=':x>=y,'<=':x<=y}[op];
}
function asset(key) {
  if(!game.resources[key]) throw Error('素材がありません '+key);
  return game.resources[key];
}
function clear() {
  $('background').replaceChildren();
  $('cast').replaceChildren();
  dialog.hidden = true;
}
function px(n) { return n * game.width / 1920 + 'px'; }
function background(slot,name,dir,speed) {
  $(slot)?.remove();
  const layer = document.createElement('div');
  layer.id = slot;
  layer.className = 'bg';
  layer.style.zIndex = slot.slice(-1);
  const key = 'Backgrounds/'+name;
  layer.style.backgroundImage = 'url("'+asset(key)+'")';
  $('background').append(layer);
  if(dir) {
    const [w,h] = game.art_size[key];
    const period = 1920*h/w;
    layer.style.backgroundSize = '100% '+px(period);
    layer.animate([{backgroundPositionY:'0px'},
      {backgroundPositionY:px((dir==='up'?-1:1)*period)}],
      {duration:1000*period*speed/60,iterations:Infinity});
  }
}
function position(x,y) { return {left:px(960+Number(x)),top:px(540-Number(y))}; }
function show(id,pose,x,y,size) {
  $(id)?.remove();
  const img = new Image();
  img.id = id;
  img.className = 'actor';
  const key = 'Characters/'+id+(pose ? '/'+pose : '');
  img.src = asset(key);
  const [w,h] = game.art_size[key];
  Object.assign(img.style,position(x,y),{width:px(w*size),height:px(h*size)});
  $('cast').append(img);
}
async function slots(load) {
  const prefix = 'aph:strawberry:v1:'+new URL('.',location.href).pathname+':';
  try {
    const saves = [0,1,2,3].map(i=>JSON.parse(localStorage.getItem(prefix+i)));
    const n = await ask(saves.map((s,i)=>(load?'ロード ':'セーブ ')+(i+1)+'　'+(s?.date || '空き')),true);
    if(n<0) return;
    if(load) {
      if(saves[n]) Object.assign(vars,saves[n].vars);
      else await ask(['セーブデータがありません']);
    } else {
      if(saves[n] && await ask(['戻る','上書きする'],true)!==1) return;
      localStorage.setItem(prefix+n,JSON.stringify({date:new Date().toLocaleString('ja-JP'),vars}));
    }
  } catch {
    await ask(['ブラウザの保存領域を利用できません']);
  }
}
async function play() {
  const script = game.script;
  const labels = new Map();
  script.forEach((s,i)=>{if(s.startsWith('label ')) labels.set(s.slice(6),i+1);});
  function jump(name) {
    if(!labels.has(name)) throw Error('ラベルがありません '+name);
    pc = labels.get(name);
  }
  jump('Title');
  let steps = 0;
  for(;;) {
    if(++steps > 2000) throw Error('台本のループを確認してください');
    const line = script[pc++];
    const words = line.split(/\s+/);
    const [op,a,b,c,d,e] = words;
    switch(op) {
      case 'config': case 'label': case 'setactive': break;
      case 'clear': clear(); break;
      case 'int': vars[a] = calculate(words.slice(3)); break;
      case 'if': if(test(a,b,c)) jump(d); break;
      case 'jump': jump(a); break;
      case 'bg0': case 'bg1': case 'bg2': case 'bg3': background(op,a); break;
      case 'bg_scroll': background(a,b,d,+e); break;
      case 'show': if(e) show(a,b,c,d,e); else show(a,null,b,c,d); break;
      case 'move': {
        const target = position(b,c);
        const easing = {easein:'ease-in',easeout:'ease-out',easeinout:'ease-in-out'}[e] || 'linear';
        await $(a).animate([target],{duration:d*1000,easing}).finished;
        Object.assign($(a).style,target);
        break;
      }
      case 'white': await $('veil').animate([{opacity:1},{opacity:0}],b*1000).finished; break;
      case 'fade': await $(b).animate([{opacity:1},{opacity:0}],c*1000).finished; $(b).remove(); break;
      case 'wait': await wait(+a); break;
      case 'bgm':
        if(a==='play') {
          bgm?.pause();
          bgm = new Audio(asset('Audio/BGM/'+b));
          bgm.loop = true;
          bgm.play().catch(console.warn);
        } else if(bgm) {
          for(let i=1;i<=12;i++){ await wait(b/12); bgm.volume=1-i/12; }
          bgm.pause();
        }
        break;
      case 'se': new Audio(asset('Audio/SE/'+b)).play().catch(console.warn); break;
      case 'say': {
        const [,who,text] = line.match(/^say\s+(?:(\S+)\s+)?"(.*)"$/);
        dialog.replaceChildren();
        if(who) {
          const title = document.createElement('b');
          title.textContent = who;
          dialog.append(title);
        }
        dialog.append(text.replaceAll('\\n','\n'));
        dialog.hidden = !text;
        await ask();
        steps = 0;
        dialog.hidden = true;
        break;
      }
      case 'choice': case 'ui_choice': {
        const entries = [];
        while(script[pc]!=='}') {
          const entry = script[pc++];
          if(entry!=='{') entries.push(entry.match(/^"(.+?)".*->\s+(\S+)$/));
        }
        pc++;
        const n = await ask(entries.map(m=>m[1]),op==='ui_choice');
        jump(n<0?'Select':entries[n][2]);
        steps = 0;
        break;
      }
      case 'call': await slots(a==='loadmode'); break;
      case 'VM':
        if(a==='start') {
          start.textContent = '読み込み中…';
          start.disabled = true;
          start.hidden = false;
          await vm.open(b,vars);
          start.hidden = true;
          await new Promise(resolve=>finish=resolve);
          steps = 0;
        }
        break;
      default: throw Error('未対応の台本命令 '+line);
    }
  }
}

async function boot() {
  const response = await fetch('game.json',{cache:'no-cache'});
  game = await response.json();
  resize();
  vm = await engine(document.querySelector('canvas'),game);
  start.disabled = false;
  start.innerHTML = 'クリックまたは Enter で開始<small>方向キーで移動　Z で決定・連射　Esc で戻る</small>';
  start.onclick = ()=>{
    running = true;
    screen.classList.remove('loading');
    start.hidden = true;
    audio = new AudioContext();
    audio.resume();
    pending = 0;
    previous = input();
    play().catch(fail);
  };
  requestAnimationFrame(loop);
}
boot().catch(fail);

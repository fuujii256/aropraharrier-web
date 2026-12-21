import init from './aph.js';

// The guest's RGBA stride and dimensions are independent of the VN output.
function renderer(canvas,frameWidth,frameHeight) {
  const gl = canvas.getContext('webgl2', {alpha:true, antialias:false});
  if (!gl) throw Error('WebGL 2 を有効にしてください。');
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, '#version 300 es\n' + source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  shader(gl.VERTEX_SHADER, `out vec2 uv;
    void main() {
      vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
      uv = vec2(p.x, 1.0-p.y);
      gl_Position = vec4(p*2.0-1.0,0.,1.);
    }`);
  shader(gl.FRAGMENT_SHADER, `precision highp float;
    uniform sampler2D frame;
    in vec2 uv;
    out vec4 color;
    void main(){ color = texture(frame,uv).bgra; }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,frameWidth,frameHeight);
  return (heap, offset, picker) => {
    // picker: VM view picker 1230 540 1. Stages: centre and fit to height.
    const scale = canvas.height / 1080;
    const w = picker ? frameWidth : Math.floor(canvas.height*frameWidth/frameHeight);
    const h = picker ? frameHeight : canvas.height;
    const cx = picker ? Math.floor(1230*scale) : canvas.width/2;
    gl.viewport(cx-Math.floor(w/2),(canvas.height-h)/2,w,h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,frameWidth,frameHeight,gl.RGBA,gl.UNSIGNED_BYTE,heap,offset);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}

export async function engine(canvas, {scenes,width,height}) {
  canvas.width = width;
  canvas.height = height;
  const m = await init({locateFile:file=>file+'?width='+width});
  const frameWidth = m._scene_width(), frameHeight = m._scene_height();
  if (frameWidth !== 1280*width/1920 || frameHeight !== 896*height/1080)
    throw Error('解像度が一致しません。WebGL版を再読み込みしてください。');
  const draw = renderer(canvas,frameWidth,frameHeight);
  const fs = m.FS;
  fs.mkdirTree('/scene/Assets');
  let files = [], nextTime = 0;
  function fail() { throw Error(m.UTF8ToString(m._scene_error()) || 'VM の起動に失敗しました'); }
  function audio(ctx) {
    if (ctx.state !== 'running') return;
    const samples = m._scene_audio() >> 1;
    const buffer = ctx.createBuffer(2,800,48000);
    for (let c = 0; c < 2; c++) {
      const channel = buffer.getChannelData(c);
      for(let i = 0; i < 800; i++) channel[i] = m.HEAP16[samples+i*2+c]/32768;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    if (nextTime < ctx.currentTime || nextTime > ctx.currentTime+0.2) nextTime = ctx.currentTime+0.05;
    source.start(nextTime);
    nextTime += 1/60;
  }
  return {
    async open(key, vars) {
      const response = await fetch(key+'.data',{cache:'no-cache'});
      if (!response.ok) throw Error(key + ' の読み込みに失敗しました');
      const bytes = new Uint8Array(await response.arrayBuffer());
      for (const name of files) fs.unlink(name);
      files = [];
      let offset = 0;
      for (const [path,size] of scenes[key]) {
        const name = '/scene/'+path;
        fs.writeFile(name,bytes.subarray(offset,offset+size));
        files.push(name);
        offset += size;
      }
      if (offset !== bytes.length) throw Error('作品データを再読み込みしてください');
      const menu = key === 'picker';
      const names = menu ? ['layers','initial','initial_level'] : ['vn_session','vn_total','unused'];
      if (!m._scene_open(+menu,...names.map(n=>vars[key+'.'+n] || 0))) fail();
      canvas.hidden = false;
      canvas.dataset.scene = key;
      nextTime = 0;
    },
    tick(held,pressed,ctx,vars,bounce,present=true) {
      const result = m._scene_tick(held,pressed,+present);
      if (result < 0) fail();
      audio(ctx);
      if (m._scene_bounce()) bounce();
      if (!result) return false;
      const key = canvas.dataset.scene;
      vars[key+'.result'] = result;
      const menu = key === 'picker';
      const names = menu ? ['selected','difficulty'] : ['score','lives','checkpoint'];
      names.forEach((name,i)=>vars[key+'.'+name] = m._scene_port((menu ? 3 : 2)+i));
      m._scene_close();
      canvas.hidden = true;
      delete canvas.dataset.scene;
      return true;
    },
    draw() { draw(m.HEAPU8,m._scene_pixels(),canvas.dataset.scene==='picker'); }
  };
}

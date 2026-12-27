// Draws what Blood decided: a poster of squeezed rows, then the liquid in front of it.
// Shape, motion, camera and colour arrive from the module. Only light is worked out here.

const HEAD = '#version 300 es\nprecision highp float;precision highp int;\n'

const QUAD = HEAD + 'out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}'

const DROP = HEAD + `
layout(location=0) in vec4 drop;
uniform mat4 view, proj; uniform float radius, high; uniform vec3 shift;
out vec3 eye;
void main(){
  eye=(view*vec4(drop.xyz+shift,1.)).xyz;
  gl_Position=proj*vec4(eye,1.);
  gl_PointSize=max(radius*proj[1][1]*high/-eye.z,2.);
}`

const DEPTH = HEAD + `
in vec3 eye; uniform mat4 proj; uniform float radius, mid; out vec4 o;
void main(){
  vec2 q=gl_PointCoord*2.-1.; float r=dot(q,q); if(r>1.) discard;
  float z=eye.z+radius*sqrt(1.-r);
  vec4 c=proj*vec4(0,0,z,1); gl_FragDepth=c.z/c.w*.5+.5;
  o=vec4(z+mid,0,0,1);
}`

const FIELD = HEAD + `
in vec3 eye; out vec4 o;
void main(){ vec2 q=gl_PointCoord*2.-1.; float r=1.-dot(q,q); if(r<=0.) discard; o=vec4(r*r*r,0,0,1); }`

// Narrow-range smoothing: neighbours too far in front or behind may not drag the surface.
const SMOOTH = HEAD + `
in vec2 uv; uniform sampler2D src; uniform vec2 way; uniform int taps; uniform float range; out vec4 o;
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy), top=textureSize(src,0)-1; float c=texelFetch(src,at,0).r;
  if(c<-900.){ o=vec4(c); return; }
  float sum=c, w=1., s=float(taps)*.5;
  for(int i=1;i<=taps;i++){
    float g=exp(-float(i*i)/(2.*s*s));
    float a=texelFetch(src,clamp(at+ivec2(way)*i,ivec2(0),top),0).r, b=texelFetch(src,clamp(at-ivec2(way)*i,ivec2(0),top),0).r;
    if(a>c-range){ sum+=min(a,c+range*.5)*g; w+=g; }
    if(b>c-range){ sum+=min(b,c+range*.5)*g; w+=g; }
  }
  o=vec4(sum/w);
}`

const NORMAL = HEAD + `
in vec2 uv; uniform sampler2D depth, field; uniform float cell; out vec4 o;
float d(ivec2 p){ return texelFetch(depth,clamp(p,ivec2(0),textureSize(depth,0)-1),0).r; }
float pick(float a,float c,float b){ float l=c-a, r=b-c; if(a<-900.) l=r; if(b<-900.) r=l; if(a<-900.&&b<-900.) return 0.; return abs(l-r)>2.5*cell ? (abs(l)<abs(r)?l:r) : .5*(l+r); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy); float c=d(p);
  vec2 t=1.5/vec2(textureSize(field,0));
  float f=texture(field,uv).r;
  vec2 g=vec2(texture(field,uv+vec2(t.x,0)).r-texture(field,uv-vec2(t.x,0)).r, texture(field,uv+vec2(0,t.y)).r-texture(field,uv-vec2(0,t.y)).r);
  vec2 s=vec2(0); if(c>-900.) s=clamp(vec2(pick(d(p-ivec2(1,0)),c,d(p+ivec2(1,0))),pick(d(p-ivec2(0,1)),c,d(p+ivec2(0,1))))/cell,-4.,4.);
  float rim=1.-smoothstep(1.2,5.,f);
  vec2 out_=-g/(length(g)+.02);
  vec3 n=normalize(vec3(-s*(1.-rim*.6)+out_*rim*rim*2.4,1.));
  o=vec4(n.xy,f,c);
}`

const POSTER = HEAD + `
in vec2 uv; uniform vec4 rows[24], tints[16]; uniform int count; uniform highp sampler2DArray words; uniform float aspect, high; out vec4 o;
void main(){
  float y=1.-uv.y; vec4 r=rows[0]; for(int i=0;i<count;i++) if(y>=rows[i].x) r=rows[i];
  int c=int(r.z+.5); vec3 ground=tints[c*2].rgb, ink=tints[c*2+1].rgb;
  float tall=r.y-r.x, gap=min(5./high,tall*.12);
  float v=(y-r.x-gap)/max(tall-2.*gap,.0001);
  float x=uv.x*aspect/(aspect<1.?1.35:2.05)+r.w;
  float dx=dFdx(uv.x)*aspect/(aspect<1.?1.35:2.05), dy=1./(high*max(tall,.0001));
  float m=(v<0.||v>1.)?0.:textureGrad(words,vec3(x,v,float(c)),vec2(dx,0),vec2(0,dy)).r;
  o=vec4(mix(ground,ink,m),1.);
}`

const LIGHT = HEAD + `
in vec2 uv; uniform sampler2D poster, shape, field; uniform vec4 paint; uniform float aspect, time; out vec4 o;
const float EDGE=1.05;
float box(vec2 p,vec2 c,vec2 s,float soft){ vec2 d=abs(p-c)-s; return (1.-smoothstep(-soft,soft,d.x))*(1.-smoothstep(-soft,soft,d.y)); }
// A photographer's set: one big window, one strip light, a dark room, the poster as the floor.
vec3 room(vec2 p, vec3 floor_, float mirror){
  vec3 c=mix(floor_*.6,vec3(.05,.05,.07),smoothstep(-.7,.5,p.y)*.8);
  vec3 silver=mix(vec3(.16,.17,.22),vec3(.93,.95,1.),smoothstep(-.25,.75,p.y+.35*p.x));
  silver=mix(silver,vec3(.72,.74,.82),smoothstep(-.35,-.8,p.y));
  return mix(c,silver,mirror);
}
vec3 lamps(vec2 p){
  vec3 c=vec3(1.9)*box(p,vec2(-.34,.42),vec2(.17,.13),.018)*(1.-.9*box(p,vec2(-.34,.42),vec2(.006,.2),.004));
  c+=vec3(1.1,1.05,1.)*box(p,vec2(.62,.12),vec2(.035,.36),.02);
  c+=vec3(.55)*box(p,vec2(.05,-.74),vec2(.4,.03),.05);
  return c;
}
void main(){
  vec2 e=1./vec2(textureSize(shape,0));
  vec4 s=texture(shape,uv); float f=s.z;
  for(int i=0;i<8;i++){ float a=float(i)*.7854; s.xy+=texture(shape,uv+vec2(cos(a),sin(a))*e*(i%2==0?1.6:2.8)).xy; } s.xy/=9.; vec3 n=vec3(s.xy,sqrt(max(1.-dot(s.xy,s.xy),.0)));
  vec3 back=texture(poster,uv).rgb;
  vec2 fall=vec2(-.016/aspect,.03);
  float dim=0.; for(int i=0;i<3;i++) dim+=textureLod(field,uv+fall*(1.+float(i)*.5),2.5+float(i)).r;
  dim=1.-exp(-dim*.055);
  vec3 tint=mix(paint.rgb,vec3(.6),paint.a);
  float lum=dot(back,vec3(.3,.6,.1));
  vec3 shade=back*mix(vec3(1.),mix(tint*.45,vec3(.32),.35),dim*.62);
  if(lum<.12) shade=back+tint*dim*.07;
  float cover=smoothstep(EDGE-max(fwidth(f),.02),EDGE+max(fwidth(f),.02),f);
  if(cover<=0.){ o=vec4(shade,1.); return; }
  float thick=1.-exp(-max(f-EDGE,0.)*.085);
  vec2 bend=-n.xy*(.05+.1*thick)/vec2(aspect,1.);
  vec3 through=vec3(texture(poster,uv+bend*.92).r,texture(poster,uv+bend).g,texture(poster,uv+bend*1.08).b);
  vec3 r=reflect(vec3(0,0,-1),n);
  vec3 floor_=textureLod(poster,uv+vec2(r.x*.2,-.2),0.).rgb;
  float light=max(dot(n,normalize(vec3(-.4,.62,.68))),0.);
  vec3 flesh=paint.rgb*(.5+.56*light*light+.14*n.y+.2*smoothstep(.5,.9,paint.g));
  flesh+=paint.rgb*vec3(1.,.35,.3)*pow(1.-n.z,1.5)*.35*(1.-dot(paint.rgb,vec3(.333)));
  vec3 clear_=mix(through,vec3(dot(through,vec3(.33))),.35)*paint.rgb*1.1+paint.rgb*.12;
  vec3 body=mix(clear_,flesh,clamp(thick*1.3+.35,0.,1.));
  float fres=.045+.955*pow(1.-n.z,5.);
  vec2 p=r.xy/(1.+max(r.z,-.6));
  vec3 around=room(p,floor_,paint.a), bulbs=lamps(p);
  vec3 glass=body*(1.-fres)+around*fres+bulbs*mix(.5,1.,fres);
  glass+=vec3(1.)*pow(max(dot(r,normalize(vec3(-.5,.66,.56))),0.),240.)*.8;
  vec3 oil=.5+.5*cos(6.2831*(vec3(0.,.33,.67)+n.x*.55+n.y*.8+thick*.5+time*.04));
  vec3 metal=around*mix(vec3(1.),oil,.42)+bulbs*.8+oil*.18*(1.-n.z);
  vec3 c=mix(glass,metal,paint.a);
  o=vec4(mix(shade,c,cover),1.);
}`

function build(gl, vs, fs) {
  const p = gl.createProgram()
  for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, text)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
  const at = {}
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(p, i).name
    at[name.replace('[0]', '')] = gl.getUniformLocation(p, name)
  }
  return { p, at }
}

export function openGpu(canvas, words, drops) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
  if (!gl) return null
  const wide = gl.getExtension('EXT_color_buffer_float')
  if (!wide && !gl.getExtension('EXT_color_buffer_half_float')) return null
  const deep = wide ? [gl.R32F, gl.RED, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT]
  const soft = [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT]
  const flat = [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE]

  const run = {
    depth: build(gl, DROP, DEPTH), field: build(gl, DROP, FIELD), smooth: build(gl, QUAD, SMOOTH),
    normal: build(gl, QUAD, NORMAL), poster: build(gl, QUAD, POSTER), light: build(gl, QUAD, LIGHT),
  }

  const empty = gl.createVertexArray()
  const cloud = gl.createVertexArray()
  const buffer = gl.createBuffer()
  gl.bindVertexArray(cloud)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, drops * 16, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)

  const atlas = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, words[0].width, words[0].height, words.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  words.forEach((w, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w.width, w.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, w))
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)

  let sheets = null
  function sheet(w, h, [inner, format, type], filter, mips, z) {
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const fb = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    let rb = null
    if (z) {
      rb = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb)
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer refused')
    return { tex, fb, rb, w, h }
  }

  function resize(w, h, scale) {
    if (sheets) for (const s of Object.values(sheets)) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fb); if (s.rb) gl.deleteRenderbuffer(s.rb) }
    const a = Math.max(2, Math.round(w * scale)), b = Math.max(2, Math.round(h * scale))
    sheets = {
      near: sheet(a, b, deep, gl.NEAREST, false, true), spare: sheet(a, b, deep, gl.NEAREST),
      field: sheet(a >> 1, b >> 1, soft, gl.LINEAR, true), shape: sheet(a, b, soft, gl.LINEAR),
      poster: sheet(w, h, flat, gl.LINEAR),
    }
  }

  function into(target, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.viewport(0, 0, w, h)
  }
  function use(prog, textures = {}) {
    gl.useProgram(prog.p)
    let unit = 0
    for (const [name, [target, tex]] of Object.entries(textures)) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(target, tex)
      gl.uniform1i(prog.at[name], unit++)
    }
    return prog.at
  }
  const two = (tex) => [gl.TEXTURE_2D, tex]

  function draw(frame, pos, time) {
    const { near, spare, field, shape, poster } = sheets
    const w = canvas.width, h = canvas.height, aspect = w / h
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)

    gl.bindVertexArray(empty)
    into(poster.fb, w, h)
    let at = use(run.poster, { words: [gl.TEXTURE_2D_ARRAY, atlas] })
    gl.uniform4fv(at.rows, frame.rows)
    gl.uniform4fv(at.tints, frame.tints)
    gl.uniform1i(at.count, frame.count)
    gl.uniform1f(at.aspect, aspect)
    gl.uniform1f(at.high, h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    gl.bindVertexArray(cloud)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos)
    const count = pos.length / 4
    const mid = frame.lens[1] * 4
    into(near.fb, near.w, near.h)
    gl.enable(gl.DEPTH_TEST)
    gl.clearBufferfv(gl.COLOR, 0, [-1000, 0, 0, 1])
    gl.clearBufferfv(gl.DEPTH, 0, [1])
    at = use(run.depth)
    gl.uniformMatrix4fv(at.view, false, frame.view)
    gl.uniformMatrix4fv(at.proj, false, frame.proj)
    gl.uniform1f(at.radius, 1.15)
    gl.uniform1f(at.high, near.h)
    gl.uniform1f(at.mid, mid)
    gl.uniform3f(at.shift, 0, 0, 0)
    gl.drawArrays(gl.POINTS, 0, count)
    gl.disable(gl.DEPTH_TEST)

    into(field.fb, field.w, field.h)
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1])
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    at = use(run.field)
    gl.uniformMatrix4fv(at.view, false, frame.view)
    gl.uniformMatrix4fv(at.proj, false, frame.proj)
    gl.uniform1f(at.radius, 1.7)
    gl.uniform1f(at.high, field.h)
    gl.uniform3f(at.shift, 0, 0, 0)
    gl.drawArrays(gl.POINTS, 0, count)
    gl.disable(gl.BLEND)
    gl.bindTexture(gl.TEXTURE_2D, field.tex)
    gl.generateMipmap(gl.TEXTURE_2D)

    gl.bindVertexArray(empty)
    const cell = (frame.lens[1] * 2) / near.h
    const taps = Math.max(2, Math.min(14, Math.round(1.0 / cell)))
    let from = near, to = spare
    for (let i = 0; i < 6; i++) {
      into(to.fb, to.w, to.h)
      at = use(run.smooth, { src: two(from.tex) })
      gl.uniform2f(at.way, i % 2 ? 0 : 1, i % 2 ? 1 : 0)
      gl.uniform1i(at.taps, i < 4 ? taps : Math.max(2, taps >> 1))
      gl.uniform1f(at.range, 2.4)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      ;[from, to] = [to, from]
    }
    into(shape.fb, shape.w, shape.h)
    at = use(run.normal, { depth: two(from.tex), field: two(field.tex) })
    gl.uniform1f(at.cell, cell)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    into(null, w, h)
    at = use(run.light, { poster: two(poster.tex), shape: two(shape.tex), field: two(field.tex) })
    gl.uniform4fv(at.paint, frame.paint)
    gl.uniform1f(at.aspect, aspect)
    gl.uniform1f(at.time, time)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  return { draw, resize, gl }
}

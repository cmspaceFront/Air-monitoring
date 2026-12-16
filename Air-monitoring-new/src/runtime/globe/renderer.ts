// Project each SceneView camera ray onto a concentric cloud shell.
// The overlay owns its WebGL state. ArcGIS owns the terrain, basemap and operational layers.
const vertex = `#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(2.*p-1.,0.,1.);
}`
const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec3 eye;
uniform mat4 projection, view;
uniform sampler2D clouds, gas, detail;
uniform float regional;
uniform vec4 bounds;
uniform float lifted, dim;
uniform vec4 area;
uniform sampler2D mask;

uniform float opacity, grid, altitude, soft;
out vec4 color;
// Gaussian weights [1,2,1] in each axis. Ignore missing samples and retain the center mask.
vec4 sampleCloud(sampler2D tex, vec2 uv, float spacing){
  vec4 c=textureLod(tex,uv,0.);
  if(soft<.5 || opacity<=0. || c.a<.5) return c;
  vec2 stepUV=spacing/vec2(textureSize(tex,0));
  vec2 sum=vec2(0.);
  float light=0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec4 t=(i==0 && j==0)?c:textureLod(tex,uv+vec2(i,j)*stepUV,0.);
    float w=float((2-abs(i))*(2-abs(j)))*t.a;
    sum+=vec2(t.r,1.)*w;
    light+=float(i+j)*w*(t.r-c.r);
  }
  c.r=sum.x/max(sum.y,.001);
  c.g=clamp(.5+light/max(sum.y,.001),0.,1.);
  return c;
}
void main(){
  vec2 xy=gl_FragCoord.xy/size*2.-1.;
  vec2 slope=(xy+projection[2].xy)/vec2(projection[0].x,projection[1].y);
  vec3 ray=normalize(transpose(mat3(view))*vec3(slope,-1.));
  float b=dot(ray,eye);
  float radius=1.+min(.0016,max(0.,altitude*.09));
  float d=b*b-dot(eye,eye)+radius*radius;
  if(b>=0. || d<0.) discard;
  vec3 n=normalize(eye+ray*(-b-sqrt(d)));
  vec2 uv=vec2(.5+atan(n.y,n.x)/6.283185307,.5-asin(clamp(n.z,-1.,1.))/3.141592654);
  vec4 c=sampleCloud(clouds,uv,.85);
  vec2 local;

  if(regional > 1.5){
      local = (uv - vec2(0.633333333, 0.233333333))
                / vec2(0.088888889, 0.194444444);
  } else {
      local = (uv - vec2(.65,.2)) / vec2(.075,.1);
  }
  if(regional>1.5){
    c=vec4(0.,0.,0.,1.);
    if(all(greaterThanEqual(local,vec2(0.))) && all(lessThanEqual(local,vec2(1.))))
      c=sampleCloud(detail,local,.95);
  } else if(regional>.5 && all(greaterThan(local,vec2(0.))) && all(lessThan(local,vec2(1.)))){
    vec2 border=min(local,1.-local);
    float weight=smoothstep(0.,.03,min(border.x,border.y))*(1.-smoothstep(.55,1.1,altitude));
    c=mix(c,sampleCloud(detail,local,1.45),weight);
  }
  // The opacity slider is an upper bound, including dense overcast and NoData.
  float density=smoothstep(.04,1.,c.r);
  float alpha=opacity*c.a*density;
  vec3 rgb=mix(vec3(.52,.67,.79),vec3(.84,.92,.98),density);
  if(soft>.5){
    rgb=clamp(mix(vec3(.55,.63,.72),vec3(.98,.99,1.),sqrt(density))+.42*(c.g-.5),0.,1.);
  }
  if(c.a<.5){
    alpha=opacity*.27*step(.85,fract((gl_FragCoord.x+gl_FragCoord.y)/12.));
    rgb=vec3(.53,.79,.85);
  }
  vec2 g=uv*vec2(24.,12.);
  vec2 l=abs(fract(g+.5)-.5)/max(fwidth(g),vec2(.000001));
  float line=grid*.38*(1.-smoothstep(.15,1.,min(l.x,l.y)));
  vec4 layer=vec4(0.);
  if(lifted>0.){
    float shell=1.+min(.00085,max(0.,altitude*.06));
    float hit=b*b-dot(eye,eye)+shell*shell;
    if(hit>=0.){
      vec3 q=normalize(eye+ray*(-b-sqrt(hit)));
      vec2 merc=6378137.*vec2(atan(q.y,q.x),atanh(clamp(q.z,-.996,.996)));
      vec2 tex=(merc-bounds.xy)/(bounds.zw-bounds.xy);
      if(all(greaterThanEqual(tex,vec2(0.))) && all(lessThanEqual(tex,vec2(1.)))){
        layer=textureLod(gas,vec2(tex.x,1.-tex.y),0.);
        layer.a*=lifted;
      }
    }
  }
  if(dim>0.){
    vec3 ground=normalize(eye+ray*(-b-sqrt(max(0.,b*b-dot(eye,eye)+1.))));
    vec2 m=6378137.*vec2(atan(ground.y,ground.x),atanh(clamp(ground.z,-.996,.996)));
    vec2 a=(m-area.xy)/(area.zw-area.xy);
    float inside=0.;
    if(all(greaterThanEqual(a,vec2(0.))) && all(lessThanEqual(a,vec2(1.))))
      inside=textureLod(mask,vec2(a.x,1.-a.y),0.).a;
    float k=(1.-inside)*dim*(1.-smoothstep(.50,1.2,altitude));
    float sum=layer.a+(1.-layer.a)*k;
    layer.rgb=(layer.rgb*layer.a*(1.-k)+vec3(.016,.03,.065)*k)/max(.00001,sum);
    layer.a=sum;
  }
  alpha=max(alpha,line);
  float total=alpha+layer.a*(1.-alpha);
  color=vec4(mix(rgb,vec3(.25,.9,1.),line)*alpha+layer.rgb*layer.a*(1.-alpha),total);
}`

export function attachClouds(canvas: HTMLCanvasElement, scene: any, external: any) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
  })
  if (!gl) throw Error('WebGL2')
  const program = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) || 'shader')
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('link')
  gl.useProgram(program)
  const loc = (s: string) => gl.getUniformLocation(program, s)
  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))
  gl.uniform1i(loc('gas'), 1)
  const elevated = gl.createTexture()
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, elevated)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  gl.activeTexture(gl.TEXTURE0)
  const mask = gl.createTexture()
  gl.activeTexture(gl.TEXTURE2)
  gl.bindTexture(gl.TEXTURE_2D, mask)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  gl.uniform1i(loc('mask'), 2)
  gl.activeTexture(gl.TEXTURE0)
  const detail = gl.createTexture()
  gl.activeTexture(gl.TEXTURE3)
  gl.bindTexture(gl.TEXTURE_2D, detail)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  gl.uniform1i(loc('detail'), 3)
  gl.activeTexture(gl.TEXTURE0)
  let dirty = true
  const prev = new Float64Array(35)
  let opacity = 0,
    grid = false,
    soft = false,
    alive = true,
    raised = 0,
    dim = 0
  function redraw() {
    if (!alive) return
    dirty = true
    canvas.style.display = opacity || grid || raised || dim ? 'block' : 'none'
    external.requestRender(scene)
  }
  const renderer = {
    render({ camera }: any) {
      if (!alive || (!opacity && !grid && !raised && !dim)) return
      const cap = scene.interacting || scene.animation ? 1100 : 1920
      const ratio = Math.min(devicePixelRatio, 1.25, cap / Math.max(1, scene.width, scene.height))
      const w = Math.round(scene.width * ratio),
        h = Math.round(scene.height * ratio)
      if (!w || !h) return
      let changed = dirty
      for (let i = 0; i < 35; i++) {
        const v =
          i < 16 ? camera.viewMatrix[i] : i < 32 ? camera.projectionMatrix[i - 16] : camera.eye[i - 32]
        if (v !== prev[i]) {
          prev[i] = v
          changed = true
        }
      }
      if (!changed && w === canvas.width && h === canvas.height) return
      dirty = false
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      gl.viewport(0, 0, w, h)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform2f(loc('size'), w, h)
      const [x, y, z] = camera.eye
      const r = 6378137
      const alt = Math.hypot(x, y, z) / r - 1
      gl.uniform3f(loc('eye'), x / r, y / r, z / r)
      gl.uniformMatrix4fv(loc('view'), false, new Float32Array(camera.viewMatrix))
      gl.uniformMatrix4fv(loc('projection'), false, new Float32Array(camera.projectionMatrix))
      gl.uniform1f(loc('altitude'), alt)
      gl.uniform1f(loc('grid'), Number(grid))
      gl.uniform1f(loc('lifted'), raised)
      gl.uniform1f(loc('dim'), dim)
      gl.uniform1f(loc('soft'), Number(soft))
      gl.uniform1f(loc('opacity'), Math.max(0, Math.min(1, opacity)))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
  external.add(scene, renderer)
  return {
    set(a: number, lines: boolean, smooth = false) {
      soft = smooth
      opacity = a
      grid = lines
      redraw()
    },
    country(data: any) {
      dim = 0
      if (data) {
        const { box, targets } = data
        const img = document.createElement('canvas')
        const k = 2048 / Math.max(box.width, box.height)
        img.width = Math.max(1, Math.round(k * box.width))
        img.height = Math.max(1, Math.round(k * box.height))
        const ctx = img.getContext('2d')!
        for (const { geom } of targets) {
          ctx.beginPath()
          for (const ring of geom.rings) {
            ring.forEach(([x, y]: number[], i: number) => {
              const u = ((x - box.xmin) / box.width) * img.width,
                v = ((box.ymax - y) / box.height) * img.height
              if (i === 0) ctx.moveTo(u, v)
              else ctx.lineTo(u, v)
            })
            ctx.closePath()
          }
          ctx.fill('evenodd')
        }
        gl.activeTexture(gl.TEXTURE2)
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
          gl.uniform4f(loc('area'), box.xmin, box.ymin, box.xmax, box.ymax)
          dim = 0.24
        } finally {
          gl.activeTexture(gl.TEXTURE0)
        }
      }
      redraw()
    },
    gasOpacity(f: number) {
      raised = f
      redraw()
    },
    gasTexture(img: HTMLCanvasElement, box: any) {
      gl.activeTexture(gl.TEXTURE1)
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        if (gl.getError() !== gl.NO_ERROR) throw Error('Gas texture')
        gl.uniform4f(loc('bounds'), box.xmin, box.ymin, box.xmax, box.ymax)
      } finally {
        gl.activeTexture(gl.TEXTURE0)
      }
    },
    detail(img: ImageBitmap, only = false) {
      gl.activeTexture(gl.TEXTURE3)
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        if (gl.getError() !== gl.NO_ERROR) throw Error('Regional texture')
        gl.uniform1f(loc('regional'), only ? 2 : 1)
      } finally {
        gl.activeTexture(gl.TEXTURE0)
      }
      redraw()
    },
    upload(img: ImageBitmap) {
      gl.uniform1f(loc('regional'), 0)
      if (img.width > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw Error('Texture size')
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      if (gl.getError() !== gl.NO_ERROR) throw Error('Texture')
      redraw()
    },
    destroy() {
      alive = false
      external.remove(scene, renderer)
      gl.deleteTexture(detail)
      gl.deleteTexture(mask)
      gl.deleteTexture(elevated)
      gl.deleteTexture(tex)
      gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}

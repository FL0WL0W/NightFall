// WebGL 2 port of Clutch's StaticObjLight.Render and ObjLight.RenderLight.
// Offscreen UVs use world-down Y. Only the final canvas pass flips Y.
const vertex = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2.0 - 1.0, 0., 1.);
}`

const header = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D source;
`

const extract =
  header +
  `
uniform vec2 center, span;
uniform float sharpness;
void main(){
  vec2 coord = center + (uv - 0.5) * span;
  float mask = texture(source, coord).a;
  color = vec4(mask * sharpness);
}`

const extend =
  header +
  `
uniform float scale;
void main(){
  float a = texture(source, uv).r;
  float b = texture(source, (uv - 0.5) / scale + 0.5).r;
  color = vec4(a + b * (1.0 - a));
}`

const light =
  header +
  `
uniform vec3 tint;
uniform float sharpness;
void main(){
  float shadow = texture(source, uv).r * sharpness;
  // Fit to the 400px original's radial samples (222, 184, 97, 26).
  vec2 v = 2.0 * uv - 1.0;
  float r2 = dot(v,v);
  float falloff = 0.871 * exp(-r2 * (2.88 + 1.73*r2)) * (1.0-smoothstep(.86,1.,r2));
  color = vec4(tint * falloff * (1.0 - shadow), 1.);
}`

const composite =
  header +
  `
uniform sampler2D darkness;
uniform vec3 ambientDarkness;
void main(){
  vec2 at = vec2(uv.x,1.-uv.y);
  vec4 surface = texture(source,at);
  vec3 scene = surface.rgb;
  vec3 dim = texture(darkness,at).rgb;
  // Keep some moonlight detail in dark grass instead of clipping to black.
  vec3 lit = max(scene * vec3(.19,.29,.46), scene - dim);
  // Only the ambient contribution is occluded. Direct illumination
  // removes the contact shadow as the darkness buffer approaches zero.
  vec3 remaining = clamp(dim / max(ambientDarkness,vec3(.001)),0.,1.);
  color = vec4(lit * (1. - (1. - surface.a) * remaining),1.);
}`

function program(gl, fragment) {
  const handle = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(handle, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(handle)
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(handle))
  const uniforms = {}
  for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(handle, i).name
    uniforms[name] = gl.getUniformLocation(handle, name)
  }
  return { handle, ...uniforms }
}

export const PAD = 448
export const defaults = {
  ambient: 0.3,
  ambientColor: [0, 0, 0],
  shadowLength: 4,
  shadowFactor: 1.03,
  sharpness: 0.5,
}

export function createLighting(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!gl) return null
  const copy = program(gl, extract),
    stretch = program(gl, extend)
  const lamp = program(gl, light),
    finish = program(gl, composite)
  function makeTexture() {
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }
  function upload(t, img) {
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
  }
  function target() {
    const tex = makeTexture(),
      fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fbo }
  }
  function resize(dst, w, h) {
    if (dst.w === w && dst.h === h) return
    dst.w = w
    dst.h = h
    gl.bindTexture(gl.TEXTURE_2D, dst.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  }
  const scene = makeTexture(),
    mask = makeTexture()
  const dark = target(),
    a = target(),
    b = target()
  resize(a, 256, 256)
  resize(b, 256, 256)
  function pass(dst, shader, src, second) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst?.fbo ?? null)
    gl.viewport(0, 0, dst?.w ?? canvas.width, dst?.h ?? canvas.height)
    gl.useProgram(shader.handle)
    if (second) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, second)
      gl.uniform1i(shader.darkness, 1)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, src)
  }
  const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3)
  return function render(world, casters, lights, settings = defaults) {
    const { width: w, height: h } = canvas
    upload(scene, world)
    upload(mask, casters)
    resize(dark, Math.ceil(w / 2), Math.ceil(h / 2))
    gl.bindFramebuffer(gl.FRAMEBUFFER, dark.fbo)
    const ambientDarkness = settings.ambientColor.map((c) => (1 - c) * settings.ambient)
    gl.clearColor(...ambientDarkness, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT)
    for (const l of lights) {
      const {
        x,
        y,
        r,
        color,
        sharpness = settings.sharpness,
        shadowLength = settings.shadowLength,
        shadowFactor = settings.shadowFactor,
      } = l
      if (l.on === false || x + r < 0 || y + r < 0 || x - r > w || y - r > h) continue
      pass(a, copy, mask)
      gl.uniform2f(copy.center, (x + PAD) / (w + PAD * 2), (y + PAD) / (h + PAD * 2))
      gl.uniform2f(copy.span, (2 * r) / (w + PAD * 2), (2 * r) / (h + PAD * 2))
      gl.uniform1f(copy.sharpness, sharpness)
      draw()
      // Each pair doubles the exponent twice, exactly as in ObjLight.
      for (let i = 0; i < 2 * shadowLength; i++) {
        pass(i % 2 ? a : b, stretch, i % 2 ? b.tex : a.tex)
        gl.uniform1f(stretch.scale, shadowFactor ** (2 ** i))
        draw()
      }
      pass(dark, lamp, a.tex)
      gl.viewport(Math.round((x - r) / 2), Math.round((y - r) / 2), Math.round(r), Math.round(r))
      gl.uniform3fv(lamp.tint, color)
      gl.uniform1f(lamp.sharpness, sharpness)
      gl.enable(gl.BLEND)
      draw()
      gl.disable(gl.BLEND)
    }
    pass(null, finish, scene, dark.tex)
    gl.uniform3fv(finish.ambientDarkness, ambientDarkness)
    draw()
  }
}

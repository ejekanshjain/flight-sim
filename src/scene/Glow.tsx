import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  DepthTexture,
  FloatType,
  RGBFormat,
  type Texture,
  UnsignedInt101111Type,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { nightUniform } from './atmosphere'

// Only light brighter than this glows: by day the sun, fire, and glints, but not white paint
// or cloud in full sun, and at night every lamp. Glow fades in over the range above it.
const THRESHOLD = { day: 1.9, night: 1 }
const FADE_IN = { day: 1.6, night: 0.01 }
// The brightest a pixel counts as, so one glint off metal cannot wash out half the frame
const BRIGHTEST = 7
const STRENGTH = 0.45
const RADIUS = 0.55
// The glow is drawn this many times smaller than the frame, each way
const BLOOM_SCALE = 2
// The two directions each blur runs in
const ACROSS = new Vector2(1, 0)
const DOWN = new Vector2(0, 1)

/**
 * The glow around the brightest light in a frame, worked out into a texture of its own.
 * The stock pass then adds it onto the frame, which draws over the whole multisampled
 * frame a second time. Here the last step for the screen adds it instead.
 */
class GlowPass extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad()

  constructor(size: Vector2) {
    super(size, STRENGTH, RADIUS, THRESHOLD.day)
    const { fragmentShader } = this.materialHighPassFilter
    const lookup = 'vec4 texel = texture2D( tDiffuse, vUv );'
    if (!fragmentShader.includes(lookup)) {
      throw new Error('The glow shader has changed, so its brightest light cannot be capped')
    }
    this.materialHighPassFilter.fragmentShader = fragmentShader.replace(
      lookup,
      `vec4 texel = min( texture2D( tDiffuse, vUv ), vec4( ${BRIGHTEST.toFixed(1)} ) );`
    )
  }

  /** The glow of the last frame given to `render`. */
  get texture() {
    return this.renderTargetsHorizontal[0].texture
  }

  render(renderer: WebGLRenderer, _unused: WebGLRenderTarget, frame: WebGLRenderTarget) {
    const { quad } = this
    // Every step fills its whole target, so none is cleared first
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    const draw = (material: typeof quad.material, target: WebGLRenderTarget) => {
      quad.material = material
      renderer.setRenderTarget(target)
      quad.render(renderer)
    }
    const highPass = this.highPassUniforms as Record<string, { value: unknown }>
    highPass.tDiffuse.value = frame.texture
    const night = nightUniform.value
    highPass.luminosityThreshold.value = THRESHOLD.day + (THRESHOLD.night - THRESHOLD.day) * night
    highPass.smoothWidth.value = FADE_IN.day + (FADE_IN.night - FADE_IN.day) * night
    draw(this.materialHighPassFilter, this.renderTargetBright)

    // Blur at five sizes, each half the one before, across and then down
    let input = this.renderTargetBright
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i]
      blur.uniforms.colorTexture.value = input.texture
      blur.uniforms.direction.value = ACROSS
      draw(blur, this.renderTargetsHorizontal[i])
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture
      blur.uniforms.direction.value = DOWN
      draw(blur, this.renderTargetsVertical[i])
      input = this.renderTargetsVertical[i]
    }

    const { uniforms } = this.compositeMaterial
    uniforms.bloomStrength.value = this.strength
    uniforms.bloomRadius.value = this.radius
    uniforms.bloomTintColors.value = this.bloomTintColors
    draw(this.compositeMaterial, this.renderTargetsHorizontal[0])
    renderer.autoClear = autoClear
  }

  dispose() {
    super.dispose()
    this.quad.dispose()
  }
}

// The film look, worked out on the finished screen colours: deeper contrast, richer muted
// colours, cool shadows against warm highlights, slightly darker corners, and a grain too
// fine to see that keeps a clear sky from showing bands
const GRADE = /* glsl */ `
  vec3 graded = gl_FragColor.rgb;
  graded = mix(graded, graded * graded * (3.0 - 2.0 * graded), 0.2);
  float bright = dot(graded, vec3(0.3, 0.59, 0.11));
  float vivid = max(graded.r, max(graded.g, graded.b)) - min(graded.r, min(graded.g, graded.b));
  graded = mix(vec3(bright), graded, 1.0 + 0.24 * (1.0 - vivid));
  graded += (bright - 0.45) * vec3(0.03, 0.008, -0.03);
  vec2 corner = vUv - 0.5;
  graded *= 1.0 - dot(corner, corner) * 0.26;
  graded += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  gl_FragColor.rgb = graded;
`

/**
 * The step that turns the frame into screen colours: it adds the glow to the frame first, if
 * there is one, and grades the result.
 */
class FinalPass extends OutputPass {
  constructor(glow: Texture | null) {
    super()
    const replace = (from: string, to: string) => {
      const { fragmentShader } = this.material
      if (!fragmentShader.includes(from)) {
        throw new Error('The output shader has changed, so the frame cannot be graded')
      }
      this.material.fragmentShader = fragmentShader.replace(from, to)
    }
    if (glow) {
      replace(
        'uniform sampler2D tDiffuse;',
        'uniform sampler2D tDiffuse;\nuniform sampler2D tGlow;'
      )
      replace(
        'gl_FragColor = texture2D( tDiffuse, vUv );',
        'gl_FragColor = texture2D( tDiffuse, vUv ) + texture2D( tGlow, vUv );'
      )
      this.uniforms.tGlow = { value: glow }
    }
    const { fragmentShader } = this.material
    const end = fragmentShader.lastIndexOf('}')
    this.material.fragmentShader = `${fragmentShader.slice(0, end)}${GRADE}}`
  }
}

/**
 * Draws the whole frame while mounted: the scene into a high-range image with a precise
 * depth buffer, then, with `glow`, a soft glow around the brightest light in view, then the
 * colours for the screen.
 */
export function Output({ glow }: { glow: boolean }) {
  const gl = useThree(state => state.gl)
  const scene = useThree(state => state.scene)
  const camera = useThree(state => state.camera)
  const size = useThree(state => state.size)
  const stages = useMemo(() => {
    // Multisampled, so edges stay as smooth as when drawing straight to the screen. Depth
    // is kept as 32-bit floats, which a reversed depth buffer needs to tell a beach from
    // the sea 20 km away.
    // Colours are packed into four bytes a pixel, half of what the usual format takes, which
    // spares integrated graphics a lot of memory traffic. The grain added at the end hides its coarser steps.
    const frame = new WebGLRenderTarget(1, 1, {
      type: UnsignedInt101111Type,
      format: RGBFormat,
      samples: 4
    })
    frame.depthTexture = new DepthTexture(1, 1, FloatType)
    // Nothing reads the depth back, so it is never copied out of the multisampled buffer
    frame.resolveDepthBuffer = false
    const bloom = glow ? new GlowPass(new Vector2(1, 1)) : null
    const output = new FinalPass(bloom?.texture ?? null)
    output.renderToScreen = true
    return { frame, bloom, output }
  }, [glow])
  useEffect(() => {
    const ratio = gl.getPixelRatio()
    const width = size.width * ratio
    const height = size.height * ratio
    stages.frame.setSize(width, height)
    // The glow is a blur, so it is worked out at half the frame's size each way, which
    // costs a quarter as much and looks the same
    stages.bloom?.setSize(width / BLOOM_SCALE, height / BLOOM_SCALE)
  }, [stages, gl, size])
  useEffect(
    () => () => {
      stages.frame.dispose()
      stages.bloom?.dispose()
      stages.output.dispose()
    },
    [stages]
  )
  // A frame callback with a priority takes over drawing from the default renderer
  useFrame(() => {
    const { frame, bloom, output } = stages
    gl.setRenderTarget(frame)
    gl.render(scene, camera)
    bloom?.render(gl, frame, frame)
    output.render(gl, frame, frame, 0, false)
    gl.setRenderTarget(null)
  }, 1)
  return null
}

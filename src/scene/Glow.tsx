import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { DepthTexture, FloatType, HalfFloatType, Vector2, WebGLRenderTarget } from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'

// Only light brighter than this glows: the sun, lamps, fire, and glints off the sea
const THRESHOLD = 1
const STRENGTH = 0.45
const RADIUS = 0.55
// The glow is drawn this many times smaller than the frame, each way
const BLOOM_SCALE = 2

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
  const composer = useMemo(() => {
    // Multisampled, so edges stay as smooth as when drawing straight to the screen. Depth
    // is kept as 32-bit floats, which a reversed depth buffer needs to tell a beach from
    // the sea 20 km away.
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 })
    target.depthTexture = new DepthTexture(1, 1, FloatType)
    // Nothing reads the depth back, so it is never copied out of the multisampled buffer
    target.resolveDepthBuffer = false
    const passes = new EffectComposer(gl, target)
    passes.addPass(new RenderPass(scene, camera))
    const bloom = glow ? new UnrealBloomPass(new Vector2(1, 1), STRENGTH, RADIUS, THRESHOLD) : null
    if (bloom) passes.addPass(bloom)
    passes.addPass(new OutputPass())
    return { passes, bloom }
  }, [gl, scene, camera, glow])
  useEffect(() => {
    const ratio = gl.getPixelRatio()
    composer.passes.setPixelRatio(ratio)
    composer.passes.setSize(size.width, size.height)
    // The glow is a blur, so it is worked out at half the frame's size each way, which
    // costs a quarter as much and looks the same
    composer.bloom?.setSize((size.width * ratio) / BLOOM_SCALE, (size.height * ratio) / BLOOM_SCALE)
  }, [composer, gl, size])
  useEffect(() => () => composer.passes.dispose(), [composer])
  // A frame callback with a priority takes over drawing from the default renderer
  useFrame((_, delta) => composer.passes.render(delta), 1)
  return null
}

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BackSide,
  type Color,
  Mesh,
  type MeshStandardMaterial,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  Vector3,
  type WebGLRenderTarget
} from 'three'
import { clearSkyUniform, cloudLight, horizon, SUN_DIRECTION, sunGlow, zenith } from './atmosphere'
import { environment } from './environment'
import { detailTexture } from './textures'

// Every material that mirrors the sky, and the picture of the sky they share
const materials = new Set<MeshStandardMaterial>()
let sky: Texture | null = null

/**
 * Makes a material mirror the sky and the ground, `strength` times as bright as they are.
 * Polished metal and glass take 1; paint takes less, for a sheen at glancing angles.
 */
export function shiny<T extends MeshStandardMaterial>(material: T, strength = 1): T {
  material.envMap = sky
  material.envMapIntensity = strength
  materials.add(material)
  material.addEventListener('dispose', () => materials.delete(material))
  return material
}

const VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
const FRAGMENT = /* glsl */ `
  uniform vec3 zenithColor;
  uniform vec3 horizonColor;
  uniform vec3 groundColor;
  uniform vec3 sunGlow;
  uniform vec3 sunDirection;
  uniform vec3 daylight;
  uniform float clearSky;
  uniform sampler2D detailMap;
  varying vec3 vDirection;
  void main() {
    vec3 direction = normalize(vDirection);
    float up = direction.y;
    vec3 above = mix(horizonColor, zenithColor, pow(max(up, 0.0), 0.45));
    // Below the horizon lies the land and sea, lit by the sky
    vec3 below = mix(horizonColor * 0.8, groundColor, smoothstep(0.0, 0.35, -up));
    vec3 color = mix(below, above, smoothstep(-0.02, 0.02, up));
    float sun = max(dot(direction, sunDirection), 0.0);
    // Broken cloud above and patches of land below give paint and metal something to mirror
    vec2 above2 = direction.xz / (abs(up) + 0.25);
    float cloud = smoothstep(0.48, 0.72, texture2D(detailMap, above2 * 0.22 + 0.3).b);
    color = mix(color, daylight * 0.95, cloud * smoothstep(0.03, 0.25, up) * 0.6 * clearSky);
    color *= 1.0 - 0.45 * smoothstep(0.45, 0.65, texture2D(detailMap, above2 * 0.3).a) * smoothstep(0.02, 0.2, -up);
    color += (horizonColor * 0.6 + sunGlow) * pow(sun, 6.0) * 0.5;
    gl_FragColor = vec4(color, 1.0);
  }
`
// Seconds between looks at the sky, so a storm's lightning cannot rebuild it every frame
const CHECK_EVERY = 0.6
// The picture is rebuilt once a colour has moved this far, or the sun has turned this much
// (in radians), so the slow change of the day does not rebuild it all the time
const COLOUR_STEP = 0.03
const SUN_STEP = 0.07
// Pixels along each side of the sky's picture. Building it takes a moment, so it is small.
const SKY_SIZE = 64

/**
 * Keeps the picture of the sky that shiny materials mirror in step with the time of day
 * and the weather. It is rebuilt only when the sky's colours change.
 */
export function Reflections() {
  const gl = useThree(state => state.gl)
  const view = useMemo(() => {
    const material = new ShaderMaterial({
      uniforms: {
        zenithColor: { value: zenith },
        horizonColor: { value: horizon },
        groundColor: { value: environment.ground },
        sunGlow: { value: sunGlow },
        sunDirection: { value: SUN_DIRECTION },
        daylight: cloudLight,
        clearSky: clearSkyUniform,
        detailMap: { value: detailTexture }
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: BackSide,
      depthWrite: false
    })
    const scene = new Scene()
    scene.add(new Mesh(new SphereGeometry(50, 24, 16), material))
    return { scene, material }
  }, [])
  const state = useRef({
    target: null as WebGLRenderTarget | null,
    seen: null as Color[] | null,
    sun: new Vector3(),
    wait: 0
  })
  const generator = useMemo(() => new PMREMGenerator(gl), [gl])

  useEffect(
    () => () => {
      for (const material of materials) material.envMap = null
      sky = null
      state.current.target?.dispose()
      state.current.target = null
      state.current.seen = null
      generator.dispose()
      view.material.dispose()
    },
    [generator, view]
  )

  useFrame((_, delta) => {
    const s = state.current
    s.wait -= delta
    if (s.wait > 0) return
    s.wait = CHECK_EVERY
    const now = [horizon, zenith, sunGlow, environment.ground]
    const { seen } = s
    const same =
      seen !== null &&
      s.sun.angleTo(SUN_DIRECTION) < SUN_STEP &&
      now.every((colour, i) => {
        const { r, g, b } = seen[i]
        const change = Math.max(
          Math.abs(colour.r - r),
          Math.abs(colour.g - g),
          Math.abs(colour.b - b)
        )
        return change < COLOUR_STEP * (0.1 + Math.max(r, g, b))
      })
    if (same) return
    s.seen = now.map(colour => colour.clone())
    s.sun.copy(SUN_DIRECTION)
    // The sky is a soft gradient, so a small picture of it mirrors as well as a big one
    const target = generator.fromScene(view.scene, 0.03, 1, 100, { size: SKY_SIZE })
    const first = sky === null
    sky = target.texture
    for (const material of materials) {
      material.envMap = sky
      // Gaining a sky to mirror changes the material's shader
      if (first) material.needsUpdate = true
    }
    s.target?.dispose()
    s.target = target
  })
  return null
}

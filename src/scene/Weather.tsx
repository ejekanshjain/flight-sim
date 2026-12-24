import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  type Fog,
  type FogExp2,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineSegments,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { game, useGame } from '../game/game'
import { insideCell, STORM_CELLS } from '../game/storm'
import { insideCloud } from '../world/clouds'
import { AIRPORTS, outside } from '../world/island'
import { seededRandom } from '../world/noise'
import { cloudLight, fogUniform, HAZE_GLSL, horizon, SUN_DIRECTION, sunColor } from './atmosphere'
import { useDisposal } from './dispose'
import { environment, updateEnvironment } from './environment'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from './logDepth'
import { detailTexture, puffTexture } from './textures'

// The light of an apron's floodlights reaches this far past its edge and this high above it
const FLOODLIGHT_REACH = 220
const FLOODLIGHT_CEILING = 90
const PORTS = AIRPORTS.filter(airport => airport.kind !== 'airstrip')

/** How well the nearest apron's floodlights light a place: 1 on the apron, 0 out of reach. */
function floodlightAt(x: number, y: number, z: number) {
  let best = 0
  for (const { aprons, elevation } of PORTS) {
    const high = Math.max(0, 1 - Math.max(0, y - elevation) / FLOODLIGHT_CEILING)
    if (high === 0) continue
    for (const apron of aprons) {
      best = Math.max(best, high * (1 - outside(apron, x, z) / FLOODLIGHT_REACH))
    }
  }
  return best
}

/** Sets the sky, haze, and light for the time of day, the weather, and the camera height. */
export function Environment() {
  useFrame(({ scene, camera }) => {
    const { mode, spaceView } = game.getState()
    if (mode === 'space' && spaceView === 'space') return
    const { x, y, z } = camera.position
    const { hour, now } = game.outside
    const { storm } = now
    const { focus } = game
    updateEnvironment(
      hour,
      now,
      y,
      insideCloud(x, y, z),
      storm > 0 ? game.storm.lightning.flash : 0,
      storm > 0 ? insideCell(x, y, z) * storm : 0,
      floodlightAt(focus.x, focus.y, focus.z)
    )
    const fog = scene.fog as FogExp2 | Fog | null
    if (fog && 'density' in fog) {
      fog.color.copy(horizon)
      fog.density = fogUniform.value
    }
    if (scene.background instanceof Color) scene.background.copy(horizon)
  }, -1)
  return null
}

// Side of the square cloud deck, which follows the camera across the map
const DECK_SIZE = 140_000

const DECK_VERTEX = /* glsl */ `
  attribute float side;
  uniform vec2 heights;
  varying vec3 vWorld;
  varying float vSide;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    world.y = mix(heights.x, heights.y, side);
    vWorld = world.xyz;
    vSide = side;
    gl_Position = projectionMatrix * viewMatrix * world;
    ${LOG_DEPTH_VERTEX}
  }
`

const DECK_FRAGMENT = /* glsl */ `
  uniform sampler2D detailMap;
  uniform vec3 horizonColor;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  uniform vec3 daylight;
  uniform float fogDensity;
  uniform float darkness;
  uniform float cover;
  // Storm cells: x, z, and radius. The deck darkens over each one.
  uniform vec3 cells[${STORM_CELLS.length}];
  uniform float stormy;
  varying vec3 vWorld;
  varying float vSide;
  ${HAZE_GLSL}
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    vec2 p = vWorld.xz;
    // Billows at two scales, so the deck is lumpy from far and near
    float lumps = texture2D(detailMap, p * 0.00011).a * 0.6 + texture2D(detailMap, p * 0.0007).a * 0.4;
    // A forming layer fills in from its thickest patches, and a clearing one breaks up into them
    float edge = mix(1.0, -0.3, cover);
    float alpha = smoothstep(edge - 0.14, edge + 0.14, lumps);
    vec3 color;
    if (vSide > 0.5) {
      // Tops in sunshine, with shaded hollows facing away from the sun
      float billow = smoothstep(0.25, 0.85, lumps);
      vec3 hollow = daylight * vec3(0.66, 0.71, 0.8);
      color = mix(hollow, daylight * 1.22 + sunColor * 0.06, billow);
    } else {
      // The underside is grey, darker where the cloud is thickest
      color = daylight * (0.62 - 0.3 * lumps) * (1.0 - darkness);
      // A storm cell's base hangs dark and heavy, wider than its core
      float under = 0.0;
      for (int i = 0; i < ${STORM_CELLS.length}; i++) {
        float reach = distance(p, cells[i].xy) / cells[i].z;
        under = max(under, 1.0 - smoothstep(0.4, 3.2, reach + (lumps - 0.5) * 0.6));
      }
      color *= 1.0 - 0.75 * under * stormy;
    }
    float distance = length(cameraPosition - vWorld);
    gl_FragColor = vec4(applyHaze(color, distance), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** Underside and tops of the overcast deck, one flat sheet each. The shader sets their height. */
function deckGeometry() {
  const sheet = (side: number) => {
    const plane = new PlaneGeometry(DECK_SIZE, DECK_SIZE).rotateX(-Math.PI / 2)
    const count = plane.getAttribute('position').count
    plane.setAttribute('side', new BufferAttribute(new Float32Array(count).fill(side), 1))
    return plane
  }
  return mergeGeometries([sheet(0), sheet(1)])
}

/** The overcast deck for low cloud, rain, and storms: grey from below, bright tops from above. */
export function CloudDeck() {
  const deck = useMemo(() => {
    const material = new ShaderMaterial({
      uniforms: {
        detailMap: { value: detailTexture },
        horizonColor: { value: horizon },
        sunColor: { value: sunColor },
        sunDirection: { value: SUN_DIRECTION },
        daylight: cloudLight,
        fogDensity: fogUniform,
        heights: { value: new Vector2() },
        cover: { value: 0 },
        darkness: { value: 0 },
        cells: { value: STORM_CELLS.map(cell => new Vector3(cell.x, cell.z, cell.radius)) },
        stormy: { value: 0 }
      },
      vertexShader: DECK_VERTEX,
      fragmentShader: DECK_FRAGMENT,
      side: DoubleSide,
      fog: false
    })
    const sheets = new Mesh(deckGeometry(), material)
    sheets.frustumCulled = false
    return sheets
  }, [])
  useDisposal(deck.geometry)
  useFrame(({ camera }) => {
    const { base, top, cover, rain, storm } = game.outside.now
    deck.visible = cover > 0
    if (!deck.visible) return
    // Keep the deck under the camera, snapped so its texture does not slide
    deck.position.set(
      Math.round(camera.position.x / 500) * 500,
      0,
      Math.round(camera.position.z / 500) * 500
    )
    // A whole layer hides what lies behind it, so the graphics card can skip all of that
    deck.material.transparent = cover < 1
    deck.material.depthWrite = cover === 1
    const { uniforms } = deck.material
    uniforms.heights.value.set(base, top)
    uniforms.cover.value = cover
    uniforms.darkness.value = Math.min(1, rain) * 0.25 + storm * 0.17
    uniforms.stormy.value = storm
  })
  return <primitive object={deck} />
}

// Shreds of cloud fill a box this many metres wide around the camera
const WISP_BOX = 420
const WISPS = 64

const WISP_VERTEX = /* glsl */ `
  attribute vec3 place;
  attribute float size;
  uniform vec3 eye;
  uniform vec3 along;
  uniform float box;
  uniform float stretch;
  varying vec2 vUv;
  varying float vFade;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    // Each shred stands still in the air and wraps round, so the box stays full as you fly
    vec3 centre = mod(place - eye, box) - box * 0.5;
    vec3 across = normalize(cross(along, centre));
    vUv = position.xy + 0.5;
    float away = length(centre);
    vFade = smoothstep(12.0, 70.0, away) * (1.0 - smoothstep(box * 0.3, box * 0.5, away));
    vec3 world = eye + centre + (along * position.x * stretch + across * position.y) * size;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    ${LOG_DEPTH_VERTEX}
  }
`

const WISP_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 colour;
  uniform float strength;
  varying vec2 vUv;
  varying float vFade;
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    // Thinnest at the rim, so a shred never shows an outline
    float soft = 1.0 - smoothstep(0.05, 0.42, length(vUv - 0.5));
    vec4 puff = texture2D(map, vUv);
    float alpha = puff.a * puff.b * soft * vFade * strength;
    gl_FragColor = vec4(colour, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** Shreds of cloud that rush past while you fly through one, longer the faster you go. */
export function Wisps() {
  const wisps = useMemo(() => {
    const random = seededRandom(83)
    const geometry = new InstancedBufferGeometry()
    const corners = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])
    geometry.setAttribute('position', new BufferAttribute(corners, 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    const places = Float32Array.from({ length: WISPS * 3 }, () => random() * WISP_BOX)
    const sizes = Float32Array.from({ length: WISPS }, () => 26 + random() * 44)
    geometry.setAttribute('place', new InstancedBufferAttribute(places, 3))
    geometry.setAttribute('size', new InstancedBufferAttribute(sizes, 1))
    geometry.instanceCount = WISPS
    const material = new ShaderMaterial({
      uniforms: {
        map: { value: puffTexture() },
        eye: { value: new Vector3() },
        along: { value: new Vector3(0, 0, 1) },
        box: { value: WISP_BOX },
        stretch: { value: 1 },
        colour: { value: new Color() },
        strength: { value: 0 }
      },
      vertexShader: WISP_VERTEX,
      fragmentShader: WISP_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: DoubleSide
    })
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 4
    return mesh
  }, [])
  // The puff texture is shared with the clouds, so only the wisps' own buffers go
  useEffect(
    () => () => {
      wisps.geometry.dispose()
      wisps.material.dispose()
    },
    [wisps]
  )
  useFrame(({ camera }) => {
    const { uniforms } = wisps.material
    wisps.visible = environment.inCloud > 0.02
    if (!wisps.visible) return
    const { velocity } = game.sim
    const speed = velocity.length()
    uniforms.strength.value = environment.inCloud * 0.5
    uniforms.eye.value.copy(camera.position)
    if (speed > 1) uniforms.along.value.copy(velocity).divideScalar(speed)
    uniforms.stretch.value = 1.2 + Math.min(4, speed / 45)
    // Thin shreds let more light through than the cloud around them
    uniforms.colour.value.copy(horizon).multiplyScalar(1.5)
  })
  return <primitive object={wisps} />
}

// Raindrops fill a box this many metres wide around the camera
const RAIN_BOX = 70
const RAIN_DROPS = { high: 5000, low: 1800 }
// A storm's downpour: more drops, falling faster
const STORM_DROPS = { high: 9000, low: 3200 }
const FALL_SPEED = { rain: 9, storm: 12 }

const RAIN_VERTEX = /* glsl */ `
  attribute float tail;
  uniform float time;
  uniform vec3 eye;
  uniform vec3 streak;
  uniform float box;
  uniform float fall;
  varying float vTail;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    // Each drop falls through the box and wraps around, so the box always stays full
    vec3 drop = position - vec3(0.0, time * fall, 0.0) - eye;
    drop = mod(drop, box) - box * 0.5 + eye;
    // The streak points along the air rushing past, longer the faster you fly
    drop += streak * tail;
    vTail = tail;
    gl_Position = projectionMatrix * viewMatrix * vec4(drop, 1.0);
    ${LOG_DEPTH_VERTEX}
  }
`

const RAIN_FRAGMENT = /* glsl */ `
  uniform vec3 daylight;
  uniform float opacity;
  varying float vTail;
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    gl_FragColor = vec4(daylight * 0.9 + 0.08, opacity * (1.0 - vTail * 0.7));
  }
`

const airflow = new Vector3()

/** Rain streaks around the camera while it is below the cloud base in rain or a storm. */
export function Rain() {
  const storm = useGame(state => state.skies.includes('storm'))
  const rainy = useGame(state => storm || state.skies.includes('rain'))
  const detailed = useGame(state => state.graphics.ground)
  const rain = useMemo(() => {
    const drops = storm ? STORM_DROPS : RAIN_DROPS
    const count = detailed ? drops.high : drops.low
    const random = seededRandom(77)
    const positions = new Float32Array(count * 6)
    const tails = new Float32Array(count * 2)
    for (let i = 0; i < count; i++) {
      const x = random() * RAIN_BOX
      const y = random() * RAIN_BOX
      const z = random() * RAIN_BOX
      positions.set([x, y, z, x, y, z], i * 6)
      tails[i * 2 + 1] = 1
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('tail', new BufferAttribute(tails, 1))
    const material = new ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        eye: { value: new Vector3() },
        streak: { value: new Vector3() },
        box: { value: RAIN_BOX },
        fall: { value: storm ? FALL_SPEED.storm : FALL_SPEED.rain },
        opacity: { value: storm ? 0.42 : 0.32 },
        daylight: cloudLight
      },
      vertexShader: RAIN_VERTEX,
      fragmentShader: RAIN_FRAGMENT,
      transparent: true,
      depthWrite: false
    })
    const lines = new LineSegments(geometry, material)
    lines.frustumCulled = false
    return lines
  }, [detailed, storm])
  useDisposal(rain)
  useFrame(({ camera, clock }) => {
    const falling = rainy && environment.raining
    rain.visible = falling
    if (!falling) return
    const uniforms = (rain.material as ShaderMaterial).uniforms
    uniforms.time.value = clock.elapsedTime
    uniforms.opacity.value = Math.min(1, environment.rain) * (storm ? 0.42 : 0.32)
    uniforms.eye.value.copy(camera.position)
    // Drops fall straight down; the aircraft's own speed sweeps them back past the camera
    const { sim } = game
    airflow.set(0, -uniforms.fall.value, 0).sub(sim.velocity).multiplyScalar(0.035)
    uniforms.streak.value.copy(airflow)
  })
  return <primitive object={rain} />
}

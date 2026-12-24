import { useFrame } from '@react-three/fiber'
import { Fragment, useEffect, useMemo, useRef } from 'react'
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  type DirectionalLight,
  type HemisphereLight,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  Quaternion,
  ShaderMaterial,
  Sphere,
  SRGBColorSpace,
  Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { game, useGame } from '../game/game'
import { CLOUD_DEPTH, CLOUDS, type Cloud } from '../world/clouds'
import { CELL, GRID, groundColor, HEIGHTS, heightAt, WORLD_SIZE } from '../world/island'
import { buildLandCover, MAX_SLOPE } from '../world/landcover'
import { seededRandom } from '../world/noise'
import { TREES } from '../world/scenery'
import {
  clearSkyUniform,
  cloudLight,
  farGroundLight,
  fogUniform,
  HAZE_GLSL,
  hazeBlend,
  horizon,
  lightLevel,
  nightUniform,
  SKY_GLSL,
  SUN_DIRECTION,
  SUNLIT_HAZE_GLSL,
  sunColor,
  sunGlow,
  zenith
} from './atmosphere'
import { billboardMaterial, makeBillboards } from './billboards'
import { CLOUD_SHADE_GLSL, cloudShadeUniforms, shadeByClouds } from './cloudShade'
import { disposeAll } from './dispose'
import { environment } from './environment'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from './logDepth'
import { Still, still } from './still'
import { canopyTexture, cragTexture, depthTexture, detailTexture, MAX_DEPTH } from './textures'

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDirection;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOG_DEPTH_VERTEX}
  }
`
const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 zenithColor;
  uniform vec3 horizonColor;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  uniform vec3 sunGlow;
  uniform vec3 daylight;
  uniform sampler2D detailMap;
  uniform float night;
  uniform float time;
  // 1 under a clear sky, 0 in fog or under cloud, where the sun, moon, and stars cannot be seen
  uniform float clearSky;
  varying vec3 vDirection;
  ${SKY_GLSL}
  float hash(vec3 p) {
    return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  }
  /** Points of light in sky cells of 1 / cells radians: brightness, and a tint in w. */
  vec2 stars(vec3 direction, float cells, float share) {
    vec3 cell = floor(direction * cells);
    float lit = step(1.0 - share, hash(cell));
    float spot = 1.0 - smoothstep(0.06, 0.32, length(fract(direction * cells) - 0.5));
    float twinkle = 0.78 + 0.22 * sin(time * (2.0 + 3.0 * hash(cell + 3.0)) + hash(cell + 5.0) * 40.0);
    return vec2(lit * spot * twinkle * (0.35 + hash(cell + 7.0)), hash(cell + 11.0));
  }
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    vec3 direction = normalize(vDirection);
    vec3 color = skyColor(direction);
    float toSun = dot(direction, sunDirection);
    float sun = max(toSun, 0.0);
    float up = max(direction.y, 0.0);
    float day = 1.0 - night;

    // The sky is paler toward the sun, where the air scatters its light forward
    color += horizonColor * (pow(sun, 5.0) * 0.1 + pow(sun, 28.0) * 0.12) * day * clearSky;
    // Sunrise and sunset: orange low on the sun's side, pink above it, and a faint rose
    // band over the far horizon
    color += sunGlow * (pow(sun, 3.0) * exp(-up * 5.0) * 2.4 + exp(-up * 14.0) * 0.25);
    color += sunGlow.rbg * vec3(0.9, 0.5, 0.45) * pow(sun, 2.5) * exp(-up * 2.6) * 0.22;
    color += sunGlow.r * vec3(0.5, 0.3, 0.42) * (1.0 - smoothstep(-0.9, 0.2, toSun)) * exp(-abs(up - 0.1) * 9.0) * 0.22;

    // Thin, streaky cirrus on a flat layer far above, lit by the day and warmed by a low sun
    vec2 layer = direction.xz / (max(direction.y, 0.0) + 0.14);
    vec2 drift = vec2(time * 0.0007, time * 0.0002);
    vec4 cover = texture2D(detailMap, layer * 0.026 + 0.2 + drift * 0.3);
    // The streaks bend with the broad pattern, so they do not run dead straight
    layer += (cover.rg - 0.5) * 1.6;
    float streaks = texture2D(detailMap, layer * vec2(0.08, 0.2) + drift).a;
    float wisps = texture2D(detailMap, layer * vec2(0.23, 0.47) - drift * 2.0).b;
    float cirrus = smoothstep(0.42, 0.9, streaks * 0.62 + wisps * 0.38) * smoothstep(0.38, 0.75, cover.a);
    cirrus *= smoothstep(0.02, 0.22, direction.y) * clearSky;
    vec3 cirrusLight = daylight * 1.08 + sunGlow * (0.12 + 1.1 * pow(sun, 2.0)) + sunColor * pow(sun, 12.0) * 0.3 * day;
    color = mix(color, cirrusLight, cirrus * 0.55);

    if (night < 0.5) {
      // Sun: a hot disc with a soft limb, a tight glare around it, and a wide glow
      float disc = smoothstep(0.99962, 0.99985, sun);
      color += clearSky * sunColor * (disc * 9.0 + pow(sun, 900.0) * 1.2 + pow(sun, 200.0) * 0.35 + pow(sun, 18.0) * 0.08);
    } else {
      // The moon and the stars come out as the last of the dusk goes
      float dark = night * 2.0 - 1.0;
      // Moon: a gibbous globe with grey seas, and a pale glow around it
      vec3 right = normalize(cross(sunDirection, vec3(0.0, 1.0, 0.0)));
      vec3 above = cross(right, sunDirection);
      vec2 face = vec2(dot(direction, right), dot(direction, above)) / 0.024;
      float rim = dot(face, face);
      if (toSun > 0.0 && rim < 1.0) {
        vec3 globe = vec3(face, sqrt(1.0 - rim));
        float lit = smoothstep(-0.08, 0.3, dot(globe, normalize(vec3(0.62, 0.3, 0.72))));
        float seas = textureLod(detailMap, face * 0.21 + 0.4, 0.0).a;
        vec3 moon = vec3(1.0, 0.98, 0.92) * (0.62 + 0.5 * smoothstep(0.3, 0.7, seas)) * (0.03 + 0.97 * lit);
        color = mix(color, moon * 1.15, dark * clearSky * (1.0 - smoothstep(0.86, 1.0, rim)));
      }
      color += dark * clearSky * sunColor * (pow(sun, 700.0) * 0.22 + pow(sun, 40.0) * 0.05);
      // Stars: bright ones and faint ones, thicker along the Milky Way, fainter in the haze
      float offBand = dot(direction, vec3(0.42, 0.44, -0.79));
      float band = exp(-offBand * offBand * 16.0);
      float dust = textureLod(detailMap, direction.xz * 1.3 + direction.y, 0.0).a;
      vec2 bright = stars(direction, 190.0, 0.004);
      vec2 faint = stars(direction, 420.0, 0.006 + 0.012 * band * dust);
      vec3 starLight = mix(vec3(1.0, 0.86, 0.72), vec3(0.78, 0.87, 1.0), bright.y) * bright.x * 1.5;
      starLight += vec3(0.86, 0.9, 1.0) * faint.x * 0.5;
      starLight += vec3(0.5, 0.56, 0.72) * band * (0.25 + 0.75 * dust) * 0.045;
      color += starLight * dark * clearSky * (1.0 - cirrus * 0.8) * smoothstep(0.02, 0.3, up);
    }
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** Sky dome with haze at the horizon, high cirrus, the sun, the moon, and stars. */
export function Sky() {
  const mesh = useRef<Mesh>(null)
  // Built by hand: the shared uniform objects must reach the shader as they are, so the
  // night and fog values written into them each frame show up here
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          zenithColor: { value: zenith },
          horizonColor: { value: horizon },
          sunColor: { value: sunColor },
          sunDirection: { value: SUN_DIRECTION },
          sunGlow: { value: sunGlow },
          daylight: cloudLight,
          detailMap: { value: detailTexture },
          night: nightUniform,
          time: { value: 0 },
          clearSky: clearSkyUniform
        },
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        side: BackSide,
        depthWrite: false,
        fog: false
      }),
    []
  )
  useFrame(({ camera, clock }) => {
    mesh.current?.position.copy(camera.position)
    material.uniforms.time.value = clock.elapsedTime
  })
  return (
    <mesh ref={mesh} scale={40_000} renderOrder={1} frustumCulled={false} material={material}>
      <sphereGeometry args={[1, 32, 24]} />
    </mesh>
  )
}

// Metres either side of a small aircraft that its shadow map covers
const SHADOW_REACH = 26

/**
 * Sunlight (or moonlight) and sky light, set by the time of day and the weather.
 * The shadow follows the aircraft so it stays sharp.
 */
export function Lights() {
  const shadows = useGame(state => state.graphics.shadows)
  const spec = useGame(state => state.flown)
  // The shadow map covers the whole aircraft, with room for what stands beside it
  const reach = useMemo(() => {
    const nose = Math.min(...spec.hullPoints.map(point => point.position.z))
    const tail = Math.max(...spec.hullPoints.map(point => point.position.z))
    return Math.max(SHADOW_REACH, Math.max(spec.wingSpan, tail - nose) * 0.75)
  }, [spec])
  const sun = useRef<DirectionalLight>(null)
  const sky = useRef<HemisphereLight>(null)
  useFrame(() => {
    const light = sun.current
    if (!light) return
    light.position.copy(game.focus).addScaledVector(SUN_DIRECTION, 300)
    light.target.position.copy(game.focus)
    light.target.updateMatrixWorld()
    light.color.copy(sunColor)
    light.intensity = environment.sunIntensity
    if (!sky.current) return
    sky.current.color.copy(environment.sky)
    sky.current.groundColor.copy(environment.ground)
    sky.current.intensity = environment.ambient
  })
  return (
    <>
      <hemisphereLight ref={sky} args={['#c3d8f2', '#6a6450', 1.05]} />
      <directionalLight
        // A new light for each shadow setting, so its shadow map is built at the new size
        key={`${shadows} ${reach}`}
        ref={sun}
        // Turning the shadow off on the light makes materials drop their shadow lookups
        castShadow={shadows !== 'off'}
        intensity={3}
        shadow-mapSize={shadows === 'sharp' ? [4096, 4096] : [2048, 2048]}
        shadow-bias={-0.0004}
        // Lifts the lookup off the surface by about one texel, so nothing shades itself
        shadow-normalBias={reach / (shadows === 'sharp' ? 2048 : 1024)}
      >
        <orthographicCamera attach="shadow-camera" args={[-reach, reach, reach, -reach, 1, 900]} />
      </directionalLight>
    </>
  )
}

// The terrain and the forests are each split into this many regions per side
const TERRAIN_REGIONS = 8
// Regions whose nearest edge is farther than this are drawn at half detail
const TERRAIN_DETAIL_RANGE = 7000
// Height counts for this much more than distance, as a hill's outline hardly shows from above
const TERRAIN_HEIGHT_SHARE = 2.5
const FOREST_REGIONS = 40
// Trees farther than this from the camera are smaller than a pixel, and the canopy painted
// on the ground stands in for them
const FOREST_RANGE = 13_000
// Within this distance trees take their full shape; beyond it a plain one
const FOREST_DETAIL_RANGE = 900
// After every other solid thing, which draws at 0, and before the sky, which draws at 1
const GROUND_ORDER = 0.5

// Steps in terrain cells to look out from a point for the ground that hides its sky
const SKYLINE = [
  [1, 0],
  [0.7, 0.7],
  [0, 1],
  [-0.7, 0.7],
  [-1, 0],
  [-0.7, -0.7],
  [0, -1],
  [0.7, -0.7]
]
const SKYLINE_REACH = [2, 5, 11]

/**
 * Share of the sky seen from a terrain corner, from 1 on open ground down to about 0.4 at the
 * foot of a gorge. Valleys and gullies then sit in soft shade, worked out once as the map loads.
 */
function openSky(i: number, j: number) {
  const side = GRID + 1
  const height = HEIGHTS[j * side + i]
  let hidden = 0
  for (const [di, dj] of SKYLINE) {
    let steepest = 0
    for (const reach of SKYLINE_REACH) {
      const x = Math.min(GRID, Math.max(0, Math.round(i + di * reach)))
      const y = Math.min(GRID, Math.max(0, Math.round(j + dj * reach)))
      steepest = Math.max(steepest, (HEIGHTS[y * side + x] - height) / (reach * CELL))
    }
    // The sine of the skyline's angle
    hidden += steepest / Math.sqrt(1 + steepest * steepest)
  }
  return 1 - Math.min(0.6, (hidden / SKYLINE.length) * 1.25)
}

function buildTerrain() {
  const side = GRID + 1
  const positions = new Float32Array(side * side * 3)
  // Red, green, and blue, then the share of the open sky that reaches the ground there
  // in two bytes each, which halves what the graphics card reads for every corner
  const colors = new Uint16Array(side * side * 4)
  const cover = buildLandCover()
  const color = new Color()
  const rgb: [number, number, number] = [0, 0, 0]
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const vertex = j * side + i
      const x = i * CELL - WORLD_SIZE / 2
      const z = j * CELL - WORLD_SIZE / 2
      positions[vertex * 3] = x
      positions[vertex * 3 + 1] = HEIGHTS[vertex]
      positions[vertex * 3 + 2] = z
      groundColor(x, z, rgb, cover[vertex * 4 + 1] / 255)
      color.setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace)
      colors[vertex * 4] = color.r * 65535
      colors[vertex * 4 + 1] = color.g * 65535
      colors[vertex * 4 + 2] = color.b * 65535
      colors[vertex * 4 + 3] = (HEIGHTS[vertex] > 0 ? openSky(i, j) : 1) * 65535
    }
  }
  // Two triangles per cell, split along the same diagonal that heightAt uses
  const indices = new Uint32Array(GRID * GRID * 6)
  let n = 0
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const a = j * side + i
      const b = a + 1
      const c = a + side
      indices[n++] = a
      indices[n++] = c
      indices[n++] = b
      indices[n++] = b
      indices[n++] = c
      indices[n++] = c + 1
    }
  }
  const whole = new BufferGeometry()
  whole.setAttribute('position', new BufferAttribute(positions, 3))
  whole.setAttribute('color', new BufferAttribute(colors, 4, true))
  whole.setAttribute('cover', new BufferAttribute(cover, 4, true))
  whole.setIndex(new BufferAttribute(indices, 1))
  whole.computeVertexNormals()
  // Normals take two bytes a part too. The fourth part only keeps them aligned.
  const normals = whole.getAttribute('normal')
  const packed = new Int16Array(side * side * 4)
  for (let i = 0; i < normals.count; i++) {
    packed[i * 4] = normals.getX(i) * 32767
    packed[i * 4 + 1] = normals.getY(i) * 32767
    packed[i * 4 + 2] = normals.getZ(i) * 32767
  }
  whole.setAttribute('normal', new BufferAttribute(packed, 4, true))

  // Cut the terrain into square regions that share one set of vertices.
  // The renderer then skips every region that is out of view.
  const cells = GRID / TERRAIN_REGIONS
  const regions: { near: BufferGeometry; far: BufferGeometry }[] = []
  const sharing = () => {
    const region = new BufferGeometry()
    for (const name of ['position', 'color', 'normal', 'cover']) {
      region.setAttribute(name, whole.getAttribute(name))
    }
    return region
  }
  for (let regionJ = 0; regionJ < TERRAIN_REGIONS; regionJ++) {
    for (let regionI = 0; regionI < TERRAIN_REGIONS; regionI++) {
      const region = sharing()
      const picked = new Uint32Array(cells * cells * 6)
      let low = Number.POSITIVE_INFINITY
      let high = Number.NEGATIVE_INFINITY
      let at = 0
      for (let j = regionJ * cells; j < (regionJ + 1) * cells; j++) {
        const first = (j * GRID + regionI * cells) * 6
        picked.set(indices.subarray(first, first + cells * 6), at)
        at += cells * 6
        for (let i = regionI * cells; i <= (regionI + 1) * cells; i++) {
          const height = HEIGHTS[j * side + i]
          low = Math.min(low, height)
          high = Math.max(high, height)
        }
      }
      region.setIndex(new BufferAttribute(picked, 1))
      const width = cells * CELL
      region.boundingSphere = new Sphere(
        new Vector3(
          (regionI + 0.5) * width - WORLD_SIZE / 2,
          (low + high) / 2,
          (regionJ + 0.5) * width - WORLD_SIZE / 2
        ),
        Math.hypot(width * 0.75, (high - low) / 2 + 60)
      )
      const far = sharing()
      far.setIndex(
        new BufferAttribute(coarseIndices(regionI * cells, regionJ * cells, cells, picked), 1)
      )
      far.boundingSphere = region.boundingSphere
      regions.push({ near: region, far })
    }
  }
  return regions
}

/**
 * Triangles for one terrain region at half detail, for drawing it far away. The outer ring
 * of cells keeps every vertex, so the region still meets its neighbours without a gap.
 * Inside it each triangle pair spans two cells, and the pairs along the ring fan out from
 * their middle vertex to meet the ring's extra vertices. `full` holds the region's
 * triangles at full detail, row by row.
 */
function coarseIndices(firstI: number, firstJ: number, cells: number, full: Uint32Array) {
  const side = GRID + 1
  const vertex = (i: number, j: number) => j * side + i
  const out: number[] = []
  const last = cells - 1
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      if (i !== 0 && j !== 0 && i !== last && j !== last) continue
      const cell = (j * cells + i) * 6
      for (let n = 0; n < 6; n++) out.push(full[cell + n])
    }
  }
  for (let j = 1; j < last; j += 2) {
    for (let i = 1; i < last; i += 2) {
      const west = firstI + i
      const north = firstJ + j
      const a = vertex(west, north)
      const b = vertex(west + 2, north)
      const c = vertex(west, north + 2)
      const d = vertex(west + 2, north + 2)
      // Which sides of this pair lie against the ring
      const sides = [i === 1, j === last - 2, i === last - 2, j === 1]
      if (!sides.includes(true)) {
        out.push(a, c, b, b, c, d)
        continue
      }
      // Around the pair: west, south, east, then north, with the midpoint of each ring side
      const around = [
        a,
        ...(sides[0] ? [vertex(west, north + 1)] : []),
        c,
        ...(sides[1] ? [vertex(west + 1, north + 2)] : []),
        d,
        ...(sides[2] ? [vertex(west + 2, north + 1)] : []),
        b,
        ...(sides[3] ? [vertex(west + 1, north)] : [])
      ]
      const middle = vertex(west + 1, north + 1)
      around.forEach((corner, n) => {
        out.push(middle, corner, around[(n + 1) % around.length])
      })
    }
  }
  return new Uint32Array(out)
}

/** A colour as a GLSL vector in the linear space the shaders work in. */
function glsl(hex: string) {
  const { r, g, b } = new Color(hex)
  return `vec3(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)})`
}

// The sea is opaque where the water is deeper than this, in metres
const SEA_OPAQUE_DEPTH = 6.5
// Seabed counts as hidden under water this deep, which allows for rounding in the stored depths
const SEABED_HIDDEN_DEPTH = 8

/** GLSL: the sea's depth in metres at a point on its surface, from one texel per grid corner. */
const SEA_DEPTH_GLSL = /* glsl */ `
  uniform sampler2D depthMap;
  float seaDepth(vec2 surface) {
    vec2 depthUv = (surface / ${WORLD_SIZE.toFixed(1)} + 0.5) * ${(GRID / (GRID + 1)).toFixed(8)} + ${(0.5 / (GRID + 1)).toFixed(8)};
    float stored = textureLod(depthMap, clamp(depthUv, 0.0, 1.0), 0.0).r;
    return stored * stored * ${MAX_DEPTH.toFixed(1)};
  }
`
// Most of the ground is seabed that deep water hides. A seabed pixel finds where its line of
// sight enters the sea, and stops at once when the water there is opaque, since the sea
// then paints over whatever it would have drawn. Far away one pixel can span a beach and
// the deep water before it, so every part of the pixel must lie under the surface.
const TERRAIN_SEABED = /* glsl */ `
  float seabedTop = vGround.y + fwidth(vGround.y);
  if (seabedTop < -1.0 && cameraPosition.y > 0.0) {
    vec3 seabedToCamera = cameraPosition - vGround;
    vec2 seaSurface = vGround.xz - seabedToCamera.xz * (vGround.y / seabedToCamera.y);
    if (seaDepth(seaSurface) > ${SEABED_HIDDEN_DEPTH.toFixed(1)}) {
      #ifdef USE_FOG
        gl_FragColor = vec4(fogColor, 1.0);
      #else
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      #endif
      return;
    }
  }
`
const TERRAIN_PARS = /* glsl */ `
  uniform sampler2D detailMap;
  uniform sampler2D cragMap;
  uniform float farGroundLight;
  uniform vec3 sunGlow;
  uniform vec3 sunDirection;
  ${SUNLIT_HAZE_GLSL}
  uniform sampler2D canopyMap;
  ${SEA_DEPTH_GLSL}
  varying vec3 vGround;
  // Forest canopy, farmland, steepness, and kept ground such as airport grass
  varying vec4 vCover;
  float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  #ifdef GROUND_DETAIL
    /**
     * A cliff face at a point in the world, its texture "size" metres across: which way it
     * is bumped, then its height in w. It is painted from the side, along each of the two
     * level axes, so it never stretches down a steep slope the way a map from above would.
     */
    vec4 cliff(vec3 place, float lod, vec2 facing, float size, out float stain) {
      vec4 alongZ = textureLod(cragMap, place.zy / size, lod - log2(size));
      vec4 alongX = textureLod(cragMap, place.xy / size + 0.37, lod - log2(size));
      vec4 face = alongZ * facing.x + alongX * facing.y;
      stain = face.a;
      vec2 slopeZ = (alongZ.rg * 2.0 - 1.0) * facing.x;
      vec2 slopeX = (alongX.rg * 2.0 - 1.0) * facing.y;
      return vec4(slopeX.x, slopeZ.y + slopeX.y, slopeZ.x, face.b);
    }
    /** What grows in a field: pasture, green crops, straw, bare soil, or stubble. */
    vec3 cropColor(float crop) {
      return crop < 0.27 ? ${glsl('#5d7339')}
        : crop < 0.45 ? ${glsl('#3f5d2b')}
        : crop < 0.6 ? ${glsl('#7d8a40')}
        : crop < 0.74 ? ${glsl('#a99a5c')}
        : crop < 0.88 ? ${glsl('#6f5741')}
        : ${glsl('#9a9468')};
    }
  #endif
`
const TERRAIN_COLOR = /* glsl */ `
  #include <color_fragment>
  vec2 ground = vGround.xz;
  float groundHeight = vGround.y;
  float groundDistance = distance(vGround, cameraPosition);
  // Noise at three scales. Each is turned or shifted against the others, so together they
  // never repeat in a way the eye can follow from high up.
  vec4 broadNoise = texture2D(detailMap, ground * 0.00053);
  vec4 mediumNoise = texture2D(detailMap, vec2(ground.x * 0.8 + ground.y * 0.6, ground.y * 0.8 - ground.x * 0.6) * 0.0037);
  vec4 smallNoise = texture2D(detailMap, ground * 0.0131 + 0.37);
  vec2 groundBump = (smallNoise.rg * 2.0 - 1.0) * 0.3;
  // A bump in all three directions, for cliffs
  vec3 rockBump = vec3(0.0);
  float groundWet = 0.0;
  {
    float wild = 1.0 - vCover.a;
    float steep = vCover.b * ${MAX_SLOPE.toFixed(1)};
    vec3 color = diffuseColor.rgb;
    #ifdef GROUND_DETAIL
      // Detail too fine to see from far away is skipped there. The texture lookups inside
      // the branches take their mip level from here, where every pixel computes it: that of a
      // 512-pixel texture 1 m across, to which each adds its own scale.
      vec3 placeDx = dFdx(vGround);
      vec3 placeDy = dFdy(vGround);
      float groundLod = 0.5 * log2(max(dot(placeDx, placeDx), dot(placeDy, placeDy)) + 1e-9) + 9.0;
      float near = 1.0 - smoothstep(400.0, 2200.0, groundDistance);
      vec4 fineNoise = vec4(0.5);
      float grain = 0.5;
      if (near > 0.0) {
        // The coarser noise stirs these small tiles about, so they never line up in a grid
        vec2 stirred = ground + (smallNoise.ba - 0.5) * 5.0;
        fineNoise = textureLod(detailMap, stirred * 0.17, groundLod - 2.2);
        grain = textureLod(detailMap, stirred.yx * 0.47, groundLod - 0.8).a;
      }
    #endif

    // Open ground: patches of greener and drier growth, and darker scrub on the dry ones
    float patches = smoothstep(0.3, 0.7, mediumNoise.a * 0.6 + broadNoise.b * 0.4);
    color *= mix(vec3(1.0), mix(vec3(0.8, 0.95, 0.74), vec3(1.14, 1.08, 0.86), patches), 0.4 + 0.45 * wild);
    color *= 0.76 + 0.48 * (broadNoise.a * 0.3 + mediumNoise.b * 0.35 + smallNoise.b * 0.35);
    float scrub = smoothstep(0.62, 0.8, smallNoise.a * 0.7 + mediumNoise.a * 0.3) * wild;
    color *= mix(vec3(1.0), vec3(0.62, 0.74, 0.58), scrub * 0.6);

    #ifdef GROUND_DETAIL
      // Farmland: blocks of one to three fields, each with its own crop, between hedges
      if (vCover.g > 0.004 && groundDistance < 17000.0) {
        vec2 turned = vec2(ground.x * 0.92 + ground.y * 0.39, ground.y * 0.92 - ground.x * 0.39);
        vec2 fieldSize = vec2(320.0, 230.0);
        vec2 block = (turned + (broadNoise.ba - 0.5) * 150.0) / fieldSize;
        // Every other row of blocks sits half a block along, so no lane runs on for ever
        block.x += mod(floor(block.y), 2.0) * 0.5;
        vec2 blockId = floor(block);
        vec2 inBlock = fract(block);
        float strips = 1.0 + floor(hash21(blockId) * 2.99);
        float upright = step(0.5, hash21(blockId + 17.0));
        float across = mix(inBlock.x, inBlock.y, upright) * strips;
        float stripId = floor(across);
        float stripWidth = mix(fieldSize.x, fieldSize.y, upright) / strips;
        float crop = hash21(blockId * 3.1 + stripId * 5.7 + 2.0);
        vec3 field = cropColor(crop) * (0.84 + 0.3 * hash21(blockId + stripId + 9.0));
        field *= 0.86 + 0.28 * smallNoise.a;
        // Rows of the crop or the plough, seen from close by
        field *= 1.0 + sin(across * stripWidth * 1.4) * 0.09 * near * step(0.27, crop);
        vec2 toEdge = min(inBlock, 1.0 - inBlock) * fieldSize;
        float edge = min(min(toEdge.x, toEdge.y), min(fract(across), 1.0 - fract(across)) * stripWidth);
        float hedge = 1.0 - smoothstep(2.0, 4.5 + groundDistance * 0.0022, edge);
        field = mix(field, ${glsl('#33452a')}, hedge * 0.85);
        // Far away the fields blur into the colour of farmland
        field = mix(field, ${glsl('#757845')}, smoothstep(9000.0, 17000.0, groundDistance));
        color = mix(color, field, step(hash21(blockId + 5.0) * 0.5 + 0.1, vCover.g));
      }
    #endif

    // Beaches: dry sand above a dark band the waves keep wet
    float shore = groundHeight + (mediumNoise.a - 0.5) * 2.2 + (smallNoise.b - 0.5) * 1.2;
    float sand = (1.0 - smoothstep(2.3, 4.2, shore)) * smoothstep(-1.5, 0.0, groundHeight) * wild;
    vec3 sandColor = ${glsl('#d2c49f')} * (0.9 + 0.2 * smallNoise.a);
    groundWet = (1.0 - smoothstep(0.3, 1.3, groundHeight + (smallNoise.b - 0.5) * 0.5)) * sand;
    sandColor *= mix(vec3(1.0), vec3(0.6, 0.57, 0.52), groundWet);
    #ifdef GROUND_DETAIL
      // Wind ripples, seen only from a few wing spans up
      float ripple = sin(ground.x * 0.9 + ground.y * 0.35 + smallNoise.b * 6.0) * 0.5 + 0.5;
      float close = 1.0 - smoothstep(60.0, 260.0, groundDistance);
      sandColor *= mix(1.0, 0.9 + 0.18 * ripple * (0.7 + 0.6 * grain), close);
    #endif
    color = mix(color, sandColor, sand);

    // Woods: a closed canopy of crowns, ragged at the edges, with conifers higher up
    float woods = vCover.r + ((mediumNoise.a - 0.5) * 0.55 + (broadNoise.a - 0.5) * 0.25) * smoothstep(0.0, 0.12, vCover.r);
    vec3 leaf = mix(${glsl('#3a5530')}, ${glsl('#2b4732')}, smoothstep(40.0, 200.0, groundHeight));
    leaf *= mix(vec3(0.8, 0.92, 0.82), vec3(1.25, 1.12, 0.8), broadNoise.b * 0.6 + mediumNoise.b * 0.4);
    #ifdef GROUND_DETAIL
      // Crowns about 11 m across, each with a shade of its own. A second look at the same
      // canopy, turned and stretched, thins the first so that no pattern repeats.
      vec4 crowns = vec4(0.5, 0.5, 0.66, 0.5);
      float glades = 0.5;
      if (vCover.r > 0.004 && groundDistance < 12000.0) {
        crowns = textureLod(canopyMap, ground * 0.0045, groundLod - 7.8);
        mat2 turn = mat2(0.79, 0.61, -0.61, 0.79);
        glades = textureLod(canopyMap, turn * ground * 0.0017, groundLod - 9.2).a;
      }
      float canopy = smoothstep(0.36, 0.56, woods + (crowns.b - 0.6) * 0.3) * (1.0 - sand);
      // Close by, real trees stand here, so the ground turns to the shade beneath them
      float beneath = 1.0 - smoothstep(200.0, 1500.0, groundDistance);
      crowns = mix(crowns, vec4(0.5, 0.5, 0.42 + 0.3 * smallNoise.b, 0.4), beneath * 0.9);
      leaf *= mix(0.3, 1.5, smoothstep(0.1, 0.95, crowns.b)) * (0.78 + 0.44 * mix(crowns.a, glades, 0.4));
      leaf = mix(leaf, leaf * vec3(1.35, 1.12, 0.7), smoothstep(0.7, 1.0, crowns.a) * 0.7);
      leaf *= 0.86 + 0.28 * fineNoise.b * near;
      groundBump = mix(groundBump, (crowns.rg * 2.0 - 1.0) * 1.1, canopy);
    #else
      float canopy = smoothstep(0.36, 0.56, woods + (smallNoise.b - 0.5) * 0.16) * (1.0 - sand);
      leaf *= 0.8 + 0.4 * smallNoise.b;
    #endif
    color = mix(color, leaf, canopy);

    // Bare rock shows wherever the slope is too steep to hold soil
    float crag = steep + (mediumNoise.b - 0.5) * 0.22 + (smallNoise.a - 0.5) * 0.14;
    float rock = 0.0;
    vec3 stone = mix(${glsl('#837d74')}, ${glsl('#696c70')}, mediumNoise.a);
    #ifdef GROUND_DETAIL
      if (crag > 0.2 && groundHeight > 1.0) {
        vec3 out3 = inverseTransformDirection(normalize(vNormal), viewMatrix);
        // A face turned from the sun must not catch it on the sides of its bumps
        float sunward = 0.12 + 0.88 * smoothstep(0.0, 0.35, dot(out3, sunDirection));
        vec2 facing = pow(abs(out3.xz) + 0.001, vec2(3.0));
        facing /= facing.x + facing.y;
        // Buttresses and gullies hundreds of metres tall, then the broken face up close
        float stain;
        float grime = 0.5;
        vec4 buttress = cliff(vGround, groundLod, facing, 760.0, stain);
        // Too fine to see from a long way off
        vec4 face = vec4(0.0, 0.0, 0.0, 0.42);
        if (groundDistance < 7000.0) face = cliff(vGround, groundLod, facing, 118.0, grime);
        // Soil and grass cling on in the gullies while the ridges between them are bare
        rock = smoothstep(0.34, 0.62, crag + (buttress.w - 0.45) * 0.5 + (face.w - 0.45) * 0.22) * smoothstep(1.0, 4.0, groundHeight);
        // Beds of paler and darker stone, tilted and bent so they never read as contours
        float bed = groundHeight + (ground.x + ground.y) * 0.06 + (mediumNoise.b - 0.5) * 70.0;
        float strata = texture2D(detailMap, vec2(bed * 0.0061, 0.37)).b;
        stone *= mix(vec3(0.78, 0.77, 0.78), vec3(1.18, 1.15, 1.09), smoothstep(0.25, 0.75, strata));
        // Right beside a cliff the fine cracks would show as scratches, so they soften
        float beside = 1.0 - smoothstep(300.0, 1600.0, groundDistance);
        stone *= 0.5 + 0.55 * smoothstep(0.1, 0.75, buttress.w) + mix(0.38, 0.2, beside) * face.w + 0.08 * beside;
        stone = mix(stone, stone * vec3(1.06, 0.98, 0.86), stain * 0.6);
        stone *= 0.88 + 0.24 * fineNoise.b;
        // What grows in the gullies is dark with shade and seeping water, not pale open ground
        color *= mix(vec3(1.0), vec3(0.5, 0.56, 0.44), smoothstep(0.24, 0.55, crag));
        rockBump = (buttress.xyz * 1.05 + face.xyz * mix(0.5, 0.24, beside)) * rock * sunward;
        groundBump *= 1.0 - rock * 0.8;
      }
    #else
      rock = smoothstep(0.3, 0.78, crag) * smoothstep(1.0, 4.0, groundHeight);
      stone *= 0.74 + 0.5 * smallNoise.b;
    #endif
    color = mix(color, stone, rock * 0.95);

    // Snow settles on the gentler slopes of the peaks, and drifts off the steep ones
    float snowLine = groundHeight + (mediumNoise.a - 0.5) * 150.0 + (broadNoise.a - 0.5) * 110.0;
    float snow = smoothstep(850.0, 980.0, snowLine) * (1.0 - smoothstep(0.55, 1.0, crag));
    color = mix(color, vec3(0.9, 0.94, 1.0) * (0.88 + 0.14 * smallNoise.b), snow * 0.92);

    #ifdef GROUND_DETAIL
      // Grass seen from close by: clumps and blades
      float grass = (1.0 - sand) * (1.0 - rock) * (1.0 - snow) * (1.0 - canopy);
      // Tufts catch the light at their tips, over darker thatch. The noise repeats every 6 m,
      // so they fade into the broader patches before the eye can pick out a grid.
      float tuft = fineNoise.b * 0.5 + grain * 0.5;
      float tufts = grass * (1.0 - smoothstep(20.0, 170.0, groundDistance));
      color *= mix(1.0, 0.8 + 0.4 * smoothstep(0.15, 0.85, tuft), tufts);
      color *= mix(1.0, 0.8 + 0.4 * smallNoise.a, grass * near);
      // Airport grass is mown in stripes, seen while the mower's rows are wider than a pixel
      float row = sin(dot(ground, vec2(0.94, 0.34)) * 0.35);
      color *= 1.0 + 0.05 * smoothstep(-0.25, 0.25, row) * vCover.a * grass * (1.0 - smoothstep(700.0, 2600.0, groundDistance));
      groundBump += (fineNoise.rg * 2.0 - 1.0) * 0.18 * near;
    #endif
    // Growing things are never as pure a green as the paint: a little grey, a little sun
    float growth = (1.0 - rock) * (1.0 - snow) * (1.0 - sand);
    color = mix(color, mix(vec3(dot(color, vec3(0.3, 0.59, 0.11))), color, 0.8) * vec3(1.16, 1.06, 1.0), growth);
    // Hollows see less of the sky, so they sit in soft shade
    diffuseColor.rgb = color * vColor.a;
  }
`
const TERRAIN_BUMPS = /* glsl */ `
  #include <normal_fragment_maps>
  normal = normalize(normal + mat3(viewMatrix) * (vec3(groundBump.x, 0.0, groundBump.y) + rockBump));
`
// Floodlights on an apron light what stands there, and the ground near it, not the hills
const TERRAIN_LIGHT = /* glsl */ `
  #include <lights_fragment_end>
  reflectedLight.indirectDiffuse *= mix(1.0, farGroundLight, smoothstep(120.0, 700.0, groundDistance));
`
const TERRAIN_HAZE = /* glsl */ `
  #ifdef USE_FOG
    vec3 landHaze = sunlitHaze(fogColor, normalize(vGround - cameraPosition));
    ${hazeBlend('gl_FragColor.rgb', 'vFogDepth', 'landHaze')}
  #endif
`
const TERRAIN_ROUGHNESS = /* glsl */ `
  #include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.3, groundWet);
`

/**
 * Standard lit material that paints the land per pixel: meadow, fields, beaches, forest
 * canopy, rock on steep slopes, and snow, from the land cover stored at each grid corner.
 */
function terrainMaterial() {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 })
  material.onBeforeCompile = shader => {
    shader.uniforms.detailMap = { value: detailTexture }
    shader.uniforms.farGroundLight = farGroundLight
    shader.uniforms.sunGlow = { value: sunGlow }
    shader.uniforms.sunDirection = { value: SUN_DIRECTION }
    shader.uniforms.cragMap = { value: cragTexture }
    shader.uniforms.canopyMap = { value: canopyTexture }
    shader.uniforms.depthMap = { value: depthTexture }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 cover;\nvarying vec3 vGround;\nvarying vec4 vCover;'
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvGround = position;\nvCover = cover;'
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TERRAIN_PARS}`)
      // After the depth is written, which the logarithmic depth buffer does in the shader
      .replace(
        '#include <logdepthbuf_fragment>',
        `#include <logdepthbuf_fragment>\n${TERRAIN_SEABED}`
      )
      .replace('#include <color_fragment>', TERRAIN_COLOR)
      .replace('#include <roughnessmap_fragment>', TERRAIN_ROUGHNESS)
      .replace('#include <lights_fragment_end>', TERRAIN_LIGHT)
      .replace('#include <fog_fragment>', TERRAIN_HAZE)
      .replace('#include <normal_fragment_maps>', TERRAIN_BUMPS)
  }
  return shadeByClouds(material)
}

export function Terrain() {
  const material = useMemo(terrainMaterial, [])
  const regions = useMemo(
    () =>
      buildTerrain().map(({ near, far }) => {
        const meshes = { near: new Mesh(near, material), far: new Mesh(far, material) }
        meshes.near.receiveShadow = true
        // The ground is the costliest surface to shade and lies under nearly everything, so
        // it is drawn after the other solid things. The graphics card then skips the ground
        // beneath pavement, buildings, trees, and the aircraft instead of shading it first.
        meshes.near.renderOrder = GROUND_ORDER
        meshes.far.renderOrder = GROUND_ORDER
        still(meshes.near)
        still(meshes.far)
        return meshes
      }),
    [material]
  )
  // Each region is drawn at full detail close by and at half detail beyond
  useFrame(({ camera }) => {
    const reach = WORLD_SIZE / TERRAIN_REGIONS / 2
    for (const { near, far } of regions) {
      const centre = near.geometry.boundingSphere?.center
      if (!centre) continue
      const distance = Math.hypot(
        Math.max(Math.abs(camera.position.x - centre.x) - reach, 0),
        Math.max(Math.abs(camera.position.z - centre.z) - reach, 0),
        // From high up even the ground right below is far away
        camera.position.y * TERRAIN_HEIGHT_SHARE
      )
      near.visible = distance < TERRAIN_DETAIL_RANGE
      far.visible = !near.visible
    }
  })
  const detailed = useGame(state => state.graphics.ground)
  useEffect(() => {
    material.defines = detailed ? { GROUND_DETAIL: '' } : {}
    material.needsUpdate = true
  }, [material, detailed])
  // Rain soaks the ground: darker, with a little sheen
  useFrame(() => {
    const wet = Math.min(1, game.outside.now.rain)
    material.color.setScalar(1 - 0.28 * wet)
    material.roughness = 0.96 - 0.26 * wet
  })
  return (
    <Still>
      {regions.map(({ near, far }) => (
        <Fragment key={near.uuid}>
          <primitive object={near} />
          <primitive object={far} />
        </Fragment>
      ))}
    </Still>
  )
}

const SEA_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
    ${LOG_DEPTH_VERTEX}
  }
`
const SEA_FRAGMENT = /* glsl */ `
  uniform float time;
  uniform sampler2D detailMap;
  uniform sampler2D depthMap;
  uniform vec3 sunDirection;
  uniform vec3 sunColor;
  uniform vec3 horizonColor;
  uniform vec3 zenithColor;
  uniform float fogDensity;
  uniform float lightLevel;
  uniform float night;
  uniform float worldSize;
  uniform float grid;
  uniform float maxDepth;
  uniform float clearSky;
  varying vec3 vWorld;
  ${CLOUD_SHADE_GLSL}
  ${SKY_GLSL}
  ${HAZE_GLSL}
  uniform vec3 sunGlow;
  ${SUNLIT_HAZE_GLSL}
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    vec3 toCamera = cameraPosition - vWorld;
    float distance = length(toCamera);
    vec3 view = toCamera / distance;
    vec2 p = vWorld.xz;

    // Ripples at three sizes, each layer turned against the others so that together they
    // never repeat in a way the eye can follow. Far off they blend into a rougher sheen.
    vec2 turned = vec2(p.x * 0.83 + p.y * 0.56, p.y * 0.83 - p.x * 0.56);
    vec2 skewed = vec2(p.x * 0.38 - p.y * 0.92, p.y * 0.38 + p.x * 0.92);
    vec4 swell = texture2D(detailMap, turned * 0.0017 + time * vec2(0.004, 0.0025));
    // A slow bend, blurred smooth, carries the smaller ripples off their straight grid, and two
    // sizes of chop turned against each other hide what is left of it
    vec2 bend = (textureLod(detailMap, skewed * 0.0011, 4.0).ba - 0.5) * 110.0;
    vec4 chop = texture2D(detailMap, (p + bend) * 0.0093 - time * vec2(0.012, 0.007));
    vec4 cross = texture2D(detailMap, (skewed - bend.yx) * 0.0217 + time * vec2(0.011, -0.016));
    chop = mix(chop, cross, 0.5);
    vec4 fine = texture2D(detailMap, (skewed + bend) * 0.053 + time * vec2(-0.03, 0.045));
    // Slow patches kilometres across, where the water runs rougher or a different blue
    vec4 patches = texture2D(detailMap, skewed * 0.00011 + time * 0.0002);
    float far = smoothstep(1500.0, 9000.0, distance);
    // The smallest ripples repeat every 19 m, which shows as a grid from further off
    float small = 1.0 - smoothstep(150.0, 700.0, distance);
    float wind = 0.55 + 0.9 * smoothstep(0.25, 0.75, patches.b);
    vec2 ripple = (swell.rg * 2.0 - 1.0) * 0.5 * (1.0 - 0.75 * far) + (chop.rg * 2.0 - 1.0) * 0.7 * (1.0 - 0.6 * far) + (fine.rg * 2.0 - 1.0) * 0.34 * small;
    ripple *= wind;
    vec3 normal = normalize(vec3(ripple.x * 0.2, 1.0, ripple.y * 0.2));
    float shade = cloudShade(vWorld);

    // One depth texel per terrain grid corner
    vec2 depthUv = (p / worldSize + 0.5) * (grid / (grid + 1.0)) + 0.5 / (grid + 1.0);
    float stored = texture2D(depthMap, clamp(depthUv, 0.0, 1.0)).r;
    float depth = stored * stored * maxDepth;

    // Pale turquoise over the sand, then teal, then deep blue that varies from patch to patch
    vec3 deep = mix(vec3(0.004, 0.038, 0.105), vec3(0.008, 0.075, 0.145), patches.a) * (0.8 + 0.4 * patches.b);
    vec3 body = mix(vec3(0.085, 0.42, 0.37), vec3(0.018, 0.22, 0.3), 1.0 - exp(-depth / 3.0));
    body = mix(body, deep, 1.0 - exp(-depth / 13.0)) * lightLevel;
    // Light shining through the crests, brightest where they stand up toward you
    body += vec3(0.0, 0.03, 0.032) * lightLevel * smoothstep(0.45, 0.9, swell.b * 0.5 + chop.b * 0.5) * (1.0 - far);
    body *= 0.45 + 0.55 * shade;
    float fresnel = 0.02 + 0.98 * pow(clamp(1.0 - dot(normal, view), 0.0, 1.0), 5.0);
    vec3 reflected = reflect(-view, normal);
    reflected.y = abs(reflected.y);
    vec3 color = mix(body, skyColor(reflected), fresnel);
    // Sun glitter: separate glints off the ripples, in a path toward the sun or the moon
    float glint = max(dot(reflected, sunDirection), 0.0);
    float facet = smoothstep(0.3, 0.75, mix(chop.b, fine.b, small));
    // Far off the glints run together into a broad, shimmering sheen
    float sparkle = pow(glint, mix(520.0, 130.0, far)) * mix(0.6 + 2.6 * facet, 0.9 + 0.5 * facet, far);
    color += sunColor * shade * clearSky * (sparkle + pow(glint, 28.0) * 0.12 * (0.4 + facet)) * mix(1.0, 0.4, night);

    // Whitecaps fleck the rougher patches of open water, close enough to tell apart
    float caps = smoothstep(0.66, 0.76, chop.b * 0.5 + swell.a * 0.3 + mix(0.5, fine.a, small) * 0.2) * smoothstep(0.5, 0.78, patches.b);
    caps *= smoothstep(0.42, 0.68, swell.b) * smoothstep(3.0, 12.0, depth) * (1.0 - smoothstep(1200.0, 4000.0, distance));
    color = mix(color, vec3(0.86, 0.9, 0.92) * lightLevel, caps * 0.2);

    // Surf: a band of foam that surges in and out along the shore
    float surge = sin(time * 0.9 + depth * 2.5 + ripple.x * 3.0) * 0.5 + 0.5;
    float lace = chop.a * 0.55 + fine.a * 0.45;
    float shore = 1.0 - smoothstep(0.0, 2.2, depth);
    float foam = smoothstep(0.55, 0.9, shore * (0.6 + 0.4 * surge) + lace * 0.45 - 0.2);
    color = mix(color, vec3(0.9, 0.93, 0.94) * lightLevel, foam * 0.9);

    // Shallow water is clear enough to show the sand below
    float alpha = max(max(mix(0.25, 1.0, smoothstep(0.0, ${SEA_OPAQUE_DEPTH.toFixed(1)}, depth)), foam), fresnel);
    vec3 seaHaze = sunlitHaze(horizonColor, -view);
    ${hazeBlend('color', 'distance', 'seaHaze')}
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/** Sea with moving ripples, sky reflection, sun glitter, whitecaps, clear shallows, and surf. */
export function Sea() {
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          time: { value: 0 },
          detailMap: { value: detailTexture },
          depthMap: { value: depthTexture },
          sunDirection: { value: SUN_DIRECTION },
          sunColor: { value: sunColor },
          sunGlow: { value: sunGlow },
          horizonColor: { value: horizon },
          zenithColor: { value: zenith },
          fogDensity: fogUniform,
          lightLevel,
          night: nightUniform,
          worldSize: { value: WORLD_SIZE },
          grid: { value: GRID },
          maxDepth: { value: MAX_DEPTH },
          clearSky: clearSkyUniform,
          ...cloudShadeUniforms
        },
        vertexShader: SEA_VERTEX,
        fragmentShader: SEA_FRAGMENT,
        transparent: true
      }),
    []
  )
  useFrame(({ clock }) => {
    material.uniforms.time.value = clock.elapsedTime
  })
  return (
    // First of the see-through things after the sky. Gates, flames, and rings that leave no
    // depth behind draw after it, or the sea would paint over every part with water behind it.
    <mesh rotation-x={-Math.PI / 2} material={material} renderOrder={-0.5}>
      <planeGeometry args={[400_000, 400_000]} />
    </mesh>
  )
}

/** Paints every vertex of a geometry one colour, darkening it toward the bottom. */
function tinted(geometry: BufferGeometry, color: Color, shadeFrom = 1) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const position = flat.getAttribute('position')
  flat.computeBoundingBox()
  const low = flat.boundingBox?.min.y ?? 0
  const high = flat.boundingBox?.max.y ?? 1
  const colors = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    const shade = shadeFrom + (1 - shadeFrom) * ((position.getY(i) - low) / (high - low))
    colors[i * 3] = color.r * shade
    colors[i * 3 + 1] = color.g * shade
    colors[i * 3 + 2] = color.b * shade
  }
  flat.setAttribute('color', new BufferAttribute(colors, 3))
  return flat
}

const BARK = new Color('#4a3a2a')
const LEAF = new Color('#ffffff')

/** Conifer one unit tall: a trunk and five ragged tiers of drooping branches. */
function pineGeometry() {
  const random = seededRandom(12)
  const tiers = [
    { radius: 0.25, base: 0.12, tall: 0.3 },
    { radius: 0.225, base: 0.26, tall: 0.29 },
    { radius: 0.185, base: 0.41, tall: 0.27 },
    { radius: 0.135, base: 0.56, tall: 0.25 },
    { radius: 0.085, base: 0.72, tall: 0.28 }
  ]
  return mergeGeometries([
    tinted(new CylinderGeometry(0.02, 0.035, 0.3, 5, 1, true).translate(0, 0.15, 0), BARK),
    ...tiers.map(({ radius, base, tall }, tier) => {
      const cone = new ConeGeometry(radius, tall, 9, 1, true)
      const position = cone.getAttribute('position')
      // Boughs reach out and droop unevenly round the rim; the first and last points are one
      const boughs = Array.from({ length: 9 }, () => [0.72 + random() * 0.5, random() * 0.07])
      for (let k = 0; k < position.count; k++) {
        if (position.getY(k) > 0) continue
        const [reach, droop] = boughs[(k % 10) % 9]
        position.setXYZ(
          k,
          position.getX(k) * reach,
          position.getY(k) - droop,
          position.getZ(k) * reach
        )
      }
      cone.rotateY(tier * 0.7).translate(0, base + tall / 2, 0)
      // Branches scatter light, so each tier is lit as a soft mass and not as flat facets
      const normal = cone.getAttribute('normal')
      const outward = new Vector3()
      for (let k = 0; k < position.count; k++) {
        outward.set(position.getX(k), 0.12, position.getZ(k)).normalize()
        normal.setXYZ(k, outward.x, outward.y, outward.z)
      }
      return tinted(cone, LEAF, 0.34 + tier * 0.09)
    })
  ])
}

/** Distant conifer: one shaded cone that keeps the outline of the full tree. */
function farPineGeometry() {
  return tinted(new ConeGeometry(0.25, 0.86, 5, 1, true).translate(0, 0.57, 0), LEAF, 0.5)
}

/** A lumpy ball of leaves around `centre`, shaded as part of one crown centred on `heart`. */
function leafLump(
  radius: number,
  centre: Vector3,
  heart: Vector3,
  random: () => number,
  detail = 0
) {
  const lump = new IcosahedronGeometry(radius, detail)
  const position = lump.getAttribute('position')
  // Icosahedron faces do not share vertices, so jitter by position to keep the surface closed
  const jitter = new Map<string, number>()
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i).toFixed(3)},${position.getY(i).toFixed(3)},${position.getZ(i).toFixed(3)}`
    let scale = jitter.get(key)
    if (scale === undefined) {
      scale = 0.78 + random() * 0.44
      jitter.set(key, scale)
    }
    // Crowns are a little flatter than they are wide
    position.setXYZ(
      i,
      position.getX(i) * scale + centre.x,
      position.getY(i) * scale * 0.86 + centre.y,
      position.getZ(i) * scale + centre.z
    )
  }
  // Normals that point out from the heart of the crown shade the lumps as one rounded mass
  const normal = lump.getAttribute('normal')
  const outward = new Vector3()
  for (let i = 0; i < position.count; i++) {
    outward.fromBufferAttribute(position, i).sub(heart).normalize()
    normal.setXYZ(i, outward.x, outward.y, outward.z)
  }
  return lump
}

/** Broadleaf tree one unit tall: a trunk and a full crown of four lumps, darker beneath. */
function broadleafGeometry() {
  const random = seededRandom(5)
  const heart = new Vector3(0, 0.56, 0)
  const crown = mergeGeometries([
    leafLump(0.29, new Vector3(0.02, 0.7, 0), heart, random, 1),
    leafLump(0.2, new Vector3(0.2, 0.54, 0.08), heart, random),
    leafLump(0.2, new Vector3(-0.17, 0.52, -0.12), heart, random),
    leafLump(0.18, new Vector3(-0.06, 0.48, 0.2), heart, random)
  ])
  return mergeGeometries([
    tinted(new CylinderGeometry(0.035, 0.055, 0.42, 5, 1, true).translate(0, 0.21, 0), BARK),
    tinted(crown, LEAF, 0.4)
  ])
}

/** Distant broadleaf tree: one faceted crown that keeps the outline of the full tree. */
function farBroadleafGeometry() {
  const crown = new OctahedronGeometry(0.36, 0).scale(1, 0.86, 1).translate(0, 0.64, 0)
  const position = crown.getAttribute('position')
  const normal = crown.getAttribute('normal')
  const outward = new Vector3()
  for (let i = 0; i < position.count; i++) {
    outward
      .fromBufferAttribute(position, i)
      .setY(position.getY(i) - 0.56)
      .normalize()
    normal.setXYZ(i, outward.x, outward.y, outward.z)
  }
  return tinted(crown, LEAF, 0.45)
}

/**
 * Material for trees and bushes. Clumps of leaves are painted over the plain shapes from the
 * ground's own noise, so a crown reads as foliage, for one texture lookup.
 */
function leafMaterial() {
  const material = new MeshLambertMaterial({ vertexColors: true })
  material.onBeforeCompile = shader => {
    shader.uniforms.detailMap = { value: detailTexture }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeaf;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // Wraps loosely round the crown, and starts somewhere else on every tree
        vLeaf = vec2(position.x + position.z * 0.73, position.y * 1.2 - position.z * 0.4) * 1.7;
        vLeaf += fract(instanceMatrix[3].xz * 0.137);`
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D detailMap;\nvarying vec2 vLeaf;'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float leaves = texture2D(detailMap, vLeaf).b;
        diffuseColor.rgb *= 0.35 + 1.35 * smoothstep(0.2, 0.85, leaves);`
      )
  }
  material.customProgramCacheKey = () => 'leaves'
  return shadeByClouds(material, true)
}

/** One forest region's trees of a kind: the full shape for close by and a plain one beyond. */
type Forest = { near: InstancedMesh; far: InstancedMesh }

/**
 * Builds the forests as groups of trees per region and kind, so distant regions can be
 * skipped. Each group has two meshes over the same placements: detailed and plain.
 */
function buildTrees(): Forest[] {
  const random = seededRandom(8)
  const material = leafMaterial()
  // Too far off to tell its leaves, a tree needs none painted on
  const plain = shadeByClouds(new MeshLambertMaterial({ vertexColors: true }), true)
  const shapes = {
    pine: { near: pineGeometry(), far: farPineGeometry() },
    broadleaf: { near: broadleafGeometry(), far: farBroadleafGeometry() }
  }
  const groups = new Map<string, typeof TREES>()
  for (const tree of TREES) {
    const regionX = Math.floor(((tree.x + WORLD_SIZE / 2) / WORLD_SIZE) * FOREST_REGIONS)
    const regionZ = Math.floor(((tree.z + WORLD_SIZE / 2) / WORLD_SIZE) * FOREST_REGIONS)
    const key = `${tree.broadleaf ? 'broadleaf' : 'pine'} ${regionX} ${regionZ}`
    const group = groups.get(key)
    if (group) group.push(tree)
    else groups.set(key, [tree])
  }
  const matrix = new Matrix4()
  const position = new Vector3()
  const scale = new Vector3()
  const turn = new Quaternion()
  const up = new Vector3(0, 1, 0)
  const color = new Color()
  return [...groups.values()].map(trees => {
    const broadleaf = trees[0].broadleaf
    const shape = broadleaf ? shapes.broadleaf : shapes.pine
    const near = new InstancedMesh(shape.near, material, trees.length)
    trees.forEach((tree, i) => {
      turn.setFromAxisAngle(up, random() * Math.PI * 2)
      position.set(tree.x, tree.y, tree.z)
      near.setMatrixAt(
        i,
        matrix.compose(position, turn, scale.set(tree.wide, tree.tall, tree.wide))
      )
      // Species differ: olive and yellow-green broadleaves, blue-green and near-black conifers
      const species = random()
      if (broadleaf) {
        color.setHSL(
          0.21 + species * 0.09 + random() * 0.02,
          0.3 + random() * 0.14,
          0.21 + species * 0.05 + random() * 0.08,
          SRGBColorSpace
        )
      } else {
        color.setHSL(
          0.25 + species * 0.12 + random() * 0.02,
          0.2 + random() * 0.14,
          0.2 + random() * 0.09,
          SRGBColorSpace
        )
      }
      near.setColorAt(i, color)
    })
    near.computeBoundingSphere()
    // The plain mesh draws the same trees from the same placements and tints
    const far = new InstancedMesh(shape.far, plain, trees.length)
    far.instanceMatrix = near.instanceMatrix
    far.instanceColor = near.instanceColor
    far.boundingSphere = near.boundingSphere
    still(near)
    still(far)
    return { near, far }
  })
}

// Undergrowth stands this many metres either side of each tree, and shows this close
const SHRUB_SPREAD = 9
const SHRUB_RANGE = { dense: 4000, normal: 1300 }

/**
 * Low bushes and young trees around every forest tree, except on the Fewer setting. They only
 * fill out the woods near the camera, so they are too small and low to collide with.
 */
function buildUndergrowth() {
  const random = seededRandom(13)
  const material = leafMaterial()
  // One lump of leaves, sitting on the ground
  const centre = new Vector3(0, 0.5, 0)
  const shape = tinted(leafLump(0.5, centre, centre, seededRandom(6)), LEAF, 0.45)
  const groups = new Map<string, { x: number; y: number; z: number; size: number }[]>()
  for (const tree of TREES) {
    for (let n = 0; n < 2; n++) {
      const x = tree.x + (random() - 0.5) * SHRUB_SPREAD * 2
      const z = tree.z + (random() - 0.5) * SHRUB_SPREAD * 2
      const y = heightAt(x, z)
      if (y < 3) continue
      const regionX = Math.floor(((x + WORLD_SIZE / 2) / WORLD_SIZE) * FOREST_REGIONS)
      const regionZ = Math.floor(((z + WORLD_SIZE / 2) / WORLD_SIZE) * FOREST_REGIONS)
      const key = `${regionX} ${regionZ}`
      const shrub = { x, y: y - 0.2, z, size: 2 + random() * 3 }
      const group = groups.get(key)
      if (group) group.push(shrub)
      else groups.set(key, [shrub])
    }
  }
  const matrix = new Matrix4()
  const position = new Vector3()
  const scale = new Vector3()
  const turn = new Quaternion()
  const up = new Vector3(0, 1, 0)
  const color = new Color()
  return [...groups.values()].map(shrubs => {
    const mesh = new InstancedMesh(shape, material, shrubs.length)
    shrubs.forEach((shrub, i) => {
      turn.setFromAxisAngle(up, random() * Math.PI * 2)
      position.set(shrub.x, shrub.y, shrub.z)
      const wide = shrub.size * (1.1 + random() * 0.5)
      mesh.setMatrixAt(i, matrix.compose(position, turn, scale.set(wide, shrub.size, wide)))
      color.setHSL(
        0.21 + random() * 0.1,
        0.32 + random() * 0.16,
        0.27 + random() * 0.09,
        SRGBColorSpace
      )
      mesh.setColorAt(i, color)
    })
    mesh.computeBoundingSphere()
    return still(mesh)
  })
}

// Metres the camera travels between looks at which patches of forest are near
const CAMERA_STEP = 15

/**
 * A check for whether the camera has travelled a step since the last time it said so. It
 * starts afresh when `range`, the distance being checked against, changes.
 */
function useCameraSteps(range: number) {
  const last = useRef(new Vector3(Number.POSITIVE_INFINITY, 0, 0))
  const checked = useRef(range)
  return (position: Vector3) => {
    const near = last.current.distanceToSquared(position) < CAMERA_STEP ** 2
    if (near && checked.current === range) return false
    checked.current = range
    last.current.copy(position)
    return true
  }
}

/** Undergrowth out to `range` metres from the camera, built the first time it is turned on. */
function Undergrowth({ range }: { range: number }) {
  const bushes = useMemo(buildUndergrowth, [])
  // Turning it off frees the bushes' shape, colours, and placements
  useEffect(
    () => () => {
      for (const shrubs of bushes) shrubs.dispose()
      disposeAll(bushes)
    },
    [bushes]
  )
  const moved = useCameraSteps(range)
  useFrame(({ camera }) => {
    if (!moved(camera.position)) return
    for (const shrubs of bushes) {
      const region = shrubs.boundingSphere
      if (!region) continue
      shrubs.visible = region.center.distanceTo(camera.position) < region.radius + range
    }
  })
  return (
    <Still>
      {bushes.map(shrubs => (
        <primitive key={shrubs.uuid} object={shrubs} />
      ))}
    </Still>
  )
}

export function Trees() {
  const forests = useMemo(buildTrees, [])
  const dense = useGame(state => state.graphics.trees === 'more')
  const fewer = useGame(state => state.graphics.trees === 'fewer')
  // Fewer trees draws every third one
  useEffect(() => {
    for (const { near, far } of forests) {
      near.userData.total ??= near.count
      near.count = fewer ? Math.ceil(near.userData.total / 3) : near.userData.total
      far.count = near.count
    }
  }, [forests, fewer])
  const moved = useCameraSteps(FOREST_RANGE)
  useFrame(({ camera }) => {
    if (!moved(camera.position)) return
    for (const { near, far } of forests) {
      const region = near.boundingSphere
      if (!region) continue
      const distance = region.center.distanceTo(camera.position) - region.radius
      near.visible = distance < FOREST_DETAIL_RANGE
      far.visible = !near.visible && distance < FOREST_RANGE
    }
  })
  return (
    <>
      <Still>
        {forests.map(({ near, far }) => (
          <Fragment key={near.uuid}>
            <primitive object={near} />
            <primitive object={far} />
          </Fragment>
        ))}
      </Still>
      {!fewer && <Undergrowth range={dense ? SHRUB_RANGE.dense : SHRUB_RANGE.normal} />}
    </>
  )
}

/** Cumulus clouds as soft sprites. Full clouds have more puffs, lit from the sun's side. */
function buildClouds(full: boolean) {
  const random = seededRandom(22)
  const puffs: { x: number; y: number; z: number; size: number; lift: number; cloud: Cloud }[] = []
  for (const cloud of CLOUDS) {
    const { width, tall } = cloud
    // A cloud is a cluster of rising heads, the tallest near its middle
    const heads = Array.from({ length: full ? 3 + Math.round(width / 330) : 2 }, () => {
      const angle = random() * Math.PI * 2
      const reach = random() * 0.62
      return { x: Math.cos(angle) * reach, z: Math.sin(angle) * reach, high: 1 - reach * 0.75 }
    })
    const count = Math.round((14 + width / 48) * (full ? 1.15 : 0.9))
    const parts: typeof puffs = []
    for (let i = 0; i < count; i++) {
      const head = heads[i % heads.length]
      const angle = random() * Math.PI * 2
      const reach = Math.sqrt(random()) * (1 - Math.hypot(head.x, head.z) * 0.7)
      // Each head is a dome that stands on the cloud's flat base
      const dome = 1 - reach * reach
      const lift = random() ** 1.1 * dome * head.high
      const x = head.x * 0.85 + Math.cos(angle) * reach * 0.66
      const z = head.z * 0.85 + Math.sin(angle) * reach * 0.66
      parts.push({
        x: cloud.x + x * width * 0.5,
        y: cloud.base + lift * tall,
        z: cloud.z + z * width * 0.5 * CLOUD_DEPTH,
        size: (0.15 + random() ** 1.6 * 0.19) * (0.72 + 0.4 * dome) * (width + 260),
        lift,
        cloud
      })
    }
    // Lower, darker puffs draw first so the bright tops sit on them
    puffs.push(...parts.sort((a, b) => a.y - b.y))
  }
  const sprites = makeBillboards(puffs.length, false)
  const outward = new Float32Array(puffs.length * 4)
  const from = new Vector3()
  puffs.forEach((puff, i) => {
    const { cloud } = puff
    const brightness = 0.55 + 0.6 * puff.lift + random() * 0.05
    sprites.center.setXYZ(i, puff.x, puff.y, puff.z)
    sprites.info.setXYZW(i, puff.size, random() * Math.PI * 2, 0.9, 0)
    sprites.tint.setXYZ(i, brightness * 0.95, brightness * 0.98, brightness * 1.03)
    from
      .set(
        (puff.x - cloud.x) / cloud.width,
        ((puff.y - cloud.base) / cloud.tall - 0.3) * 0.7,
        (puff.z - cloud.z) / cloud.width
      )
      .multiplyScalar(2)
      .clampLength(0, 1)
      .toArray(outward, i * 4)
    outward[i * 4 + 3] = cloud.base
  })
  sprites.geometry.setAttribute('outward', new InstancedBufferAttribute(outward, 4))
  const mesh = new Mesh(sprites.geometry, billboardMaterial(30, 260, full))
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  return mesh
}

export function Clouds() {
  const full = useGame(state => state.graphics.clouds === 'full')
  const clouds = useMemo(() => buildClouds(full), [full])
  // The puff texture is shared with smoke and fire, so only the cloud's own buffers go
  useEffect(
    () => () => {
      clouds.geometry.dispose()
      ;(clouds.material as Material).dispose()
    },
    [clouds]
  )
  // Under a whole overcast layer no fair-weather cloud can be seen
  useFrame(({ camera }) => {
    const { cover, top } = game.outside.now
    clouds.visible = cover < 1 || camera.position.y > top - 40
  })
  return <primitive object={clouds} />
}

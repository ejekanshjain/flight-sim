import { useFrame } from '@react-three/fiber'
import { Fragment, type ReactNode, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CustomBlending,
  DataTexture,
  DoubleSide,
  DstColorFactor,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  MeshStandardMaterial,
  OneFactor,
  type Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { game } from '../game/game'
import type { AirlinerShape } from '../sim/aircraft'
import {
  AIRPORTS,
  type Airport,
  FUEL_STANDS,
  type FuelStand,
  fromStrip,
  heightAt,
  outside,
  runwayNumber,
  type Stand,
  type Strip,
  toStrip
} from '../world/island'
import { airportBuildings, apronMasts, BAY, buildingMaterials, parkRows } from './airportBuildings'
import { airportSigns } from './airportSigns'
import { nightUniform } from './atmosphere'
import { shadeByClouds } from './cloudShade'
import { depthBias } from './logDepth'
import { shiny } from './reflections'
import { detailTexture } from './textures'

const QUARTER_TURN = Math.PI / 2
type Patch = Strip & { y: number }

/**
 * One flat mesh made of many rectangles lying on the ground. Every corner also carries its
 * place on its own rectangle for the pavement shader: metres across and along from the
 * centre, then half the width and half the length.
 */
function patchGeometry(patches: Patch[]) {
  const positions = new Float32Array(patches.length * 12)
  const strips = new Float32Array(patches.length * 16)
  const index: number[] = []
  patches.forEach((patch, i) => {
    const w = patch.width / 2
    const l = patch.length / 2
    strips.set([-w, -l, w, l, w, -l, w, l, w, l, w, l, -w, l, w, l], i * 16)
    const corners = [
      fromStrip(patch, -patch.length / 2, -patch.width / 2),
      fromStrip(patch, -patch.length / 2, patch.width / 2),
      fromStrip(patch, patch.length / 2, patch.width / 2),
      fromStrip(patch, patch.length / 2, -patch.width / 2)
    ]
    corners.forEach((corner, n) => {
      positions.set([corner.x, patch.y, corner.z], i * 12 + n * 3)
    })
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3)
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('strip', new BufferAttribute(strips, 4))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * One flat mesh of the rounded corners where taxiways meet, each a fan of triangles. It
 * carries the same attributes as `patchGeometry`, so the two merge into one mesh.
 */
function filletGeometry(airports: Airport[], lift: number) {
  const positions: number[] = []
  for (const airport of airports) {
    const y = airport.elevation + lift
    for (const { points } of airport.fillets) {
      const [hub] = points
      for (let i = 1; i < points.length - 1; i++) {
        let [a, b] = [points[i], points[i + 1]]
        // Wound so that the triangle faces up
        if ((a.z - hub.z) * (b.x - hub.x) - (a.x - hub.x) * (b.z - hub.z) < 0) [a, b] = [b, a]
        positions.push(hub.x, y, hub.z, a.x, y, a.z, b.x, y, b.z)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute(
    'strip',
    new BufferAttribute(new Float32Array((positions.length / 3) * 4), 4)
  )
  geometry.setIndex(Array.from({ length: positions.length / 3 }, (_, i) => i))
  geometry.computeVertexNormals()
  return geometry
}

/** A colour as a GLSL vector in the linear space the shaders work in. */
function glsl(hex: string) {
  const { r, g, b } = new Color(hex)
  return `vec3(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)})`
}

type Pavement = 'runway' | 'taxiway' | 'apron' | 'shoulder'

const PAVEMENT_PARS = /* glsl */ `
  uniform sampler2D detailMap;
  varying vec4 vStrip;
  varying vec2 vPaved;
  float paveHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
`
const PAVEMENT_COLOR = /* glsl */ `
  #include <color_fragment>
  {
    float span = length(vViewPosition);
    // Seen edge-on at the horizon, a pixel's place on the strip can come out wildly large
    vec4 strip = clamp(vStrip, -30000.0, 30000.0);
    vec4 wide = texture2D(detailMap, vPaved * 0.0057);
    vec4 fine = texture2D(detailMap, vPaved * 0.067);
    // Loose grit shows only from close by, so the lookup is skipped beyond that
    float grit = 0.5;
    vec2 paveDx = dFdx(vPaved);
    vec2 paveDy = dFdy(vPaved);
    if (span < 160.0) grit = textureLod(detailMap, vPaved * 0.9, 0.5 * log2(max(dot(paveDx, paveDx), dot(paveDy, paveDy)) + 1e-9) + 8.85).a;
    // Lines thinner than a pixel fade out instead of shimmering
    float sharp = 1.0 - smoothstep(250.0, 1100.0, span);
    #if defined(PAVED_RUNWAY)
      vec3 tone = mix(${glsl('#47494c')}, ${glsl('#626467')}, wide.a * 0.55 + fine.b * 0.45);
      // Paving lanes laid at different times, with a seam between each pair
      float lane = (strip.x + strip.z) / 7.5;
      tone *= 0.93 + 0.14 * paveHash(vec2(floor(lane), 3.0));
      float seam = (0.5 - abs(fract(lane) - 0.5)) * 7.5;
      tone *= 1.0 - 0.22 * (1.0 - smoothstep(0.04, 0.14 + span * 0.0015, seam)) * sharp;
      // Wheels polish the middle of the runway darker
      float track = strip.x / (strip.z * 0.45);
      tone *= 1.0 - 0.12 * exp(-track * track);
      // Rubber left by landing tyres streaks the touchdown zone at each end
      float fromEnd = strip.w - abs(strip.y);
      float reach = min(strip.w * 0.75, 1000.0);
      float zone = smoothstep(0.1 * reach, 0.3 * reach, fromEnd) * (1.0 - smoothstep(0.55 * reach, reach, fromEnd));
      float mains = (abs(strip.x) - strip.z * 0.17) / (strip.z * 0.13);
      float nose = strip.x / (strip.z * 0.1);
      float gear = exp(-mains * mains) + 0.55 * exp(-nose * nose);
      float streak = texture2D(detailMap, vec2(strip.x * 0.31, strip.y * 0.0035 + 0.3)).b;
      float rubber = zone * min(gear, 1.0) * smoothstep(0.2, 0.7, streak);
      tone = mix(tone, ${glsl('#1b1c1e')}, rubber * 0.85);
    #elif defined(PAVED_APRON)
      vec3 tone = mix(${glsl('#7b7a75')}, ${glsl('#93918a')}, wide.a * 0.5 + fine.b * 0.5);
      // Concrete slabs, each a little different, with a dark joint between them
      vec2 slab = strip.xy / 7.5;
      tone *= 0.92 + 0.16 * paveHash(floor(slab));
      vec2 toJoint = (0.5 - abs(fract(slab) - 0.5)) * 7.5;
      float joint = 1.0 - smoothstep(0.03, 0.1 + span * 0.0015, min(toJoint.x, toJoint.y));
      tone *= 1.0 - 0.34 * joint * sharp;
      // Oil and tyre stains
      tone *= 1.0 - 0.17 * smoothstep(0.55, 0.9, fine.a * 0.6 + wide.b * 0.4);
    #elif defined(PAVED_SHOULDER)
      vec3 tone = mix(${glsl('#5c5d5f')}, ${glsl('#747577')}, wide.b * 0.5 + fine.a * 0.5);
    #else
      vec3 tone = mix(${glsl('#46484b')}, ${glsl('#5e6063')}, wide.a * 0.55 + fine.b * 0.45);
      tone *= 1.0 - 0.14 * smoothstep(0.55, 0.85, fine.a);
    #endif
    tone *= 0.9 + 0.2 * grit * (1.0 - smoothstep(20.0, 160.0, span));
    diffuseColor.rgb *= tone;
  }
`

/**
 * Lit pavement drawn per pixel from each rectangle's own coordinates: asphalt with paving
 * seams and tyre rubber for runways, plain asphalt for taxiways and shoulders, and jointed
 * concrete slabs for aprons. `share` is its layer for `depthBias`.
 */
function pavementMaterial(kind: Pavement, share: number) {
  const bias = depthBias(share)
  const material = new MeshStandardMaterial({ roughness: 0.95 })
  material.defines = { [`PAVED_${kind.toUpperCase()}`]: '' }
  material.onBeforeCompile = shader => {
    bias.onBeforeCompile(shader)
    shader.uniforms.detailMap = { value: detailTexture }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 strip;\nvarying vec4 vStrip;\nvarying vec2 vPaved;'
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvStrip = strip;\nvPaved = position.xz;'
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PAVEMENT_PARS}`)
      .replace('#include <color_fragment>', PAVEMENT_COLOR)
  }
  material.customProgramCacheKey = () => `pavement-${kind}-${bias.customProgramCacheKey()}`
  return shadeByClouds(material)
}

/** A long painted line running the full length of a strip, by its distance from the centre. */
type Line = { offset: number; width: number; color: string }

/**
 * Long lines running the length of strips, such as runway edge lines or taxiway
 * centrelines, drawn as one see-through texture over each group of strips of a width. The
 * texture fades a thin line smoothly with distance, where a separate thin shape would break
 * up and shimmer once it covers less than a pixel.
 */
function lineOverlays(patches: Patch[], lines: (width: number) => Line[]) {
  const widths = [...new Set(patches.map(patch => patch.width))]
  return widths.map(width => {
    const group = patches.filter(patch => patch.width === width)
    const geometry = patchGeometry(group)
    // Across the strip from one edge to the other; the lines run unchanged along it
    const uv = new Float32Array(group.length * 8)
    for (let i = 0; i < group.length; i++) uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8)
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    // Every texel carries the line colour, so faded edges stay that colour in the distance;
    // only the opacity marks where a line is
    const data = new Uint8Array(LINE_TEXTURE_SIZE * 4)
    const pixels = LINE_TEXTURE_SIZE / width
    for (const line of lines(width)) {
      // The colour's sRGB bytes, as the texture stores them
      const hex = Number.parseInt(line.color.slice(1), 16)
      const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]
      const from = Math.round((width / 2 + line.offset - line.width / 2) * pixels)
      const to = Math.round((width / 2 + line.offset + line.width / 2) * pixels)
      for (let x = 0; x < LINE_TEXTURE_SIZE; x++) {
        const inside = x >= from && x < to
        if (!inside && data[x * 4 + 3] > 0) continue
        data.set([...rgb, inside ? 255 : 0], x * 4)
      }
    }
    const texture = new DataTexture(data, LINE_TEXTURE_SIZE, 1)
    texture.colorSpace = SRGBColorSpace
    texture.generateMipmaps = true
    texture.minFilter = LinearMipmapLinearFilter
    texture.magFilter = LinearFilter
    texture.anisotropy = 16
    texture.needsUpdate = true
    return { geometry, texture, width }
  })
}

/**
 * Pools of light on the aprons under their floodlight masts, which come up at dusk. Each is
 * a square on the ground that brightens whatever is drawn beneath it, so slabs, stains, and
 * paint all show in the light.
 */
function floodlightPools() {
  const pools = AIRPORTS.flatMap(airport =>
    apronMasts(airport).map(({ x, z, height, apron }) => {
      const { along, across } = toStrip(apron, x, z)
      // The lamps lean out over the apron
      const wide = height * 7.5
      const inward = across - Math.sign(across) * wide * 0.24
      return mark(apron, airport.elevation + 0.16, along, inward, wide, wide)
    })
  )
  const material = new ShaderMaterial({
    uniforms: { night: nightUniform },
    vertexShader: /* glsl */ `
      attribute vec4 strip;
      varying vec2 vSpot;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vSpot = strip.xy / strip.zw;
        #include <begin_vertex>
        #include <project_vertex>
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float night;
      varying vec2 vSpot;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float away = dot(vSpot, vSpot);
        float pool = pow(max(1.0 - away, 0.0), 2.0) / (1.0 + away * 5.0);
        gl_FragColor = vec4(vec3(5.4, 4.5, 3.2) * pool * night, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    // The light multiplies the ground under it: ground + ground x light
    blending: CustomBlending,
    blendSrc: DstColorFactor,
    blendDst: OneFactor,
    ...depthBias(LAYER.numbers)
  })
  return { geometry: patchGeometry(pools), material }
}

const LINE_TEXTURE_SIZE = 512
const WHITE_PAINT = '#d9d6cb'
const YELLOW_PAINT = '#e3b321'

/** Rectangle placed by distances along and across another strip. */
function mark(
  base: Strip,
  y: number,
  along: number,
  across: number,
  length: number,
  width: number
): Patch {
  return { ...fromStrip(base, along, across), heading: base.heading, length, width, y }
}

/** White edge lines along both sides of a runway, painted into its surface. */
const runwayEdges = (width: number): Line[] =>
  [-1, 1].map(side => ({ offset: side * (width / 2 - 1.5), width: 0.9, color: WHITE_PAINT }))

/**
 * White paint on a runway: centreline dashes, threshold bars, aiming points, and the pairs
 * of touchdown zone bars beyond them on the longer runways.
 */
function runwayPaint(runway: Strip, y: number) {
  const paint: Patch[] = []
  const half = runway.length / 2
  for (let along = -half + 125; along < half - 110; along += 50) {
    paint.push(mark(runway, y, along, 0, 30, 0.9))
  }
  const bars = Math.floor((runway.width / 2 - 3) / 3.6)
  for (const end of [-1, 1]) {
    for (let bar = 0; bar < bars; bar++) {
      for (const side of [-1, 1]) {
        paint.push(mark(runway, y, end * (half - 21), side * (3.9 + bar * 3.6), 30, 1.8))
      }
    }
    if (runway.length > 1400) {
      for (const side of [-1, 1])
        paint.push(mark(runway, y, end * (half - 320), side * 6.5, 45, 4.5))
      // Touchdown zone: bars in threes, twos, then ones, counted as metres from the end
      const zone =
        runway.length > 2400
          ? [
              [170, 3],
              [470, 2],
              [620, 2],
              [770, 1],
              [920, 1]
            ]
          : [
              [170, 2],
              [470, 1]
            ]
      for (const [from, bars] of zone) {
        for (const side of [-1, 1]) {
          for (let bar = 0; bar < bars; bar++) {
            paint.push(mark(runway, y, end * (half - from - 11), side * (5.2 + bar * 3.3), 22, 1.8))
          }
        }
      }
    }
  }
  return paint
}

/**
 * Yellow hold lines across every taxiway that joins a runway: two solid lines on the
 * taxiway side and two dashed lines on the runway side.
 */
function holdPaint(airport: Airport, y: number) {
  const paint: Patch[] = []
  // Each hold strip points at its runway, so further along it is nearer the runway
  for (const hold of airport.holds) {
    for (const along of [-1.35, -0.45]) paint.push(mark(hold, y, along, 0, 0.45, hold.width))
    for (const along of [0.45, 1.35]) {
      for (let across = -hold.width / 2 + 0.45; across < hold.width / 2; across += 1.8) {
        paint.push(mark(hold, y, along, across, 0.45, 0.9))
      }
    }
  }
  return paint
}

/** A stand as a strip along the way an aircraft parks on it. */
const standLane = (stand: Stand): Strip => ({
  ...stand,
  heading: (stand.heading * 180) / Math.PI,
  length: 1,
  width: 1
})

// Width in metres of the yellow lines aircraft steer along
const GUIDE_WIDTH = 0.45

/**
 * The yellow lines aircraft steer along, from every stand to the runways, as one short
 * straight piece per step of each line, and the stop bar across each stand.
 */
function taxiPaint(airport: Airport, y: number) {
  const paint: Patch[] = []
  for (const guide of airport.guides) {
    for (let i = 1; i < guide.length; i++) {
      const [from, to] = [guide[i - 1], guide[i]]
      const length = Math.hypot(to.x - from.x, to.z - from.z)
      if (length < 0.01) continue
      paint.push({
        x: (from.x + to.x) / 2,
        z: (from.z + to.z) / 2,
        heading: (Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI,
        // A little overlap closes the notch on the outside of each bend
        length: length + GUIDE_WIDTH * 0.5,
        width: GUIDE_WIDTH,
        y
      })
    }
  }
  for (const stand of [...airport.gates, ...airport.ramps]) {
    // Stop bar where the nose wheel parks
    paint.push(mark(standLane(stand), y, 0, 0, 0.6, 9))
  }
  for (const stand of airport.spots) {
    // A cargo stand gets a stop bar too. A tie-down gets a T to park a light aircraft on.
    const lane = standLane(stand)
    if (airport.kind === 'international') paint.push(mark(lane, y, 0, 0, 0.6, 9))
    else paint.push(mark(lane, y, 0, 0, 0.3, 9), mark(lane, y, -4, 0, 8, 0.3))
  }
  return paint
}

/**
 * A paved blast pad beyond each end of the longer runways, which the flight model treats as
 * grass, and the yellow chevrons that mark it as not for landing on.
 */
function blastPads(airport: Airport, y: number) {
  const pads: Patch[] = []
  const chevrons: Patch[] = []
  if (airport.kind === 'airstrip') return { pads, chevrons }
  for (const runway of airport.runways) {
    const deep = runway.width
    for (const end of [-1, 1]) {
      const middle = end * (runway.length / 2 + deep / 2)
      pads.push(mark(runway, y, middle, 0, deep, runway.width))
      // Each chevron is two bars meeting on the centreline, pointing at the threshold
      for (let row = 0; row < 3; row++) {
        const along = end * (runway.length / 2 + deep * (0.2 + row * 0.28))
        for (const side of [-1, 1]) {
          const bar = mark(
            runway,
            y + 0.05,
            along,
            side * runway.width * 0.2,
            runway.width * 0.5,
            0.9
          )
          chevrons.push({ ...bar, heading: runway.heading + 90 - side * end * 35 })
        }
      }
    }
  }
  return { pads, chevrons }
}

/** White lines on the apron that box in each terminal stand, from the nose back to the tail. */
function standPaint(airport: Airport, y: number) {
  const paint: Patch[] = []
  const { gates } = airport
  if (airport.kind === 'airstrip' || gates.length < 2) return paint
  const spacing = Math.hypot(gates[1].x - gates[0].x, gates[1].z - gates[0].z)
  gates.forEach((stand, i) => {
    const lane = standLane(stand)
    // Neighbours share a line, so every stand after the first adds only its far side
    const before = gates[i - 1]
    const sides = before ? [-Math.sign(toStrip(lane, before.x, before.z).across)] : [-1, 1]
    for (const side of sides) paint.push(mark(lane, y, -22, (side * spacing) / 2, 86, 0.3))
    // A box ahead of the stop bar keeps vehicles clear of the nose
    paint.push(mark(lane, y, 21, 0, 0.3, 30))
  })
  return paint
}

/**
 * Pavement that only dresses the scene, which the flight model treats as grass: shoulders
 * along each runway, the service strip between the apron and the terminal wall, and the
 * forecourt and car park behind the terminal with its painted bays.
 */
function dressing(airport: Airport, y: number) {
  const shoulders: Patch[] = airport.runways.map(runway => ({
    ...runway,
    width: runway.width * 1.16,
    y
  }))
  const service: Patch[] = []
  const terminal = airport.buildings.find(building => building.kind === 'terminal')
  const apron = airport.aprons[0]
  if (terminal && apron) {
    const apart = toStrip(terminal, apron.x, apron.z).across
    const gap = Math.abs(apart) - apron.width / 2 - terminal.width / 2
    if (gap > 1) {
      const across = Math.sign(apart) * (terminal.width / 2 + gap / 2)
      service.push(mark(terminal, y, 0, across, terminal.length, gap + 1))
    }
  }
  const roads: Patch[] = airport.roads.map(road => ({ ...road, y }))
  const bays: Patch[] = []
  for (const park of airport.carParks) {
    roads.push({ ...park, y })
    // Bays on both sides of a spine down each double row
    for (const spine of parkRows(park)) {
      bays.push(mark(park, y + 0.05, 0, spine, park.length - 8, 0.15))
      for (let along = -park.length / 2 + 4; along <= park.length / 2 - 4; along += BAY) {
        bays.push(mark(park, y + 0.05, along + BAY / 2, spine, 0.15, 10))
      }
    }
  }
  // The service road inside the fence, one straight piece between each pair of its corners
  for (let i = 1; i < airport.track.length; i++) {
    const [from, to] = [airport.track[i - 1], airport.track[i]]
    roads.push({
      x: (from.x + to.x) / 2,
      z: (from.z + to.z) / 2,
      heading: (Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI,
      // A little overlap squares off each corner
      length: Math.hypot(to.x - from.x, to.z - from.z) + TRACK_WIDTH,
      width: TRACK_WIDTH,
      y: Math.max(heightAt(from.x, from.z), heightAt(to.x, to.z), airport.elevation) + 0.07
    })
  }
  return { shoulders, service, roads, bays }
}

const TRACK_WIDTH = 5
// The fence stands this tall, and its wire mesh repeats over this many metres
const FENCE_HEIGHT = { international: 2.6, regional: 2.4, airstrip: 1.8 }
const FENCE_PANEL = 3

/**
 * One panel of chain-link fence as a mask, white where there is metal: a post, rails, wire
 * mesh, and strands of barbed wire.
 */
function fenceTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The airport fence needs a 2D canvas, which this browser refused')
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, 128, 128)
  ctx.strokeStyle = '#9c9c9c'
  ctx.lineWidth = 1.2
  for (let x = -128; x < 256; x += 9) {
    ctx.beginPath()
    ctx.moveTo(x, 16)
    ctx.lineTo(x + 112, 128)
    ctx.moveTo(x + 112, 16)
    ctx.lineTo(x, 128)
    ctx.stroke()
  }
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, 128, 15)
  ctx.fillStyle = '#ffffff'
  // The post, the top and bottom rails, and three strands of barbed wire above them
  ctx.fillRect(0, 2, 5, 126)
  ctx.fillRect(0, 15, 128, 3)
  ctx.fillRect(0, 124, 128, 3)
  for (const strand of [3, 7, 11]) ctx.fillRect(0, strand, 128, 1.4)
  const texture = new CanvasTexture(canvas)
  texture.wrapS = RepeatWrapping
  texture.anisotropy = 8
  return texture
}

/** Every airport's fence as one mesh of upright panels that follow the ground. */
function fenceGeometry() {
  const positions: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  for (const airport of AIRPORTS) {
    const tall = FENCE_HEIGHT[airport.kind]
    for (const [from, to] of airport.fence) {
      const panels = Math.hypot(to.x - from.x, to.z - from.z) / FENCE_PANEL
      const corner = positions.length / 3
      for (const [point, u] of [
        [from, 0],
        [to, panels]
      ] as const) {
        const y = heightAt(point.x, point.z)
        positions.push(point.x, y, point.z, point.x, y + tall, point.z)
        uvs.push(u, 0, u, 1)
      }
      // Both faces of each panel, so the one material lights them alike
      index.push(corner, corner + 2, corner + 1, corner + 1, corner + 2, corner + 3)
      index.push(corner, corner + 1, corner + 2, corner + 1, corner + 3, corner + 2)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  // Lit like the ground it stands on, the same from both sides
  const normals = new Float32Array(positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setIndex(index)
  return geometry
}

/**
 * The fence's material. The mask sets how much of each pixel the wire covers, so the mesh
 * is crisp up close and thins to a pale haze from further away, as a real fence does.
 */
function fenceMaterial() {
  return new MeshLambertMaterial({
    color: '#7d858a',
    alphaMap: fenceTexture(),
    alphaToCoverage: true
  })
}

function numberTexture(label: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Runway numbers need a 2D canvas, which this browser refused')
  ctx.fillStyle = '#e9e6dc'
  ctx.font = 'bold 104px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 64, 70)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** The number painted at each end of a runway, readable on the approach to that end. */
function RunwayNumbers({ runway, y }: { runway: Strip; y: number }) {
  const textures = useMemo(
    () => [
      numberTexture(runwayNumber(runway.heading)),
      numberTexture(runwayNumber(runway.heading + 180))
    ],
    [runway.heading]
  )
  return [0, 1].map(end => {
    const spot = fromStrip(runway, (end ? 1 : -1) * (runway.length / 2 - 62), 0)
    const size = runway.width * 0.5
    return (
      <mesh
        key={end}
        position={[spot.x, y, spot.z]}
        rotation={[-QUARTER_TURN, 0, -((runway.heading + end * 180) * Math.PI) / 180]}
      >
        <planeGeometry args={[size, size]} />
        <meshLambertMaterial
          map={textures[end]}
          transparent
          depthWrite={false}
          {...depthBias(LAYER.numbers)}
        />
      </mesh>
    )
  })
}

// Sock with its mouth at the origin, pointing along +X
const SOCK = new ConeGeometry(0.7, 4.5, 8, 1, true).rotateZ(-QUARTER_TURN).translate(2.25, 0, 0)

/**
 * Windsock that swings downwind and droops when the air is calm. It stands on the ground at
 * `x`, `z`, with its foot `base` metres above sea level, on a pole `pole` metres tall.
 */
export function Windsock({
  x,
  z,
  base,
  pole = 7
}: {
  x: number
  z: number
  base: number
  pole?: number
}) {
  const swing = useRef<Group>(null)
  const droop = useRef<Group>(null)
  useFrame(() => {
    if (!swing.current || !droop.current) return
    const { x, z } = game.wind
    const speed = Math.hypot(x, z)
    if (speed > 0.1) swing.current.rotation.y = Math.atan2(-z, x)
    droop.current.rotation.z = -1.35 * (1 - Math.min(1, speed / 8))
  })
  return (
    <group position={[x, base, z]}>
      <mesh position-y={pole / 2}>
        <cylinderGeometry args={[0.08, 0.1, pole, 6]} />
        <meshStandardMaterial color="#d8d8d8" />
      </mesh>
      <group ref={swing} position-y={pole}>
        <group ref={droop}>
          <mesh geometry={SOCK}>
            <meshStandardMaterial color="#f07a1c" side={DoubleSide} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

/** The windsock beside an airport's main runway. */
function RunwayWindsock({ airport }: { airport: Airport }) {
  const runway = airport.runways[0]
  const spot = fromStrip(runway, -runway.length / 2 + 120, runway.width / 2 + 30)
  return <Windsock x={spot.x} z={spot.z} base={airport.elevation} />
}

const BRIDGE_HEIGHT = 4.4
// Paint shared by every passenger bridge
const BRIDGE = {
  wall: new MeshStandardMaterial({ color: '#d3d7d9', roughness: 0.55, metalness: 0.15 }),
  trim: new MeshStandardMaterial({ color: '#a3abb0', roughness: 0.5, metalness: 0.2 }),
  steel: new MeshStandardMaterial({ color: '#5c6367', roughness: 0.6, metalness: 0.4 }),
  glass: shiny(new MeshStandardMaterial({ color: '#1b2831', roughness: 0.12, metalness: 0.6 }))
}
const door = new Vector3()

/** World position of the forward left door of an airliner, written into `out`. */
function doorOf(shape: AirlinerShape, position: Vector3, orientation: Quaternion, out: Vector3) {
  const along = shape.noseZ + (shape.tailZ - shape.noseZ) * 0.16
  return out
    .set(-shape.radius * 0.97, -shape.radius * 0.2, along)
    .applyQuaternion(orientation)
    .add(position)
}

/**
 * Passenger bridge at one gate. It swings out to the door of an airliner parked on the
 * stand with its parking brake set, and folds back against the terminal otherwise.
 */
function JetBridge({ stand, base, terminal }: { stand: Stand; base: number; terminal: Strip }) {
  const arm = useRef<Group>(null)
  const cab = useRef<Group>(null)
  const placed = useRef(false)
  const { pivot, folded, tip, docked } = useMemo(() => {
    const forward = new Vector3(Math.sin(stand.heading), 0, -Math.cos(stand.heading))
    const left = new Vector3(-Math.cos(stand.heading), 0, -Math.sin(stand.heading))
    const wall = outside(terminal, stand.x, stand.z)
    const at = (ahead: number, aside: number) =>
      new Vector3(stand.x, base + BRIDGE_HEIGHT, stand.z)
        .addScaledVector(forward, ahead)
        .addScaledVector(left, aside)
    const rest = at(wall - 15, 7)
    // An airliner that is always parked here keeps its bridge attached
    const resident = game.traffic.parked.find(craft => craft.stand === stand)
    return {
      pivot: at(wall - 1, 11),
      folded: rest,
      tip: rest.clone(),
      docked: resident
        ? doorOf(resident.shape, resident.position, resident.orientation, new Vector3())
        : null
    }
  }, [stand, base, terminal])

  useFrame(({ camera }, delta) => {
    // Too far away to be drawn, so it need not move
    if (camera.position.distanceToSquared(pivot) > SMALL_THINGS_RANGE ** 2 * 1.5) return
    const { sim, pilot } = game
    let target = docked ?? folded
    const { shape } = sim.spec
    const here = Math.hypot(sim.position.x - stand.x, sim.position.z - stand.z) < 9
    if (shape.type === 'airliner' && here && sim.groundSpeed < 0.2 && pilot.controls.parkingBrake) {
      target = doorOf(shape, sim.position, sim.orientation, door)
    }
    if (!arm.current || !cab.current) return
    // Once it has reached its place it stays there until the aircraft moves
    if (placed.current && tip.distanceToSquared(target) < 1e-6) return
    placed.current = true
    tip.lerp(target, 1 - Math.exp(-delta * 1.1))
    arm.current.lookAt(tip)
    arm.current.scale.z = pivot.distanceTo(tip)
    cab.current.position.copy(tip)
  })

  return (
    <>
      <group ref={arm} position={pivot}>
        {/* A closed tunnel with a band of windows along both sides, stretched to reach the door */}
        <mesh position={[0, 0, 0.5]} castShadow receiveShadow material={BRIDGE.wall}>
          <boxGeometry args={[2.4, 2.5, 1]} />
        </mesh>
        <mesh position={[0, 0.25, 0.5]} material={BRIDGE.glass}>
          <boxGeometry args={[2.44, 0.85, 0.96]} />
        </mesh>
        <mesh position={[0, 1.32, 0.5]} castShadow material={BRIDGE.trim}>
          <boxGeometry args={[2.7, 0.18, 1]} />
        </mesh>
        <mesh position={[0, -1.32, 0.5]} material={BRIDGE.steel}>
          <boxGeometry args={[1.8, 0.3, 1]} />
        </mesh>
      </group>
      <mesh position={pivot} castShadow material={BRIDGE.wall}>
        <cylinderGeometry args={[2.3, 2.3, 3, 24]} />
      </mesh>
      <mesh position={[pivot.x, pivot.y + 0.25, pivot.z]} material={BRIDGE.glass}>
        <cylinderGeometry args={[2.33, 2.33, 0.85, 24, 1, true]} />
      </mesh>
      <group ref={cab}>
        <mesh castShadow material={BRIDGE.trim}>
          <boxGeometry args={[3.2, 2.7, 3.2]} />
        </mesh>
        <mesh position-y={0.25} material={BRIDGE.glass}>
          <boxGeometry args={[3.24, 0.8, 2.6]} />
        </mesh>
        <mesh position-y={-BRIDGE_HEIGHT / 2 - 0.6} material={BRIDGE.steel}>
          <cylinderGeometry args={[0.25, 0.25, BRIDGE_HEIGHT - 1, 10]} />
        </mesh>
      </group>
    </>
  )
}

/**
 * A fuel truck parked beside a fuel stand, facing the way the stand does: a cab, a chassis,
 * and a white tank with a red band. Its front is toward the stand's heading.
 */
function FuelTruck({ stand }: { stand: FuelStand }) {
  const x = stand.x + Math.cos(stand.heading) * stand.aside
  const z = stand.z + Math.sin(stand.heading) * stand.aside
  return (
    <group position={[x, heightAt(x, z), z]} rotation={[0, -stand.heading, 0]}>
      <mesh position={[0, 0.7, 0]} castShadow>
        <boxGeometry args={[2.4, 0.5, 9]} />
        <meshStandardMaterial color="#2b2e33" roughness={0.7} />
      </mesh>
      <mesh position={[0, 1.9, -3.4]} castShadow>
        <boxGeometry args={[2.4, 2, 2.2]} />
        <meshStandardMaterial color="#d8402f" roughness={0.5} />
      </mesh>
      <mesh position={[0, 2.25, 1.1]} rotation={[QUARTER_TURN, 0, 0]} castShadow>
        <cylinderGeometry args={[1.15, 1.15, 6.4, 16]} />
        <meshStandardMaterial color="#eeeeea" roughness={0.4} metalness={0.2} />
      </mesh>
      <mesh position={[0, 2.25, 1.1]} rotation={[QUARTER_TURN, 0, 0]}>
        <cylinderGeometry args={[1.17, 1.17, 0.6, 16]} />
        <meshStandardMaterial color="#d8402f" roughness={0.5} />
      </mesh>
    </group>
  )
}

// Jet bridges, fuel trucks, and windsocks are smaller than a pixel from further away than
// this many metres from their airport's middle, so they are not drawn
const SMALL_THINGS_RANGE = 8000
// Parked cars, service gear, and masts show from this far
const DETAIL_RANGE = 4500

const skip = () => {}

/** Shows its children only while the camera is within `range` metres of a place on the map. */
function Near(props: { x: number; z: number; range: number; children: ReactNode }) {
  const group = useRef<Group>(null)
  useFrame(({ camera }) => {
    if (!group.current) return
    const distance = Math.hypot(camera.position.x - props.x, camera.position.z - props.z)
    const visible = distance < props.range
    group.current.visible = visible
    // Hidden things keep still, instead of having their places worked out for every frame
    group.current.updateMatrixWorld = visible ? Group.prototype.updateMatrixWorld : skip
  })
  return <group ref={group}>{props.children}</group>
}

// Each flat layer is drawn this share of its distance nearer than the one below, so taxiways
// sit on the ground, runways on taxiways, and paint on runways, without flickering
const LAYER = {
  aprons: 0.0005,
  shoulders: 0.0007,
  crossing: 0.0009,
  runways: 0.001,
  paint: 0.0015,
  numbers: 0.002
}

/** Runways, taxiways, aprons, paint, and buildings for every airport on the map. */
export function Airports() {
  const surfaces = useMemo(() => {
    const runways: Patch[] = []
    const crossing: Patch[] = []
    const shoulders: Patch[] = []
    const taxiways: Patch[] = []
    const edgeLines: Patch[] = []
    const aprons: Patch[] = []
    const white: Patch[] = []
    const yellow: Patch[] = []
    for (const airport of AIRPORTS) {
      const y = airport.elevation
      for (const strip of [...airport.taxiways, ...airport.pads]) {
        taxiways.push({ ...strip, y: y + 0.07 })
      }
      for (const strip of airport.aprons) aprons.push({ ...strip, y: y + 0.07 })
      const blast = blastPads(airport, y + 0.07)
      shoulders.push(...blast.pads)
      yellow.push(...blast.chevrons)
      airport.runways.forEach((runway, i) => {
        // Where two runways cross, the main one is drawn over the other
        ;(i === 0 ? runways : crossing).push({ ...runway, y: y + 0.1 })
        edgeLines.push({ ...runway, y: y + 0.13 })
        white.push(...runwayPaint(runway, y + 0.13))
      })
      const dressed = dressing(airport, y + 0.07)
      shoulders.push(...dressed.shoulders)
      aprons.push(...dressed.service)
      taxiways.push(...dressed.roads)
      white.push(...standPaint(airport, y + 0.12), ...dressed.bays)
      yellow.push(...taxiPaint(airport, y + 0.12), ...holdPaint(airport, y + 0.12))
    }
    return {
      paved: [
        {
          geometry: mergeGeometries([patchGeometry(taxiways), filletGeometry(AIRPORTS, 0.07)]),
          material: pavementMaterial('taxiway', LAYER.aprons)
        },
        { geometry: patchGeometry(aprons), material: pavementMaterial('apron', LAYER.aprons) },
        {
          geometry: patchGeometry(shoulders),
          material: pavementMaterial('shoulder', LAYER.shoulders)
        },
        {
          geometry: patchGeometry(crossing),
          material: pavementMaterial('runway', LAYER.crossing)
        },
        { geometry: patchGeometry(runways), material: pavementMaterial('runway', LAYER.runways) }
      ],
      lines: lineOverlays(edgeLines, runwayEdges),
      white: patchGeometry(white),
      yellow: patchGeometry(yellow)
    }
  }, [])
  // Rain darkens the pavement and gives it a sheen
  useFrame(() => {
    const wet = Math.min(1, game.outside.now.rain)
    for (const { material } of surfaces.paved) {
      material.color.setScalar(1 - 0.38 * wet)
      material.roughness = 0.95 - 0.5 * wet
    }
  })
  const buildings = useMemo(() => ({ airports: airportBuildings(), ...buildingMaterials() }), [])
  const pools = useMemo(floodlightPools, [])
  useFrame(() => {
    pools.material.visible = nightUniform.value > 0.01
  })
  const fence = useMemo(() => ({ geometry: fenceGeometry(), material: fenceMaterial() }), [])
  const signs = useMemo(airportSigns, [])
  return (
    <>
      {surfaces.paved.map(({ geometry, material }) => (
        <mesh key={geometry.uuid} geometry={geometry} material={material} receiveShadow />
      ))}
      {/* See-through and never hiding anything, so crossing lines simply overlap */}
      {surfaces.lines.map(group => (
        <mesh key={group.texture.uuid} geometry={group.geometry}>
          <meshLambertMaterial
            map={group.texture}
            transparent
            depthWrite={false}
            {...depthBias(LAYER.paint)}
          />
        </mesh>
      ))}
      <mesh geometry={surfaces.yellow}>
        <meshLambertMaterial color={YELLOW_PAINT} {...depthBias(LAYER.paint)} />
      </mesh>
      <mesh geometry={surfaces.white}>
        <meshLambertMaterial color={WHITE_PAINT} {...depthBias(LAYER.paint)} />
      </mesh>
      <mesh geometry={pools.geometry} material={pools.material} />
      <mesh geometry={fence.geometry} material={fence.material} />
      <mesh geometry={signs.geometry} material={signs.material} />
      {/* One set of meshes per airport, so those out of view are skipped */}
      {buildings.airports.map(({ x, z, solid, glass, details }) => (
        <Fragment key={`${x} ${z}`}>
          <mesh geometry={solid} material={buildings.painted} castShadow receiveShadow />
          {glass && <mesh geometry={glass} material={buildings.glazed} />}
          <Near x={x} z={z} range={DETAIL_RANGE}>
            <mesh geometry={details} material={buildings.painted} />
          </Near>
        </Fragment>
      ))}
      {AIRPORTS.map(airport => (
        <group key={airport.name}>
          {airport.runways.map(runway => (
            <RunwayNumbers key={runway.heading} runway={runway} y={airport.elevation + 0.14} />
          ))}
          <Near x={airport.x} z={airport.z} range={SMALL_THINGS_RANGE}>
            {airport.kind !== 'airstrip' &&
              airport.gates.map(stand => (
                <JetBridge
                  key={`${stand.x} ${stand.z}`}
                  stand={stand}
                  base={airport.elevation}
                  terminal={airport.buildings[0]}
                />
              ))}
            <RunwayWindsock airport={airport} />
            {FUEL_STANDS.filter(stand => stand.airport === airport.code).map(stand => (
              <FuelTruck key={`${stand.x} ${stand.z}`} stand={stand} />
            ))}
          </Near>
        </group>
      ))}
    </>
  )
}

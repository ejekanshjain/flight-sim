import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  type Group,
  type Mesh,
  ShaderMaterial,
  SRGBColorSpace
} from 'three'
import { game } from '../../game/game'
import { PLANET_RADIUS, SUN_DIRECTION } from '../../space/orbit'
import { PAD } from '../../space/site'
import { heightAt, WORLD_SIZE } from '../../world/island'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from '../logDepth'

// Height of the cloud layer and of the top of the glowing air, in metres
const CLOUD_HEIGHT = 4000
const AIR_HEIGHT = 70_000
// How far away the stars and the sun are drawn: beyond the planet, inside the far plane
const SKY_DISTANCE = 3_000_000
const SUN_RADIUS = 26_000
const STAR_COUNT = 4000

/** A repeatable random number from three whole numbers, between 0 and 1. */
function hash(x: number, y: number, z: number) {
  let h = Math.imul(x, 374_761_393) ^ Math.imul(y, 668_265_263) ^ Math.imul(z, 1_274_126_177)
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177)
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296
}

/** Smooth noise in three dimensions, between 0 and 1. */
function noise(x: number, y: number, z: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const fade = (t: number) => t * t * (3 - 2 * t)
  const u = fade(x - xi)
  const v = fade(y - yi)
  const w = fade(z - zi)
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  const corner = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz)
  return mix(
    mix(mix(corner(0, 0, 0), corner(1, 0, 0), u), mix(corner(0, 1, 0), corner(1, 1, 0), u), v),
    mix(mix(corner(0, 0, 1), corner(1, 0, 1), u), mix(corner(0, 1, 1), corner(1, 1, 1), u), v),
    w
  )
}

/** Noise in layers, from continents down to coastline detail. */
function layered(x: number, y: number, z: number, octaves: number) {
  let sum = 0
  let weight = 0.5
  let scale = 1
  for (let i = 0; i < octaves; i++) {
    sum += weight * noise(x * scale, y * scale, z * scale)
    weight /= 2
    scale *= 2.1
  }
  return sum
}

type Rgb = [number, number, number]
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t
]
const DEEP: Rgb = [8, 34, 74]
const SHALLOW: Rgb = [22, 92, 130]
const FOREST: Rgb = [48, 82, 44]
const DRY: Rgb = [138, 118, 78]
const ICE: Rgb = [232, 238, 244]

// Map sizes: the ground fine enough to show the islands, the soft clouds coarser
const GROUND = { width: 2048, height: 1024 }
const CLOUDS = { width: 1024, height: 512 }
// The island map's middle on the planet, in radians round the equator and north of it
const ISLANDS_ANGLE = -PAD.x / PLANET_RADIUS
const ISLANDS_LATITUDE = PAD.z / PLANET_RADIUS
// Open sea round the islands, in radians, as on the map
const OPEN_SEA = 0.16
const SAND: Rgb = [196, 184, 150]
const GRASS: Rgb = [92, 122, 62]
const ROCK: Rgb = [128, 118, 102]

/** A blank picture to paint row by row. */
function canvasOf(size: { width: number; height: number }) {
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The planet needs a 2D canvas, which this browser refused')
  return { canvas, context, image: context.createImageData(size.width, size.height) }
}

/** Direction from the planet's centre for a spot on a map wrapped round it, as the sphere lays it. */
function spotOf(u: number, v: number) {
  const latitude = (0.5 - v) * Math.PI
  const longitude = u * Math.PI * 2
  const across = Math.cos(latitude)
  return {
    latitude,
    x: -across * Math.cos(longitude),
    y: Math.sin(latitude),
    z: across * Math.sin(longitude)
  }
}

/** The ground colour at a spot: the island map where it lies, and seas, land, and ice elsewhere. */
function groundColor(u: number, v: number): Rgb {
  const { latitude, x, y, z } = spotOf(u, v)
  // Planet angle round the equator, measured as the flight does
  const angle = Math.atan2(-z, x)
  const fromIslands = Math.hypot(angle - ISLANDS_ANGLE, latitude - ISLANDS_LATITUDE)
  if (fromIslands < OPEN_SEA) {
    const mapX = PAD.x + angle * PLANET_RADIUS
    const mapZ = PAD.z - latitude * PLANET_RADIUS
    const inside = Math.abs(mapX) < WORLD_SIZE / 2 && Math.abs(mapZ) < WORLD_SIZE / 2
    const height = inside ? heightAt(mapX, mapZ) : -40
    if (height > 3) return height > 500 ? ROCK : mixRgb(GRASS, FOREST, Math.min(1, height / 400))
    if (height > 0) return SAND
    return mixRgb(SHALLOW, DEEP, Math.min(1, -height / 40 + fromIslands / OPEN_SEA))
  }
  const land = layered(x * 1.8 + 7, y * 1.8, z * 1.8, 6) - 0.52
  const polar = Math.abs(latitude) > 1.2 + 0.1 * noise(x * 6, y * 6, z * 6)
  if (polar) return ICE
  if (land < 0) return mixRgb(SHALLOW, DEEP, Math.min(1, -land * 9))
  // Dry belts either side of the equator, forests elsewhere
  const dry = Math.exp(-(((Math.abs(latitude) - 0.42) / 0.18) ** 2))
  const patch = noise(x * 9 + 3, y * 9, z * 9)
  return mixRgb(FOREST, DRY, Math.min(1, dry * 0.9 + patch * 0.35 + land * 1.5))
}

/** Cloud cover at a spot, from 0 to 1, thinner over the islands so they show from orbit. */
function cloudCover(u: number, v: number) {
  const { latitude, x, y, z } = spotOf(u, v)
  const cloud = layered(x * 3 + 20, y * 6, z * 3, 5)
  const angle = Math.atan2(-z, x)
  const fromIslands = Math.hypot(angle - ISLANDS_ANGLE, latitude - ISLANDS_LATITUDE)
  const clear = Math.min(1, fromIslands / OPEN_SEA)
  return Math.max(0, Math.min(1, (cloud - 0.52) * 4)) * clear
}

/**
 * The planet's ground and cloud maps, painted a few rows at a time in spare moments so the
 * page does not stall. `finish` paints whatever is left at once.
 */
class PlanetMaps {
  private readonly ground = canvasOf(GROUND)
  private readonly clouds = canvasOf(CLOUDS)
  private row = 0
  private cloudRow = 0
  private maps: { groundMap: CanvasTexture; cloudMap: CanvasTexture } | null = null

  /** Paints up to `rows` more rows of each map. True once both are done. */
  paint(rows: number) {
    for (let i = 0; i < rows && this.row < GROUND.height; i++, this.row++) {
      const v = (this.row + 0.5) / GROUND.height
      for (let column = 0; column < GROUND.width; column++) {
        const color = groundColor((column + 0.5) / GROUND.width, v)
        this.ground.image.data.set(
          [color[0], color[1], color[2], 255],
          (this.row * GROUND.width + column) * 4
        )
      }
    }
    for (let i = 0; i < rows && this.cloudRow < CLOUDS.height; i++, this.cloudRow++) {
      const v = (this.cloudRow + 0.5) / CLOUDS.height
      for (let column = 0; column < CLOUDS.width; column++) {
        const cover = cloudCover((column + 0.5) / CLOUDS.width, v)
        this.clouds.image.data.set(
          [255, 255, 255, Math.round(cover * 235)],
          (this.cloudRow * CLOUDS.width + column) * 4
        )
      }
    }
    return this.row >= GROUND.height && this.cloudRow >= CLOUDS.height
  }

  /** The finished maps, painting what is left first. */
  finish() {
    if (this.maps) return this.maps
    while (!this.paint(64)) {
      // Painting the rest
    }
    this.ground.context.putImageData(this.ground.image, 0, 0)
    this.clouds.context.putImageData(this.clouds.image, 0, 0)
    const groundMap = new CanvasTexture(this.ground.canvas)
    groundMap.colorSpace = SRGBColorSpace
    groundMap.anisotropy = 8
    const cloudMap = new CanvasTexture(this.clouds.canvas)
    cloudMap.colorSpace = SRGBColorSpace
    this.maps = { groundMap, cloudMap }
    return this.maps
  }
}

let planetMaps: PlanetMaps | null = null

/** Starts painting the planet in spare moments, ready for when the flight climbs to it. */
export function warmPlanet() {
  if (planetMaps) return
  const maps = new PlanetMaps()
  planetMaps = maps
  const step = () => {
    if (!maps.paint(12)) setTimeout(step, 0)
  }
  setTimeout(step, 0)
}

const AIR_VERTEX = /* glsl */ `
  ${LOG_DEPTH_VERTEX_PARS}
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
    ${LOG_DEPTH_VERTEX}
  }
`

const AIR_FRAGMENT = /* glsl */ `
  ${LOG_DEPTH_FRAGMENT_PARS}
  uniform vec3 sun;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    float edge = pow(1.0 - max(dot(vNormal, vView), 0.0), 3.0);
    float day = smoothstep(-0.25, 0.35, dot(vNormal, sun));
    // Blue by day, warming to orange along the line between day and night
    vec3 color = mix(vec3(1.0, 0.45, 0.2), vec3(0.35, 0.6, 1.0), smoothstep(0.0, 0.45, dot(vNormal, sun)));
    gl_FragColor = vec4(color * edge * day * 1.6, 1.0);
  }
`

/**
 * The planet below the station, with its own clouds and a glow of air round its edge. It
 * sits where the planet's centre is from Dragon, which stays at the middle of the scene.
 */
export function Planet() {
  const group = useRef<Group>(null)
  const cloudLayer = useRef<Mesh>(null)
  const { groundMap, cloudMap } = useMemo(() => {
    planetMaps ??= new PlanetMaps()
    return planetMaps.finish()
  }, [])
  const air = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: AIR_VERTEX,
        fragmentShader: AIR_FRAGMENT,
        uniforms: { sun: { value: SUN_DIRECTION } },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending
      }),
    []
  )
  useFrame((_, delta) => {
    group.current?.position.copy(game.space.position).negate()
    // The clouds drift slowly over the ground
    if (cloudLayer.current) cloudLayer.current.rotation.y += delta * 0.00002
  })
  return (
    <group ref={group}>
      <mesh>
        <sphereGeometry args={[PLANET_RADIUS, 192, 96]} />
        <meshStandardMaterial map={groundMap} roughness={0.85} />
      </mesh>
      <mesh ref={cloudLayer}>
        <sphereGeometry args={[PLANET_RADIUS + CLOUD_HEIGHT, 192, 96]} />
        <meshStandardMaterial map={cloudMap} transparent depthWrite={false} roughness={1} />
      </mesh>
      <mesh material={air}>
        <sphereGeometry args={[PLANET_RADIUS + AIR_HEIGHT, 192, 96]} />
      </mesh>
    </group>
  )
}

/** Stars all round, and the sun, far beyond the planet so it hides those behind it. */
export function Sky() {
  const stars = useMemo(() => {
    const positions = new Float32Array(STAR_COUNT * 3)
    const colors = new Float32Array(STAR_COUNT * 3)
    for (let i = 0; i < STAR_COUNT; i++) {
      // Evenly over the sphere, brighter stars rarer
      const y = hash(i, 1, 7) * 2 - 1
      const angle = hash(i, 2, 7) * Math.PI * 2
      const across = Math.sqrt(1 - y * y)
      positions.set(
        [across * Math.cos(angle), y, across * Math.sin(angle)].map(v => v * SKY_DISTANCE),
        i * 3
      )
      const bright = 0.25 + hash(i, 3, 7) ** 3 * 0.9
      const warm = hash(i, 4, 7) * 0.15
      colors.set([bright, bright - warm * 0.3, bright - warm], i * 3)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('color', new BufferAttribute(colors, 3))
    return geometry
  }, [])
  const sun = useMemo(() => SUN_DIRECTION.clone().multiplyScalar(SKY_DISTANCE), [])
  return (
    <>
      <points geometry={stars}>
        <pointsMaterial size={1.6} sizeAttenuation={false} vertexColors toneMapped={false} />
      </points>
      <mesh position={sun}>
        <sphereGeometry args={[SUN_RADIUS, 24, 12]} />
        <meshBasicMaterial color={[12, 11, 9]} toneMapped={false} />
      </mesh>
    </>
  )
}

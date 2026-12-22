import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshLambertMaterial,
  ShaderMaterial,
  Vector3
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { game } from '../game/game'
import { cloudLight, fogUniform, HAZE_GLSL, horizon } from './atmosphere'
import { useDisposal } from './dispose'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from './logDepth'

/** An airliner passing high over the islands on its way somewhere else. Heading in radians. */
type Overflight = { x: number; z: number; altitude: number; heading: number; offset: number }

// Only the trails show from the ground, so each jet is a plain outline
const OVERFLIGHTS: Overflight[] = [
  { x: -4000, z: 3000, altitude: 10_400, heading: 1.05, offset: 0.55 },
  { x: 9000, z: -6000, altitude: 11_300, heading: 3.9, offset: 0.2 },
  { x: -2000, z: -15_000, altitude: 9800, heading: 5.2, offset: 0.8 }
]
const CRUISE = 235
// Length of each jet's straight path over the map, and of the trail behind it, in metres
const PATH = 130_000
const TRAIL = 21_000

const TRAIL_VERTEX = /* glsl */ `
  uniform vec3 head;
  uniform vec3 course;
  varying vec2 vPlace;
  varying float vDistance;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    // x runs down the trail and y across it. The trail spreads as it ages.
    vec3 point = head - course * (60.0 + position.x * ${TRAIL.toFixed(1)});
    vec3 toCamera = cameraPosition - point;
    vDistance = length(toCamera);
    float width = max(14.0 + 170.0 * pow(position.x, 0.7), vDistance * 0.0012);
    point += normalize(cross(course, toCamera)) * position.y * width;
    vPlace = position.xy;
    gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.0);
    ${LOG_DEPTH_VERTEX}
  }
`
const TRAIL_FRAGMENT = /* glsl */ `
  uniform vec3 daylight;
  uniform vec3 horizonColor;
  uniform float fogDensity;
  varying vec2 vPlace;
  varying float vDistance;
  ${HAZE_GLSL}
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    float across = abs(vPlace.y) * 2.0;
    // Two lines close behind the engines, which merge into one
    float twin = exp(-pow((across - 0.5) * 4.5, 2.0));
    float whole = 1.0 - across * across;
    float shape = mix(twin, whole, smoothstep(0.0, 0.16, vPlace.x));
    float alpha = shape * smoothstep(0.0, 0.004, vPlace.x) * pow(max(1.0 - vPlace.x, 0.0), 1.4) * 0.8;
    // Haze thins with height, so a high trail shows through more of it
    gl_FragColor = vec4(applyHaze(daylight * 1.15, vDistance * 0.45), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function trailGeometry() {
  const steps = 40
  const places = new Float32Array((steps + 1) * 6)
  const index: number[] = []
  for (let i = 0; i <= steps; i++) {
    // Closer together near the jet, where the trail changes fastest
    const along = (i / steps) ** 2
    places.set([along, -0.5, 0, along, 0.5, 0], i * 6)
    if (i < steps) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(places, 3))
  geometry.setIndex(index)
  return geometry
}

/** Airliners far overhead, drawing long white trails across the sky. */
export function Overflights() {
  const jets = useMemo(() => {
    const trail = trailGeometry()
    const body = mergeGeometries([
      new CylinderGeometry(3, 2.4, 64, 8).rotateX(Math.PI / 2),
      new BoxGeometry(60, 0.8, 7).translate(0, -1, 2),
      new BoxGeometry(22, 0.6, 5).translate(0, 1, 28)
    ])
    const paint = new MeshLambertMaterial({ color: '#dfe5ea' })
    return OVERFLIGHTS.map(flight => {
      const course = new Vector3(Math.sin(flight.heading), 0, -Math.cos(flight.heading))
      const material = new ShaderMaterial({
        uniforms: {
          head: { value: new Vector3() },
          course: { value: course },
          daylight: cloudLight,
          horizonColor: { value: horizon },
          fogDensity: fogUniform
        },
        vertexShader: TRAIL_VERTEX,
        fragmentShader: TRAIL_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: DoubleSide
      })
      const ribbon = new Mesh(trail, material)
      ribbon.frustumCulled = false
      ribbon.renderOrder = 1.5
      const jet = new Mesh(body, paint)
      jet.rotation.y = -flight.heading
      return { flight, course, ribbon, jet, material }
    })
  }, [])
  useFrame(() => {
    for (const { flight, course, jet, material } of jets) {
      const flown = (game.sceneryTime * CRUISE + flight.offset * PATH) % PATH
      jet.position
        .set(flight.x, flight.altitude, flight.z)
        .addScaledVector(course, flown - PATH / 2)
      material.uniforms.head.value.copy(jet.position)
    }
  })
  useDisposal(jets.flatMap(({ ribbon, jet }) => [ribbon, jet]))
  return jets.map(({ jet, ribbon }) => (
    <group key={jet.uuid}>
      <primitive object={jet} />
      <primitive object={ribbon} />
    </group>
  ))
}

const CONE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec2 vPlace;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vec4 eye = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vView = -eye.xyz;
    vPlace = uv;
    gl_Position = projectionMatrix * eye;
    ${LOG_DEPTH_VERTEX}
  }
`
const CONE_FRAGMENT = /* glsl */ `
  uniform vec3 daylight;
  uniform float strength;
  uniform float time;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec2 vPlace;
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    // Thickest where you look along the sheet of mist, and torn at its trailing edge
    float edge = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
    float torn = sin(vPlace.x * 75.0 + time * 31.0) * 0.5 + sin(vPlace.x * 144.0 - time * 47.0) * 0.5;
    float back = 1.0 - vPlace.y;
    float along = smoothstep(0.0, 0.25, back) * (1.0 - smoothstep(0.55 + torn * 0.08, 1.0, back));
    gl_FragColor = vec4(daylight * 1.1, along * strength * (0.16 + 0.6 * edge * edge));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
// The cone shows this close to the speed of sound, and in the damp air below this height
const CONE_MACH = 0.045
const DAMP_AIR = 7000

/** The cone of mist that flashes around a jet as it passes the speed of sound. */
export function VapourCone() {
  const cone = useMemo(() => {
    const material = new ShaderMaterial({
      uniforms: { daylight: cloudLight, strength: { value: 0 }, time: { value: 0 } },
      vertexShader: CONE_VERTEX,
      fragmentShader: CONE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: DoubleSide
    })
    // One metre long and wide, opening toward the tail
    const shape = new CylinderGeometry(0.16, 0.5, 0.5, 48, 1, true).rotateX(-Math.PI / 2)
    const mesh = new Mesh(shape, material)
    mesh.renderOrder = 3
    mesh.visible = false
    return mesh
  }, [])
  useDisposal(cone)
  useFrame(({ clock }) => {
    const { sim, wreck } = game
    const near = Math.exp(-(((sim.mach - 0.99) / CONE_MACH) ** 2))
    const damp = 1 - Math.min(1, Math.max(0, sim.position.y / DAMP_AIR - 0.4) / 0.6)
    const strength = near * damp
    cone.visible = strength > 0.02 && !wreck.active && !sim.onGround
    if (!cone.visible) return
    cone.position.copy(sim.position)
    cone.quaternion.copy(sim.orientation)
    cone.scale.setScalar(sim.spec.wingSpan * 1.15)
    cone.material.uniforms.strength.value = strength
    cone.material.uniforms.time.value = clock.elapsedTime
  })
  return <primitive object={cone} />
}

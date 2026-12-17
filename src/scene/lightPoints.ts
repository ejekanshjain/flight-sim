import { BufferAttribute, BufferGeometry, ShaderMaterial, Vector2 } from 'three'
import { fogUniform, nightUniform } from './atmosphere'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from './logDepth'

/** Pixels per metre at 1 m from the camera. The scene updates it every frame. */
export const pointScale = { value: 800 }

const VERTEX = /* glsl */ `
  attribute vec3 color;
  // Which way a light shines, or zero for one seen from all round, and how strong it is
  attribute vec4 aim;
  uniform float scale;
  uniform float size;
  uniform float night;
  uniform float carry;
  uniform float fogDensity;
  varying vec3 vColor;
  varying float vFade;
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vec4 eye = modelViewMatrix * vec4(position, 1.0);
    float distance = -eye.z;
    vColor = color;
    // Lights stay a few pixels wide far away, and glare bigger in the dark
    float glare = 1.0 + night * 0.9;
    float natural = size * aim.w * glare * scale / max(distance, 1.0);
    #ifdef BOLD
      gl_PointSize = clamp(natural, 2.2 + night * 2.3, 12.0 + night * 9.0);
    #else
      gl_PointSize = clamp(natural, 3.0 + night, 14.0 + night * 10.0);
    #endif
    // Lights shine through haze further than the ground they stand on
    float haze = exp(-fogDensity * fogDensity * distance * distance * 0.35);
    vFade = (1.0 - smoothstep(16000.0, 24000.0, distance)) * haze;
    // By day a light smaller than its dot fades instead of being drawn oversized, so rows of
    // distant lights do not sparkle as the view moves. At night they stay bright points.
    float coverage = clamp(natural / gl_PointSize, 0.0, 1.0);
    // At night a far light keeps this share of its brightness, so runway lights outshine the
    // town and taxiway lights around them from a long way off
    float far = mix(coverage, 1.0, carry);
    #ifdef BOLD
      // High-intensity lights carry further by day
      vFade *= mix(coverage * 0.8, far, night);
    #else
      vFade *= mix(coverage * coverage, far, night);
    #endif
    // A light with a beam shows only from in front of it
    if (dot(aim.xyz, aim.xyz) > 0.0) {
      vFade *= smoothstep(-0.02, 0.22, dot(normalize(cameraPosition - position), aim.xyz));
    }
    #ifdef NIGHT_ONLY
      vFade *= night;
    #endif
    gl_Position = projectionMatrix * eye;
    ${LOG_DEPTH_VERTEX}
  }
`

const FRAGMENT = /* glsl */ `
  uniform float night;
  uniform vec2 shine;
  varying vec3 vColor;
  varying float vFade;
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    float d = length(gl_PointCoord - 0.5);
    // A bright core, and at night a soft halo around it
    float core = smoothstep(0.5, 0.1, d);
    float halo = smoothstep(0.5, 0.0, d) * 0.55;
    // Black marks a light that is off, so it is not drawn
    float alpha = mix(core, max(smoothstep(0.22, 0.08, d), halo), night) * vFade * step(0.01, vColor.r + vColor.g + vColor.b);
    if (alpha < 0.02) discard;
    vec3 lamp = mix(vColor, vec3(1.0), smoothstep(0.25, 0.0, d) * 0.6);
    // Above 1, the glow pass makes a light shine
    lamp *= mix(shine.x, shine.y, night);
    gl_FragColor = vec4(lamp, alpha);
  }
`

/** How a light carries: see `lightMaterial`. */
type LightOptions = {
  /** A high-intensity light, such as a runway light, which shows from further off by day. */
  bold?: boolean
  /** Share of its brightness the light keeps at night once it is too far to fill its dot. */
  carry?: number
  /** Brightness by day and by night. Above 1 the light glows when the glow setting is on. */
  shine?: [day: number, night: number]
}

/**
 * Point sprite material for small lights that keep a minimum size on screen.
 * `size` is the light's glare in metres. Night-only lights fade out by day.
 */
export function lightMaterial(size = 0.9, nightOnly = false, options: LightOptions = {}) {
  const { bold = false, carry = 1, shine = [1, 1] } = options
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      scale: pointScale,
      size: { value: size },
      night: nightUniform,
      carry: { value: carry },
      shine: { value: new Vector2(...shine) },
      fogDensity: fogUniform
    },
    defines: { ...(nightOnly ? { NIGHT_ONLY: '' } : {}), ...(bold ? { BOLD: '' } : {}) },
    transparent: true,
    depthWrite: false
  })
}

export type Rgb = [number, number, number]
export type Light = {
  x: number
  y: number
  z: number
  color: Rgb
  /** The way the light shines, as a unit vector. Without one it shows from all round. */
  aim?: [number, number, number]
  /** How strong the light is, as a multiple of the material's size. */
  power?: number
}

/** Geometry holding one point per light, with its colour, beam, and strength. */
export function pointsGeometry(lights: Light[]) {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(lights.flatMap(light => [light.x, light.y, light.z])), 3)
  )
  geometry.setAttribute(
    'color',
    new BufferAttribute(new Float32Array(lights.flatMap(light => light.color)), 3)
  )
  geometry.setAttribute(
    'aim',
    new BufferAttribute(
      new Float32Array(lights.flatMap(light => [...(light.aim ?? [0, 0, 0]), light.power ?? 1])),
      4
    )
  )
  return geometry
}

import {
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  ShaderMaterial,
  Vector2
} from 'three'
import {
  cloudLight,
  fogUniform,
  HAZE_GLSL,
  horizon,
  SUN_DIRECTION,
  sunColor,
  sunGlow
} from './atmosphere'
import {
  LOG_DEPTH_FRAGMENT,
  LOG_DEPTH_FRAGMENT_PARS,
  LOG_DEPTH_VERTEX,
  LOG_DEPTH_VERTEX_PARS
} from './logDepth'
import { puffTexture } from './textures'

const VERTEX = /* glsl */ `
  attribute vec3 center;
  // size in metres, rotation in radians, opacity, 1 for glowing sprites
  attribute vec4 info;
  attribute vec3 tint;
  varying vec2 vUv;
  varying vec3 vTint;
  varying float vAlpha;
  varying float vGlow;
  varying float vDistance;
  // The haze over a sprite, the same all across it: the share of its colour that gets
  // through, and the colour the haze adds
  varying float vClear;
  varying vec3 vHaze;
  uniform vec3 horizonColor;
  uniform float fogDensity;
  ${HAZE_GLSL}
  #ifdef CLOUD_LIGHT
    // Which way the puff lies from the middle of its cloud, and the height of the cloud's base
    attribute vec4 outward;
    // Metres this corner stands above the flat base
    varying float vAbove;
    uniform vec3 sunDirection;
    varying float vToward;
    // The sun from the sprite's own axes, and how far the puff is on the cloud's sunny side
    varying vec3 vSun;
    varying float vSunSide;
  #endif
  ${LOG_DEPTH_VERTEX_PARS}
  void main() {
    vec4 eye = viewMatrix * vec4(center, 1.0);
    float c = cos(info.y);
    float s = sin(info.y);
    vec2 corner = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
    #ifdef CLOUD_LIGHT
      vToward = pow(max(dot(normalize(center - cameraPosition), sunDirection), 0.0), 7.0);
      vec3 sunEye = (viewMatrix * vec4(sunDirection, 0.0)).xyz;
      vSun = vec3(sunEye.x * c + sunEye.y * s, sunEye.y * c - sunEye.x * s, sunEye.z);
      vSunSide = dot(outward.xyz, sunDirection);
      vAbove = center.y - outward.w + info.x * (corner.x * viewMatrix[1][0] + corner.y * viewMatrix[1][1]);
    #endif
    eye.xy += corner * info.x;
    vUv = position.xy + 0.5;
    vTint = tint;
    vAlpha = info.z;
    vGlow = info.w;
    vDistance = -eye.z;
    vHaze = applyHaze(vec3(0.0), vDistance);
    vClear = applyHaze(vec3(1.0), vDistance).g - vHaze.g;
    gl_Position = projectionMatrix * eye;
    ${LOG_DEPTH_VERTEX}
  }
`

const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 daylight;
  uniform vec2 nearFade;
  uniform float strength;
  varying vec2 vUv;
  varying vec3 vTint;
  varying float vAlpha;
  varying float vGlow;
  varying float vDistance;
  varying float vClear;
  varying vec3 vHaze;
  #ifdef CLOUD_LIGHT
    uniform vec3 sunColor;
    uniform vec3 sunGlow;
    varying float vToward;
    varying vec3 vSun;
    varying float vSunSide;
    varying float vAbove;
  #endif
  ${LOG_DEPTH_FRAGMENT_PARS}
  void main() {
    ${LOG_DEPTH_FRAGMENT}
    vec4 puff = texture2D(map, vUv);
    float alpha = puff.a * vAlpha * strength * smoothstep(nearFade.x, nearFade.y, vDistance);
    #ifdef CLOUD_LIGHT
      // The air below the base is too warm for cloud, so every puff ends there in a ragged floor
      alpha *= smoothstep(-45.0, 40.0, vAbove + (puff.b - 0.7) * 60.0);
    #endif
    if (alpha < 0.004) discard;
    // Clouds and smoke take the colour of the daylight; fire and flashes make their own
    vec3 lit = vTint * daylight;
    #ifdef CLOUD_LIGHT
      // Puffs high in a cloud are tinted brighter, so the tint tells the top from the base
      float top = clamp((vTint.g - 0.5) / 0.6, 0.0, 1.0);
      // The puff's own surface, and the side of the cloud it is on, turn to or from the sun
      vec2 slope = puff.rg * 2.0 - 1.0;
      float facing = dot(vec3(slope, sqrt(max(0.0, 1.0 - dot(slope, slope)))), vSun);
      float sunny = clamp(0.34 + facing * 0.4 + vSunSide * 0.32 + (top - 0.5) * 0.45, 0.0, 1.0);
      sunny *= sunny * (3.0 - 2.0 * sunny);
      // Shade takes the blue of the sky, deepest in the folds, and the sunny side a touch of
      // the sun's own colour
      lit = daylight * mix(vec3(0.46, 0.55, 0.7) * mix(0.8, 1.12, top), vec3(1.2, 1.17, 1.11), sunny);
      lit *= mix(mix(0.72, 0.9, sunny), 1.0, puff.b);
      lit += sunGlow * (0.12 + 0.95 * sunny);
      // Silver lining: thin edges glow when the cloud stands between the camera and the sun
      lit += sunColor * daylight * vToward * (0.2 + 0.3 * (1.0 - puff.a)) * 0.6;
    #endif
    gl_FragColor = vec4(mix(lit * vClear + vHaze, vTint, vGlow), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Premultiplied output: glowing sprites add light and only half hide what is behind them
    gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - 0.3 * vGlow));
  }
`

// Corner of the octagon from its middle, as a share of the texture's width. Its flat sides
// then clear the blob, which reaches 0.453 of the width.
const SPRITE_REACH = 0.495

/** Per-sprite data for a set of camera-facing sprites. Fill the arrays, then flag them. */
export type Billboards = {
  geometry: InstancedBufferGeometry
  /** x, y, z per sprite. */
  center: InstancedBufferAttribute
  /** size, rotation, opacity, glow per sprite. */
  info: InstancedBufferAttribute
  /** Linear r, g, b per sprite. */
  tint: InstancedBufferAttribute
}

/** Creates buffers for up to `capacity` soft sprites that always face the camera. */
export function makeBillboards(capacity: number, dynamic: boolean): Billboards {
  const geometry = new InstancedBufferGeometry()
  // An octagon around the blob, which leaves out the empty corners of its texture. Clouds
  // overlap many deep, so a third less area to fill is a third less work.
  const corners = new Float32Array(24)
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * Math.PI) / 4
    corners.set([Math.cos(angle) * SPRITE_REACH, Math.sin(angle) * SPRITE_REACH, 0], i * 3)
  }
  geometry.setAttribute('position', new BufferAttribute(corners, 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7])
  const center = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  const info = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  const tint = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  if (dynamic) for (const attribute of [center, info, tint]) attribute.setUsage(DynamicDrawUsage)
  geometry.setAttribute('center', center)
  geometry.setAttribute('info', info)
  geometry.setAttribute('tint', tint)
  geometry.instanceCount = dynamic ? 0 : capacity
  return { geometry, center, info, tint }
}

/**
 * Material for billboards. Sprites fade out between `fadeFrom` and `fadeTo` metres from the
 * camera. `sunlit` lights them as clouds, with the sun's colour.
 */
export function billboardMaterial(fadeFrom: number, fadeTo: number, sunlit = false) {
  return new ShaderMaterial({
    uniforms: {
      map: { value: puffTexture() },
      horizonColor: { value: horizon },
      fogDensity: fogUniform,
      daylight: cloudLight,
      nearFade: { value: new Vector2(fadeFrom, fadeTo) },
      strength: { value: 1 },
      sunDirection: { value: SUN_DIRECTION },
      sunColor: { value: sunColor },
      sunGlow: { value: sunGlow }
    },
    // Sunlit clouds take the sun's colour: warm tops, darker bases, and bright edges
    defines: sunlit ? { CLOUD_LIGHT: '' } : {},
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false
  })
}

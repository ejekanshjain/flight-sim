import { Color, ShaderChunk, Vector3 } from 'three'

/**
 * Sky, haze, and light shared by every shader so they agree at the horizon.
 * The environment updates these objects in place each frame for the time of day and the
 * weather, so every material that holds them follows without rebuilding.
 */
export const HORIZON_COLOR = '#bfd3e2'
export const ZENITH_COLOR = '#2f6fc0'
export const SUN_COLOR = '#fff1d6'
/** Clear-day haze. Weather and cloud raise it. */
export const FOG_DENSITY = 0.000046

export const horizon = new Color(HORIZON_COLOR)
export const zenith = new Color(ZENITH_COLOR)
/** Light from the sun, or from the moon at night. */
export const sunColor = new Color(SUN_COLOR)
/** Direction toward the sun, or toward the moon at night. */
export const SUN_DIRECTION = new Vector3(0.45, 0.62, 0.43).normalize()
/** Warm glow low in the sky around the sun at sunrise and sunset. */
export const sunGlow = new Color(0, 0, 0)

/** Shared uniforms: pass these objects straight into a material's uniforms. */
export const fogUniform = { value: FOG_DENSITY }
/** 1 at night, 0 by day. Lights grow and windows glow with it. */
export const nightUniform = { value: 0 }
/** 1 under a clear sky. 0 in fog or under an overcast, which hide the sun, moon, and stars. */
export const clearSkyUniform = { value: 1 }
/** Brightness of unlit sprites and water, 1 at midday. */
export const lightLevel = { value: 1 }
/** Colour of daylight on clouds and smoke: white at midday, warm at sunset, dim at night. */
export const cloudLight = { value: new Color(1, 1, 1) }
/**
 * Share of the light from all round that reaches ground far from the camera. It is under 1
 * only while an airport's floodlights light the things close by.
 */
export const farGroundLight = { value: 1 }
/** How dark fair-weather clouds make the ground under them, 0 to 1. */
export const cloudShadow = { value: 0 }

/** GLSL: sky colour for a view direction. Needs `horizonColor` and `zenithColor` uniforms. */
export const SKY_GLSL = /* glsl */ `
  vec3 skyColor(vec3 direction) {
    float up = clamp(direction.y, 0.0, 1.0);
    // The blue deepens fast above the horizon, then darkens slowly toward the zenith
    vec3 color = mix(horizonColor, zenithColor, pow(up, 0.46));
    color *= mix(vec3(1.0), vec3(0.7, 0.76, 0.86), up * up);
    // A pale band of haze sits on the horizon and thins quickly with height
    return mix(color, horizonColor * 1.04, exp(-up * 9.0) * 0.6);
  }
`

/**
 * GLSL statements that fade `color` into the haze over `distance` metres. Clear air first
 * lends distant ground a blue cast, as it does on a fine day, then the haze closes in.
 * Fog and rain are too thick for the blue to show.
 */
export const hazeBlend = (color: string, distance: string, hazeColor: string) => /* glsl */ `
  // At the rim of a surface seen edge-on, the distance handed to a pixel can come out
  // hugely negative. Its size keeps the result finite there.
  float hazeReach = abs(${distance});
  float hazeShare = 1.0 - exp(-fogDensity * fogDensity * hazeReach * hazeReach);
  float clearAir = clamp(1.4 - fogDensity * 7000.0, 0.0, 1.0);
  float airLight = (1.0 - exp(-hazeReach * fogDensity * 0.9)) * clearAir * 0.34;
  vec3 airColor = dot(${hazeColor}, vec3(0.3, 0.55, 0.15)) * vec3(0.56, 0.76, 1.1);
  ${color} = mix(mix(${color}, airColor, airLight), ${hazeColor}, hazeShare);
`

/**
 * GLSL: the colour of the haze along a view direction. Toward the sun it takes the sun's own
 * light, as the sky just above the horizon does, so land and sea melt into a sunset. Needs
 * `sunGlow` and `sunDirection` uniforms.
 */
export const SUNLIT_HAZE_GLSL = /* glsl */ `
  vec3 sunlitHaze(vec3 haze, vec3 direction) {
    float sun = max(dot(direction, sunDirection), 0.0);
    float near = sun * sun * sun;
    return haze * (1.0 + near * near * 0.14) + sunGlow * (near * 1.7 + 0.2);
  }
`

/** GLSL: blends a colour into the haze by distance, matching the scene fog. */
export const HAZE_GLSL = /* glsl */ `
  vec3 applyHaze(vec3 color, float distance) {
    ${hazeBlend('color', 'distance', 'horizonColor')}
    return color;
  }
`

// Every built-in material fades into the same haze as the custom shaders above
ShaderChunk.fog_fragment = /* glsl */ `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      ${hazeBlend('gl_FragColor.rgb', 'vFogDepth', 'fogColor')}
    #else
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth));
    #endif
  #endif
`

/** Changes a piece of one of the renderer's own shaders, or fails loudly if it has moved on. */
function patchChunk(name: keyof typeof ShaderChunk, from: string, to: string) {
  if (!ShaderChunk[name].includes(from)) {
    throw new Error(`The renderer's ${name} shader has changed, so its lighting cannot be sped up`)
  }
  ShaderChunk[name] = ShaderChunk[name].replace(from, to)
}

// The landing light and the flash of an explosion are off nearly always, yet the renderer
// works out how every pixel would reflect them. These skip a lamp that does not reach.
for (const light of ['pointLight', 'spotLight']) {
  const info = `get${light[0].toUpperCase()}${light.slice(1)}Info( ${light}, geometryPosition, directLight );`
  const [before, after] = ShaderChunk.lights_fragment_begin.split(info)
  if (after === undefined) throw new Error(`The renderer no longer lights with ${light} this way`)
  const shine = after.replace(
    'RE_Direct( directLight',
    'if ( directLight.visible ) RE_Direct( directLight'
  )
  ShaderChunk.lights_fragment_begin = before + info + shine
}
// Likewise the mirror image of the sky, on materials that do not mirror one
patchChunk(
  'lights_fragment_end',
  '#if defined( RE_IndirectSpecular )',
  '#if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )'
)

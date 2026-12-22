import { type Material, ShaderChunk } from 'three'
import { WORLD_SIZE } from '../world/island'
import { cloudShadow, SUN_DIRECTION } from './atmosphere'
import { cloudMap } from './textures'

// Height in metres of the middle of a typical cloud, which its shadow falls from
const CLOUD_HEIGHT = 2000

/** Uniforms that `CLOUD_SHADE_GLSL` reads. */
export const cloudShadeUniforms = {
  cloudMap: { value: cloudMap },
  cloudShadow,
  cloudSun: { value: SUN_DIRECTION }
}

/** GLSL: the share of sunlight that reaches a point in the world past the clouds. */
export const CLOUD_SHADE_GLSL = /* glsl */ `
  uniform sampler2D cloudMap;
  uniform float cloudShadow;
  uniform vec3 cloudSun;
  float cloudShade(vec3 place) {
    vec2 above = place.xz + cloudSun.xz / max(cloudSun.y, 0.08) * (${CLOUD_HEIGHT.toFixed(1)} - place.y);
    return 1.0 - cloudShadow * texture2D(cloudMap, above / ${WORLD_SIZE.toFixed(1)} + 0.5).r;
  }
`

const LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  `getDirectionalLightInfo( directionalLight, directLight );
    directLight.color *= CLOUD_SHADE;`
)
if (LIGHTS === ShaderChunk.lights_fragment_begin) {
  throw new Error('The light shader has changed, so clouds cannot shade the ground')
}

// The corner's place in the world, for single meshes and for forests of copies alike
const PLACE = /* glsl */ `
  #include <project_vertex>
  vec4 shadePlace = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    shadePlace = instanceMatrix * shadePlace;
  #endif
  shadePlace = modelMatrix * shadePlace;
`

/**
 * Lets the shadows of fair-weather clouds fall on a lit material. Broad surfaces look the
 * shadow up for each pixel. `small` things, such as trees, do it once per corner, which
 * costs less.
 */
export function shadeByClouds<T extends Material>(material: T, small = false): T {
  const { onBeforeCompile, customProgramCacheKey } = material
  const key = customProgramCacheKey.call(material)
  const varying = small ? 'varying float vCloudShade;' : 'varying vec3 vShadePlace;'
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer)
    Object.assign(shader.uniforms, cloudShadeUniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${varying}\n${small ? CLOUD_SHADE_GLSL : ''}`
      )
      .replace(
        '#include <project_vertex>',
        PLACE +
          (small ? 'vCloudShade = cloudShade(shadePlace.xyz);' : 'vShadePlace = shadePlace.xyz;')
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${varying}\n${small ? '' : CLOUD_SHADE_GLSL}`
      )
      .replace(
        '#include <lights_fragment_begin>',
        LIGHTS.replace('CLOUD_SHADE', small ? 'vCloudShade' : 'cloudShade(vShadePlace)')
      )
  }
  material.customProgramCacheKey = () => `${key} cloud-shade ${small}`
  return material
}

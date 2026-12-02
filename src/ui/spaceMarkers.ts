import type { Camera } from 'three'
import { Vector3 } from 'three'

/**
 * Directions drawn as marks over the view in a spaceflight: where the nose points, the
 * pitch guide, along and against the motion, the planned burn, and the station. The screen
 * draws each mark and registers it here; the scene moves it after placing the camera.
 */
export type MarkerName = 'nose' | 'guide' | 'prograde' | 'retrograde' | 'burn' | 'station'

export const markers: Record<MarkerName, HTMLElement | null> = {
  nose: null,
  guide: null,
  prograde: null,
  retrograde: null,
  burn: null,
  station: null
}

const point = new Vector3()

/**
 * Moves a mark to where `direction` from the camera falls on the screen, in the scene's
 * axes, or hides it when null or behind the camera.
 */
export function placeMarker(
  name: MarkerName,
  camera: Camera,
  direction: Vector3 | null,
  width: number,
  height: number
) {
  const element = markers[name]
  if (!element) return
  if (!direction) {
    element.style.display = 'none'
    return
  }
  point.copy(direction).normalize().multiplyScalar(1000).add(camera.position)
  point.project(camera)
  if (point.z > 1 || Math.abs(point.x) > 1.2 || Math.abs(point.y) > 1.2) {
    element.style.display = 'none'
    return
  }
  element.style.display = ''
  element.style.transform = `translate(${((point.x + 1) / 2) * width}px, ${((1 - point.y) / 2) * height}px)`
}

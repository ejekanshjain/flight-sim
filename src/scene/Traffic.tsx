import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { Group, Matrix4, Mesh, MeshStandardMaterial } from 'three'
import { game } from '../game/game'
import type { OtherAircraft } from '../game/traffic'
import { finRoot, tailplaneHeight } from '../sim/aircraft'
import { airlinerParts } from './airliner'
import { nightUniform } from './atmosphere'
import { paintedParts, placedParts, strutGeometry, wheelGeometry } from './shapes'
import { still } from './still'

const DARK = '#1e2226'
const METAL = '#c9cdd2'
// Every part in one plain colour, on every aircraft, shares this material
const PAINTED = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1 })
// Beyond this many metres an airliner is smaller than a pixel, so it is not drawn
const RANGE = 25_000

/**
 * Builds a complete airliner for aircraft the player does not fly. Its parts are merged by
 * the paint they take, so the whole aircraft costs six draws: the fuselage, the wings, the
 * fin, the fans, everything in a plain colour, and the landing gear.
 */
function buildAirliner(craft: OtherAircraft) {
  const { shape } = craft
  const { wing, radius } = shape
  const parts = airlinerParts(shape, false)
  const { colours } = parts
  const aircraft = new Group()
  const add = (mesh: Mesh) => {
    mesh.castShadow = true
    aircraft.add(mesh)
    return mesh
  }
  const move = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z)
  add(
    new Mesh(
      placedParts([{ geometry: parts.fuselage.nose }, { geometry: parts.fuselage.body }]),
      parts.skin
    )
  )
  if (parts.hump && parts.humpSkin) add(new Mesh(parts.hump, parts.humpSkin))

  const plain: Parameters<typeof paintedParts>[0] = [
    { geometry: parts.fairing, color: wing.y > 0 ? colours.paint : colours.belly }
  ]
  const wings: Parameters<typeof placedParts>[0] = []
  const fans: Parameters<typeof placedParts>[0] = []
  parts.wings.forEach((geometry, side) => {
    const sign = side === 1 ? 1 : -1
    // The wing's own axes: tilted up by the dihedral, at the wing's height
    const panel = move(0, wing.y, 0).multiply(new Matrix4().makeRotationZ(wing.dihedral * sign))
    wings.push({ geometry, place: panel })
    const tip = parts.tips[side]
    if (tip && wing.fold) wings.push({ geometry: tip, place: panel })
    else if (tip) plain.push({ geometry: tip, color: colours.winglet, place: panel })
    const canoes = parts.canoes[side]
    if (canoes) plain.push({ geometry: canoes, color: '#b4b9be', place: panel })
    shape.engines.forEach(([x, z], k) => {
      const place = move(x * sign, shape.engineY, z)
      const { turbofan, turboprop } = parts
      if (turbofan) {
        plain.push(
          { geometry: turbofan.cowl, color: colours.cowl, place },
          { geometry: turbofan.lip, color: METAL, place },
          { geometry: turbofan.core, color: DARK, place },
          { geometry: parts.pylons[k], color: colours.paint, place }
        )
        fans.push({ geometry: turbofan.fan, place })
      }
      if (turboprop) {
        plain.push(
          { geometry: turboprop.nacelle, color: colours.cowl, place },
          { geometry: turboprop.spinner, color: colours.paint, place }
        )
      }
    })
  })
  const stabs = move(0, tailplaneHeight(shape), shape.tTail ? parts.finTipZ - parts.stabRootZ : 0)
  for (const geometry of parts.stabs) plain.push({ geometry, color: colours.paint, place: stabs })
  add(new Mesh(placedParts(wings), parts.wingSkin))
  add(new Mesh(paintedParts(plain), PAINTED))
  if (fans.length && parts.fanSkin) add(new Mesh(placedParts(fans), parts.fanSkin))
  if (!shape.twinTail) {
    add(new Mesh(parts.fin, parts.finSkin)).position.y = finRoot(shape) * 0.7 + radius * 0.75 * 0.5
  }

  // Legs and wheels, hidden once the aircraft has climbed away
  const tyre = craft.gearHeight * 0.17
  const legs: [number, number][] = [
    [0, shape.noseZ + (shape.tailZ - shape.noseZ) * 0.13],
    [-radius * 1.9, 1.1],
    [radius * 1.9, 1.1]
  ]
  const gear = add(
    new Mesh(
      paintedParts(
        legs.flatMap(([x, z]) => [
          {
            geometry: strutGeometry([x, 0, z], [x, -craft.gearHeight, z], tyre * 0.22),
            color: METAL
          },
          {
            geometry: wheelGeometry([x, -craft.gearHeight + tyre, z], tyre, tyre * 2),
            color: DARK
          }
        ])
      ),
      PAINTED
    )
  )
  // The parts keep their places on the aircraft, wherever it goes
  for (const part of aircraft.children) {
    part.updateMatrix()
    part.matrixAutoUpdate = false
  }
  return { craft, aircraft, gear, skin: parts.skin }
}

/** Draws the airliners that fly their own routes and the ones parked at the gates. */
export function TrafficAircraft() {
  const fleet = useMemo(
    () => [
      ...game.traffic.flying.map(craft => ({ ...buildAirliner(craft), parked: false })),
      ...game.traffic.parked.map(craft => {
        const built = buildAirliner(craft)
        built.aircraft.position.copy(craft.position)
        built.aircraft.quaternion.copy(craft.orientation)
        still(built.aircraft)
        return { ...built, parked: true }
      })
    ],
    []
  )
  useFrame(({ camera }) => {
    for (const { craft, aircraft, gear, skin, parked } of fleet) {
      aircraft.visible =
        craft.visible && craft.position.distanceToSquared(camera.position) < RANGE ** 2
      if (!aircraft.visible) continue
      skin.emissiveIntensity = nightUniform.value
      if (parked) continue
      aircraft.position.copy(craft.position)
      aircraft.quaternion.copy(craft.orientation)
      gear.visible = !craft.airborne
    }
  })
  return fleet.map(({ aircraft }) => <primitive key={aircraft.uuid} object={aircraft} />)
}

import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import { CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { game } from '../game/game'
import type { OtherAircraft } from '../game/traffic'
import { finRoot, tailplaneHeight } from '../sim/aircraft'
import { airlinerParts } from './airliner'

const QUARTER_TURN = Math.PI / 2
const DARK = new MeshStandardMaterial({ color: '#1e2226', roughness: 0.6 })
const METAL = new MeshStandardMaterial({ color: '#d6dade', roughness: 0.3, metalness: 0.8 })

/** Builds a complete airliner as one object, for aircraft the player does not fly. */
function buildAirliner(craft: OtherAircraft) {
  const { shape } = craft
  const { wing, radius } = shape
  const parts = airlinerParts(shape, false)
  const { colours } = parts
  const paint = new MeshStandardMaterial({ color: colours.paint, roughness: 0.4, metalness: 0.1 })
  const accent = new MeshStandardMaterial({ color: colours.winglet, roughness: 0.45 })
  const cowl = new MeshStandardMaterial({ color: colours.cowl, roughness: 0.4 })
  const belly = new MeshStandardMaterial({ color: colours.belly, roughness: 0.45 })
  const aircraft = new Group()
  const add = (mesh: Mesh, parent: Group = aircraft) => {
    mesh.castShadow = true
    parent.add(mesh)
    return mesh
  }
  add(new Mesh(parts.fuselage.nose, parts.skin))
  add(new Mesh(parts.fuselage.body, parts.skin))
  add(new Mesh(parts.fairing, wing.y > 0 ? paint : belly))
  if (parts.hump && parts.humpSkin) add(new Mesh(parts.hump, parts.humpSkin))

  parts.wings.forEach((geometry, side) => {
    const sign = side === 1 ? 1 : -1
    const panel = new Group()
    panel.position.y = wing.y
    panel.rotation.z = wing.dihedral * sign
    add(new Mesh(geometry, parts.wingSkin), panel)
    const tip = parts.tips[side]
    if (tip) add(new Mesh(tip, wing.fold ? parts.wingSkin : accent), panel)
    const canoes = parts.canoes[side]
    if (canoes) add(new Mesh(canoes, parts.wingSkin), panel)
    aircraft.add(panel)
    shape.engines.forEach(([x, z], k) => {
      const engine = new Group()
      engine.position.set(x * sign, shape.engineY, z)
      const { turbofan, turboprop } = parts
      if (turbofan && parts.fanSkin) {
        add(new Mesh(turbofan.cowl, cowl), engine)
        add(new Mesh(turbofan.lip, METAL), engine)
        add(new Mesh(turbofan.fan, parts.fanSkin), engine)
        add(new Mesh(turbofan.core, DARK), engine)
        add(new Mesh(parts.pylons[k], paint), engine)
      }
      if (turboprop) {
        add(new Mesh(turboprop.nacelle, cowl), engine)
        add(new Mesh(turboprop.spinner, paint), engine)
      }
      aircraft.add(engine)
    })
  })

  const stabs = new Group()
  stabs.position.y = tailplaneHeight(shape)
  if (shape.tTail) stabs.position.z = parts.finTipZ - parts.stabRootZ
  for (const geometry of parts.stabs) add(new Mesh(geometry, paint), stabs)
  aircraft.add(stabs)
  if (!shape.twinTail) {
    add(new Mesh(parts.fin, parts.finSkin)).position.y = finRoot(shape) * 0.7 + radius * 0.75 * 0.5
  }

  // Legs and wheels, hidden once the aircraft has climbed away
  const gear = new Group()
  const tyre = craft.gearHeight * 0.17
  const legs = [
    [0, shape.noseZ + (shape.tailZ - shape.noseZ) * 0.13],
    [-radius * 1.9, 1.1],
    [radius * 1.9, 1.1]
  ]
  for (const [x, z] of legs) {
    const strut = add(
      new Mesh(new CylinderGeometry(tyre * 0.22, tyre * 0.22, craft.gearHeight, 8), DARK),
      gear
    )
    strut.position.set(x, -craft.gearHeight / 2, z)
    const wheels = add(new Mesh(new CylinderGeometry(tyre, tyre, tyre * 2, 14), DARK), gear)
    wheels.rotation.z = QUARTER_TURN
    wheels.position.set(x, -craft.gearHeight + tyre, z)
  }
  aircraft.add(gear)
  return { craft, aircraft, gear }
}

/** Draws the airliners that fly their own routes and the ones parked at the gates. */
export function TrafficAircraft() {
  const fleet = useMemo(
    () => [...game.traffic.flying, ...game.traffic.parked].map(buildAirliner),
    []
  )
  useFrame(() => {
    for (const { craft, aircraft, gear } of fleet) {
      aircraft.visible = craft.visible
      aircraft.position.copy(craft.position)
      aircraft.quaternion.copy(craft.orientation)
      gear.visible = !craft.airborne
    }
  })
  return fleet.map(({ aircraft }) => <primitive key={aircraft.uuid} object={aircraft} />)
}

import type { ReactNode } from 'react'
import type { Object3D } from 'three'

/**
 * Marks an object that never moves, with everything in it. The renderer otherwise works out
 * the place of everything in the scene again for every frame, drawn or not.
 */
export function still<T extends Object3D>(object: T): T {
  object.updateMatrixWorld(true)
  object.updateMatrixWorld = nothing
  return object
}

const nothing = () => {}

/** Holds objects marked `still`, so the renderer does not even look through them. */
export function Still({ children }: { children: ReactNode }) {
  return (
    <group
      ref={group => {
        if (group) group.updateMatrixWorld = nothing
      }}
    >
      {children}
    </group>
  )
}

import { h, type ComponentChildren, type VNode } from 'preact'
import htm from 'htm'

/** Tagged template that produces preact elements (JSX-free rendering). */
export const html = htm.bind(h)

export type { ComponentChildren, VNode }

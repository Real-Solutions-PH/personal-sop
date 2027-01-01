import { createContext } from "react"
// Owned by the signed-in layout. Switching tabs keeps drafts, signing out
// releases them. They never enter persistent storage, exports or sync.
export type Draft = {
  text: string
  hint?: string
  photos: string[]
  spoken: boolean
}
export const Drafts = createContext<Map<string, Draft> | null>(null)

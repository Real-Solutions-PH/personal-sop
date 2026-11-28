import { useLocalSearchParams } from "expo-router"
import { SharedWithMeScreen } from "@/prototype/screens/invite"
export default function Page() {
  const p = useLocalSearchParams<{ id: string }>()
  return <SharedWithMeScreen shareId={p.id} />
}

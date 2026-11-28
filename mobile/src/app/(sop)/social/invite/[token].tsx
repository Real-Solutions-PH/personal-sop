import { useLocalSearchParams } from "expo-router"
import { InviteScreen } from "@/prototype/screens/invite"
export default function Page() {
  const p = useLocalSearchParams<{ token: string }>()
  return <InviteScreen token={p.token} />
}

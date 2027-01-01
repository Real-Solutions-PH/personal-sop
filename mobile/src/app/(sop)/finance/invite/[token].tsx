import { useLocalSearchParams } from "expo-router"
import { InviteScreen } from "@/prototype/screens/invite"
// Kept for links opened before the accept screen moved to /social/invite.
export default function Page() {
  const p = useLocalSearchParams<{ token: string }>()
  return <InviteScreen finance token={p.token} />
}

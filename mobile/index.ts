import "expo-router/entry"
import { registerHandOverTask } from "./src/live/background-hand-over"
import { registerRunTask } from "./src/prototype/run-tracker"
import { registerSurfacesHeadless } from "./src/surfaces/headless"

registerSurfacesHeadless()
registerRunTask()
registerHandOverTask()

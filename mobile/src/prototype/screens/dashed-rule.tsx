// A dashed horizontal line across a chart (a goal, a limit, a target), drawn
// in SVG so the dashes show on every platform and a bar reaching it can be
// seen through the gaps.
import { View } from "react-native"
import Svg, { Line } from "react-native-svg"

export function DashedRule({
  bottom,
  color,
  width = 1.5,
  testID,
}: {
  /** Distance from the chart's floor, in points. */
  bottom: number
  color: string
  width?: number
  testID?: string
}) {
  // Native SVG can round a sub-point viewport down to zero. Center the
  // stroke in a whole-point canvas so a fine line remains visible.
  const height = Math.max(2, Math.ceil(width))
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: bottom - height / 2,
        height,
      }}
    >
      <Svg width="100%" height={height}>
        <Line
          x1="0"
          y1={height / 2}
          x2="100%"
          y2={height / 2}
          stroke={color}
          strokeWidth={width}
          strokeDasharray="5 4"
        />
      </Svg>
    </View>
  )
}

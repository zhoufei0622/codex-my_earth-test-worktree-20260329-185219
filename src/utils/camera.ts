const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

export interface FlightHeights {
  pullbackHeight: number
  finalHeight: number
}

export const computeFlightHeights = (
  currentHeight: number,
  targetHeight: number,
): FlightHeights => {
  const safeCurrent = clamp(currentHeight, 8_000, 28_000_000)
  const safeTarget = clamp(targetHeight, 8_000, 400_000)

  const pullbackHeight = clamp(
    Math.max(safeCurrent * 0.68, safeTarget * 26),
    550_000,
    8_800_000,
  )

  return {
    pullbackHeight,
    finalHeight: safeTarget,
  }
}

export const easeExpoInOut = (t: number): number => {
  if (t === 0 || t === 1) {
    return t
  }

  if (t < 0.5) {
    return (2 ** (20 * t - 10)) / 2
  }

  return (2 - 2 ** (-20 * t + 10)) / 2
}


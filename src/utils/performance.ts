import type { PerformanceProfile } from '../types/earth'

interface RuntimeNavigator extends Navigator {
  deviceMemory?: number
}

export interface ResolvedPerformanceProfile {
  profile: Exclude<PerformanceProfile, 'auto'>
  resolutionScale: number
  shadows: boolean
  fxaa: boolean
  maxRenderTimeChange?: number
}

const SETTINGS: Record<Exclude<PerformanceProfile, 'auto'>, ResolvedPerformanceProfile> = {
  quality: {
    profile: 'quality',
    resolutionScale: 1,
    shadows: true,
    fxaa: true,
  },
  balanced: {
    profile: 'balanced',
    resolutionScale: 0.92,
    shadows: true,
    fxaa: true,
  },
  battery: {
    profile: 'battery',
    resolutionScale: 0.74,
    shadows: false,
    fxaa: true,
    maxRenderTimeChange: 0.25,
  },
}

export const detectAutoPerformanceProfile = (): Exclude<PerformanceProfile, 'auto'> => {
  const nav = navigator as RuntimeNavigator
  const cores = nav.hardwareConcurrency ?? 4
  const memory = nav.deviceMemory ?? 4
  const pixelDensity = window.devicePixelRatio ?? 1

  if (cores >= 10 && memory >= 8 && pixelDensity <= 2) {
    return 'quality'
  }

  if (cores <= 4 || memory <= 4 || pixelDensity > 2.1) {
    return 'battery'
  }

  return 'balanced'
}

export const resolvePerformanceProfile = (
  profile: PerformanceProfile,
): ResolvedPerformanceProfile => {
  if (profile === 'auto') {
    return SETTINGS[detectAutoPerformanceProfile()]
  }

  return SETTINGS[profile]
}


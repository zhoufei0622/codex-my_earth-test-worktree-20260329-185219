export type VisualMode = 'satellite' | 'political' | 'night' | 'terrain' | 'clean'

export type PerformanceProfile = 'auto' | 'quality' | 'balanced' | 'battery'

export interface LayerToggles {
  clouds: boolean
  atmosphere: boolean
  terrain: boolean
  labels: boolean
  buildings: boolean
  weather: boolean
  aurora: boolean
}

export interface TimeControl {
  mode: 'realtime' | 'manual'
  manualHourUTC: number
}

export interface CityPreset {
  id: string
  name: string
  country: string
  lon: number
  lat: number
  flyHeight: number
  pitch: number
  heading: number
  description: string
}

export interface SelectedLocation {
  label: string
  lon: number
  lat: number
  description?: string
}

export interface CapabilityStatus {
  tokenConfigured: boolean
  enhancedTerrainAvailable: boolean
  enhancedBuildingsAvailable: boolean
}


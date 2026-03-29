import type { CityPreset } from '../types/earth'

export const filterCities = (query: string, presets: CityPreset[]): CityPreset[] => {
  const normalized = query.trim().toLowerCase()

  if (!normalized) {
    return presets
  }

  return presets.filter((city) => {
    return (
      city.name.toLowerCase().includes(normalized) ||
      city.country.toLowerCase().includes(normalized)
    )
  })
}


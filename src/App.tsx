import { useEffect, useMemo, useRef, useState } from 'react'
import type { EarthScene } from './cesium/earthScene'
import { CITY_PRESETS } from './data/cityPresets'
import type {
  CapabilityStatus,
  CityPreset,
  LayerToggles,
  PerformanceProfile,
  SelectedLocation,
  TimeControl,
  VisualMode,
} from './types/earth'
import { filterCities } from './utils/citySearch'
import './App.css'

const INITIAL_LAYER_TOGGLES: LayerToggles = {
  clouds: true,
  atmosphere: true,
  terrain: false,
  labels: true,
  buildings: false,
  weather: false,
  aurora: false,
}

const INITIAL_TIME_CONTROL: TimeControl = {
  mode: 'realtime',
  manualHourUTC: 12,
}

const MODES: Array<{ id: VisualMode; label: string }> = [
  { id: 'satellite', label: 'Satellite' },
  { id: 'political', label: 'Political' },
  { id: 'night', label: 'Night Lights' },
  { id: 'terrain', label: 'Terrain+' },
  { id: 'clean', label: 'Clean Earth' },
]

const LAYER_ITEMS: Array<{ key: keyof LayerToggles; label: string }> = [
  { key: 'clouds', label: 'Cloud layer' },
  { key: 'atmosphere', label: 'Atmosphere glow' },
  { key: 'terrain', label: 'Enhanced terrain' },
  { key: 'labels', label: 'Boundaries & labels' },
  { key: 'buildings', label: '3D buildings' },
  { key: 'weather', label: 'Weather overlay (placeholder)' },
  { key: 'aurora', label: 'Aurora effect' },
]

const PERF_ITEMS: Array<{ id: PerformanceProfile; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'quality', label: 'Quality' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'battery', label: 'Battery Saver' },
]
const INIT_TIMEOUT_MS = 15_000
const CONTAINER_READY_TIMEOUT_MS = 5_000

const waitForContainerReady = (
  element: HTMLElement,
  timeoutMs: number,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const startedAt = performance.now()

    const tick = (): void => {
      if (!element.isConnected) {
        reject(new Error('Renderer container is not mounted.'))
        return
      }

      const { clientWidth, clientHeight } = element
      if (clientWidth > 2 && clientHeight > 2) {
        resolve()
        return
      }

      if (performance.now() - startedAt >= timeoutMs) {
        reject(
          new Error(
            'Renderer container size is unavailable. Please resize the window and retry.',
          ),
        )
        return
      }

      window.requestAnimationFrame(tick)
    }

    tick()
  })

const formatUtcHour = (value: number): string => {
  const whole = Math.floor(value)
  const mins = Math.round((value - whole) * 60)
  return `${whole.toString().padStart(2, '0')}:${mins
    .toString()
    .padStart(2, '0')} UTC`
}

const formatCoord = (value: number, positive: string, negative: string): string => {
  const abs = Math.abs(value).toFixed(2)
  return `${abs} deg ${value >= 0 ? positive : negative}`
}

function App() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<EarthScene | null>(null)
  const stopTourRef = useRef<(() => void) | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [mode, setMode] = useState<VisualMode>('satellite')
  const [layerToggles, setLayerToggles] = useState<LayerToggles>(
    INITIAL_LAYER_TOGGLES,
  )
  const [timeControl, setTimeControl] = useState<TimeControl>(INITIAL_TIME_CONTROL)
  const [performanceProfile, setPerformanceProfile] =
    useState<PerformanceProfile>('auto')

  const [tourMode, setTourMode] = useState(false)
  const [showPanel, setShowPanel] = useState(false)

  const [searchText, setSearchText] = useState('')
  const [selectedCity, setSelectedCity] = useState<CityPreset | null>(null)
  const [pickedLocation, setPickedLocation] = useState<SelectedLocation | null>(null)

  const [statusNotice, setStatusNotice] = useState('')
  const [initError, setInitError] = useState<string | null>(null)
  const [capabilities, setCapabilities] = useState<CapabilityStatus>({
    tokenConfigured: false,
    enhancedTerrainAvailable: false,
    enhancedBuildingsAvailable: false,
  })

  const matchedCities = useMemo(
    () => filterCities(searchText, CITY_PRESETS).slice(0, 6),
    [searchText],
  )

  useEffect(() => {
    if (!containerRef.current) {
      return
    }

    let active = true
    let scene: EarthScene | null = null
    const initGuardTimer = window.setTimeout(() => {
      if (!active || sceneRef.current) {
        return
      }
      setIsLoading(false)
      setInitError(
        'Renderer initialization timed out. Please check browser WebGL support or network restrictions and retry.',
      )
    }, INIT_TIMEOUT_MS)

    void (async () => {
      try {
        const webglCanvas = document.createElement('canvas')
        const hasWebGL =
          Boolean(webglCanvas.getContext('webgl2')) ||
          Boolean(webglCanvas.getContext('webgl'))

        if (!hasWebGL) {
          throw new Error('WebGL is not available in this browser/environment.')
        }

        const { EarthScene: EarthSceneCtor } = await import('./cesium/earthScene')
        if (!active || !containerRef.current) {
          return
        }

        await waitForContainerReady(
          containerRef.current,
          CONTAINER_READY_TIMEOUT_MS,
        )
        if (!active || !containerRef.current) {
          return
        }

        scene = new EarthSceneCtor(containerRef.current, {
          ionToken: import.meta.env.VITE_CESIUM_ION_TOKEN,
          onCapabilityNotice: (message) => {
            setStatusNotice(message)
          },
          onLocationPick: (location) => {
            setSelectedCity(null)
            setPickedLocation(location)
          },
        })

        sceneRef.current = scene
        scene.setVisualMode(mode)
        scene.setLayerToggles(layerToggles)
        scene.setTimeControl(timeControl)
        scene.setPerformanceProfile(performanceProfile)
        window.dispatchEvent(new Event('resize'))

        setCapabilities(scene.getCapabilities())
        setInitError(null)
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown renderer initialization error.'
        setInitError(errorMessage)
        setStatusNotice(`Renderer failed to initialize: ${errorMessage}`)
      } finally {
        if (active) {
          setIsLoading(false)
        }
      }
    })()

    return () => {
      active = false
      window.clearTimeout(initGuardTimer)
      stopTourRef.current?.()
      stopTourRef.current = null
      scene?.destroy()
      sceneRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    sceneRef.current?.setVisualMode(mode)
  }, [mode])

  useEffect(() => {
    sceneRef.current?.setLayerToggles(layerToggles)
    const nextCapabilities = sceneRef.current?.getCapabilities()
    if (nextCapabilities) {
      setCapabilities(nextCapabilities)
    }
  }, [layerToggles])

  useEffect(() => {
    sceneRef.current?.setTimeControl(timeControl)
  }, [timeControl])

  useEffect(() => {
    sceneRef.current?.setPerformanceProfile(performanceProfile)
  }, [performanceProfile])

  useEffect(() => {
    stopTourRef.current?.()
    stopTourRef.current = null

    if (!tourMode || !sceneRef.current) {
      return
    }

    const stopTour = sceneRef.current.startGuidedTour((city) => {
      setSelectedCity(city)
      setPickedLocation({
        label: city.name,
        lon: city.lon,
        lat: city.lat,
        description: city.description,
      })
    })

    stopTourRef.current = stopTour

    return () => {
      stopTour()
      stopTourRef.current = null
    }
  }, [tourMode])

  const flyToCity = async (city: CityPreset): Promise<void> => {
    if (!sceneRef.current) {
      return
    }

    setTourMode(false)
    setSelectedCity(city)
    setPickedLocation({
      label: city.name,
      lon: city.lon,
      lat: city.lat,
      description: city.description,
    })

    await sceneRef.current.flyToCity(city)
  }

  const onToggleLayer = (key: keyof LayerToggles): void => {
    setLayerToggles((previous) => ({ ...previous, [key]: !previous[key] }))
  }

  const onSearchSelect = (city: CityPreset): void => {
    setSearchText('')
    void flyToCity(city)
  }

  const onResetView = (): void => {
    setTourMode(false)
    void sceneRef.current?.resetOverview()
  }

  const onRetryInitialization = (): void => {
    window.location.reload()
  }

  return (
    <div className="earth-app">
      <div ref={containerRef} className="earth-canvas" />
      <div className={`aurora-screen ${layerToggles.aurora ? 'active' : ''}`} />
      <div className="vignette" />

      <header className="top-toolbar glass">
        <div className="brand-block">
          <span className="brand-kicker">Orbital Classroom</span>
          <h1>Cinematic Earth Console</h1>
        </div>

        <div className="search-wrap">
          <input
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            placeholder="Search city or country..."
            aria-label="Search city"
          />

          {searchText && matchedCities.length > 0 ? (
            <div className="search-results glass">
              {matchedCities.map((city) => (
                <button key={city.id} type="button" onClick={() => onSearchSelect(city)}>
                  <span>{city.name}</span>
                  <small>{city.country}</small>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setTourMode((previous) => !previous)}
          >
            {tourMode ? 'Stop Tour' : 'Start Tour'}
          </button>
          <button type="button" className="ghost-btn" onClick={onResetView}>
            Reset Earth
          </button>
          <button
            type="button"
            className="menu-btn"
            onClick={() => setShowPanel((previous) => !previous)}
          >
            Controls
          </button>
        </div>
      </header>

      <aside className={`control-panel glass ${showPanel ? 'open' : ''}`}>
        <section>
          <h2>Visual Modes</h2>
          <div className="chip-grid">
            {MODES.map((item) => (
              <button
                type="button"
                key={item.id}
                className={mode === item.id ? 'active' : ''}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>Layer Controls</h2>
          <div className="toggle-list">
            {LAYER_ITEMS.map((item) => (
              <label key={item.key}>
                <span>{item.label}</span>
                <input
                  type="checkbox"
                  checked={layerToggles[item.key]}
                  onChange={() => onToggleLayer(item.key)}
                />
              </label>
            ))}
          </div>
        </section>

        <section>
          <h2>Performance</h2>
          <div className="chip-grid perf-grid">
            {PERF_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={performanceProfile === item.id ? 'active' : ''}
                onClick={() => setPerformanceProfile(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>Data Status</h2>
          <ul className="status-list">
            <li>
              Cesium token: <b>{capabilities.tokenConfigured ? 'Configured' : 'Not set'}</b>
            </li>
            <li>
              Terrain enhancement:{' '}
              <b>{capabilities.enhancedTerrainAvailable ? 'Available' : 'Fallback mode'}</b>
            </li>
            <li>
              3D buildings:{' '}
              <b>{capabilities.enhancedBuildingsAvailable ? 'Available' : 'Fallback mode'}</b>
            </li>
          </ul>
        </section>
      </aside>

      <section className="city-dock glass">
        {CITY_PRESETS.map((city) => (
          <button
            key={city.id}
            type="button"
            className={selectedCity?.id === city.id ? 'active' : ''}
            onClick={() => {
              void flyToCity(city)
            }}
          >
            {city.name}
          </button>
        ))}
      </section>

      <section className="time-bar glass">
        <div className="time-mode-row">
          <button
            type="button"
            className={timeControl.mode === 'realtime' ? 'active' : ''}
            onClick={() =>
              setTimeControl((previous) => ({ ...previous, mode: 'realtime' }))
            }
          >
            Real-time Sun
          </button>
          <button
            type="button"
            className={timeControl.mode === 'manual' ? 'active' : ''}
            onClick={() =>
              setTimeControl((previous) => ({ ...previous, mode: 'manual' }))
            }
          >
            Manual Time
          </button>
        </div>

        <div className="time-slider-wrap">
          <span>{formatUtcHour(timeControl.manualHourUTC)}</span>
          <input
            type="range"
            min={0}
            max={23.75}
            step={0.25}
            value={timeControl.manualHourUTC}
            disabled={timeControl.mode === 'realtime'}
            onChange={(event) => {
              const value = Number.parseFloat(event.target.value)
              setTimeControl({
                mode: 'manual',
                manualHourUTC: Number.isNaN(value) ? 12 : value,
              })
            }}
          />
        </div>
      </section>

      {pickedLocation ? (
        <section className="location-card glass">
          <h3>{pickedLocation.label}</h3>
          {pickedLocation.description ? <p>{pickedLocation.description}</p> : null}
          <div className="coords">
            <span>{formatCoord(pickedLocation.lat, 'N', 'S')}</span>
            <span>{formatCoord(pickedLocation.lon, 'E', 'W')}</span>
          </div>
        </section>
      ) : null}

      {statusNotice ? <div className="status-toast glass">{statusNotice}</div> : null}

      {isLoading ? (
        <div className="loading-overlay">
          <div className="loading-inner">
            <span className="loading-ring" />
            <p>Initializing orbital renderer...</p>
          </div>
        </div>
      ) : null}

      {!isLoading && initError ? (
        <div className="init-error-card glass">
          <h3>Renderer Not Ready</h3>
          <p>{initError}</p>
          <button type="button" className="ghost-btn" onClick={onRetryInitialization}>
            Retry Initialization
          </button>
        </div>
      ) : null}
    </div>
  )
}

export default App

